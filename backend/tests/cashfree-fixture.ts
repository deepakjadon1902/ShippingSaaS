import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { parseEnv } from "../src/config/env.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createCashfree, type GatewayOrder, type GatewayPayment } from "../src/modules/billing/cashfree.js";

export const fixtureCredentials = {
  clientId: "cashfree_ProtocolFixture", clientSecret: "integration-only-key-sentinel", webhook: "integration-only-webhook-sentinel",
  mode: "sandbox" as const, apiVersion: "2025-01-01",
};
export const webhookTimestamp = "1735000000000";
export const webhookSignature = (raw: string, timestamp = webhookTimestamp) => createHmac("sha256", fixtureCredentials.webhook)
  .update(timestamp).update(raw).digest("base64");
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
    assert.equal(url.origin, "https://sandbox.cashfree.com");
    assert.equal(new Headers(options?.headers).get("x-client-id"), fixtureCredentials.clientId);
    assert.equal(new Headers(options?.headers).get("x-client-secret"), fixtureCredentials.clientSecret);
    hits.push(`${options?.method} ${url.pathname}`);
    if (faults.unavailable) return new Response(null, { status: 503 });
    if (url.pathname === "/pg/orders" && options?.method === "POST") {
      const body = JSON.parse(String(options.body)) as { order_id: string; order_currency: string; order_amount: number };
      if ([...orders.values()].some((order) => order.receipt === body.order_id)) return new Response(null, { status: 400 });
      const order = { id: body.order_id, receipt: body.order_id, currency: body.order_currency, amount: Math.round(body.order_amount * 100),
        status: "created" as const, paymentSessionId: body.order_id };
      orders.set(order.id, order);
      if (faults.lostCreateResponse) return new Response(null, { status: 503 });
      return Response.json({ order_id: order.id, order_amount: body.order_amount, order_currency: order.currency, order_status: "ACTIVE",
        payment_session_id: order.paymentSessionId });
    }
    const parts = url.pathname.split("/");
    const key = parts[3] ?? "";
    const found = orders.get(key);
    if (!found) return new Response(null, { status: 404 });
    if (parts[4] === "payments") {
      if (parts[5]) {
        const payment = payments.get(parts[5]);
        return payment ? Response.json({ cf_payment_id: payment.id, order_id: payment.order_id, payment_amount: payment.amount / 100,
          payment_currency: payment.currency, payment_status: payment.status === "captured" ? "SUCCESS" : payment.status.toUpperCase() }) : new Response(null, { status: 404 });
      }
      return Response.json([...payments.values()].filter((payment) => payment.order_id === key).map((payment) => ({ cf_payment_id: payment.id,
        order_id: payment.order_id, payment_amount: payment.amount / 100, payment_currency: payment.currency,
        payment_status: payment.status === "captured" ? "SUCCESS" : payment.status.toUpperCase() })));
    }
    return Response.json({ order_id: found.id, order_amount: found.amount / 100, order_currency: found.currency,
      order_status: found.status === "paid" ? "PAID" : "ACTIVE", payment_session_id: found.paymentSessionId });
  };
  const gateway = createCashfree(fixtureCredentials, transport);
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

export function rawEvent(kind: string, paymentId: string, orderId?: string) {
  return JSON.stringify({ type: kind, data: { order: { order_id: orderId || "order_fixture" },
    payment: { cf_payment_id: paymentId, order_id: orderId || "order_fixture" } } }, null, 2);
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
