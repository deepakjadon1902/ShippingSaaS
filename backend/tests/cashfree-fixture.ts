import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { parseEnv } from "../src/config/env.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createRazorpay, type GatewayOrder, type GatewayPayment } from "../src/modules/billing/razorpay.js";

export const fixtureCredentials = {
  key: "rzp_test_ProtocolFixture", secret: "integration-only-key-sentinel", webhook: "integration-only-webhook-sentinel",
  account: "acc_ProtocolFixture", mode: "test" as const,
};
const digest = (key: string, value: string) => createHmac("sha256", key).update(value).digest("hex");
export const signature = (order: string, payment: string) => digest(fixtureCredentials.secret, `${order}|${payment}`);
export const webhookSignature = (raw: string) => digest(fixtureCredentials.webhook, raw);
export const providerId = (prefix: string) => `${prefix}_Fixture${randomUUID().replaceAll("-", "")}`;

export function billingTestDatabase(raw?: string) {
  const config = parseEnv({ APP_ENV: "test", DATABASE_URL: raw }).database;
  assert.ok(config && ["127.0.0.1", "localhost", "::1"].includes(config.host) && config.database.endsWith("_test"),
    "Use a dedicated loopback MariaDB database ending in _test.");
  return config;
}

export function gatewayFixture() {
  const orders = new Map<string, GatewayOrder>();
  const payments = new Map<string, GatewayPayment>();
  const hits: string[] = [];
  const faults = { lostCreateResponse: false, unavailable: false, missingReceiptLookup: false };
  const transport: typeof fetch = async (source, options) => {
    const url = new URL(String(source));
    assert.equal(url.origin, "https://api.razorpay.com");
    assert.equal(new Headers(options?.headers).get("Authorization"),
      `Basic ${Buffer.from(`${fixtureCredentials.key}:${fixtureCredentials.secret}`).toString("base64")}`);
    hits.push(`${options?.method} ${url.pathname}`);
    if (faults.unavailable) return new Response(null, { status: 503 });
    if (url.pathname === "/v1/orders" && options?.method === "POST") {
      const body = JSON.parse(String(options.body)) as { receipt: string; currency: string; amount: number; partial_payment: boolean };
      assert.equal(body.partial_payment, false);
      if ([...orders.values()].some((order) => order.receipt === body.receipt)) return new Response(null, { status: 400 });
      const { receipt, currency, amount } = body;
      const order = { id: providerId("order"), receipt, currency, amount, status: "created" as const };
      orders.set(order.id, order);
      if (faults.lostCreateResponse) return new Response(null, { status: 503 });
      return Response.json(order);
    }
    if (url.pathname === "/v1/orders") {
      return Response.json({ items: faults.missingReceiptLookup ? [] : [...orders.values()].filter((order) => order.receipt === url.searchParams.get("receipt")) });
    }
    const [, , collection, key, action] = url.pathname.split("/");
    const found = collection === "payments" ? payments.get(key ?? "") : orders.get(key ?? "");
    if (!found) return new Response(null, { status: 404 });
    if (action === "payments") return Response.json({ items: [...payments.values()].filter((payment) => payment.order_id === key) });
    return Response.json(found);
  };
  const gateway = createRazorpay(fixtureCredentials, transport);
  assert.ok(gateway);
  return {
    gateway, hits, faults, orders, payments,
    observe(orderId: string, status: GatewayPayment["status"], values: Partial<GatewayPayment> = {}) {
      const order = orders.get(orderId);
      assert.ok(order, "Use a local fixture order ID.");
      const captured = status === "captured" || status === "refunded";
      if (captured) order.status = "paid";
      else if (order.status !== "paid") order.status = "attempted";
      const payment = { id: providerId("pay"), order_id: order.id, amount: order.amount, currency: order.currency,
        status, captured, amount_refunded: 0, ...values } satisfies GatewayPayment;
      payments.set(payment.id, payment);
      return payment;
    },
  };
}

export function rawEvent(kind: string, paymentId: string, label = randomUUID()) {
  return JSON.stringify({ entity: "event", account_id: fixtureCredentials.account, event: kind, fixtureLabel: label,
    payload: kind.startsWith("refund.") ? { refund: { entity: { payment_id: paymentId } } } : { payment: { entity: { id: paymentId } } } }, null, 2);
}

export async function paymentPendingBusiness(db: PrismaClient, fixtureId: string, ownerId: string) {
  const suffix = fixtureId.slice(0, 24);
  return db.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({ data: { name: `Billing fixture ${suffix}`,
      memberships: { create: { userId: ownerId, role: "OWNER" } } } });
    const plan = await tx.onboardingPlan.create({ data: { code: `bill-${suffix}`, name: "Example Billing Plan", description: "Local protocol fixture",
      enabled: true, proposedMonthlyPrice: 599, serviceLimit: 2, billingEnabled: true, monthlyAmount: 56789,
      annualAmount: 500000, billingFeatures: ["Fixture feature"], billingRevision: 1, graceDays: 3 } });
    const provider = await tx.courierProvider.create({ data: { code: `bill-${suffix}`, name: "Local billing fixture", enabled: true } });
    await tx.businessApplication.create({ data: { tenantId: tenant.id, ownerId, state: "PAYMENT_PENDING",
      assignedPlanId: plan.id, planName: plan.name, serviceLimit: plan.serviceLimit } });
    await tx.tenantCourierAssignment.create({ data: { tenantId: tenant.id, providerId: provider.id } });
    return { tenant, plan, provider };
  });
}

export async function cleanupBilling(db: PrismaClient, tenantIds: string[], eventIds: string[] = []) {
  const id = { in: tenantIds };
  const checkouts = await db.billingCheckout.findMany({ where: { tenantId: id }, take: 100, select: { id: true } });
  const checkoutFilter = { in: checkouts.map((checkout) => checkout.id) };
  await db.billingJob.deleteMany({ where: { OR: [
    { kind: "CHECKOUT", subjectId: checkoutFilter }, { kind: "LIFECYCLE", subjectId: id }, { kind: "WEBHOOK", subjectId: { in: eventIds } },
  ] } });
  await db.billingWebhook.deleteMany({ where: { id: { in: eventIds } } });
  await db.billingInvoice.deleteMany({ where: { checkoutId: checkoutFilter } });
  await db.billingPayment.deleteMany({ where: { checkoutId: checkoutFilter } });
  await db.billingCheckout.deleteMany({ where: { id: checkoutFilter } });
  await db.businessSubscription.deleteMany({ where: { tenantId: id } });
}
