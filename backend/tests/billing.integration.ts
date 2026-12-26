import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { Writable } from "node:stream";
import { test } from "node:test";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { claimJob, finishJob, runBillingJob } from "../src/modules/billing/jobs.js";
import { nextPeriod } from "../src/modules/billing/subscriptions.js";
import { createWebhookRouter } from "../src/modules/billing/webhooks.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { billingTestDatabase, cleanupBilling, fixtureCredentials, gatewayFixture, paymentPendingBusiness, providerId,
  rawEvent, webhookSignature } from "./cashfree-fixture.js";

const origin = "http://127.0.0.1:5173";

test("billing persists verified payments, subscriptions and reconciliation in MariaDB", async (t) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const db = createDatabase(billingTestDatabase(databaseUrl));
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: databaseUrl });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const sessions = new Sessions(db, auth);
  const scope = new TenantScope(db, sessions);
  const session = resolveSession(sessions, false);
  const { gateway, orders, payments, faults, hits, observe } = gatewayFixture();
  const logs: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, done) { logs.push(String(chunk)); done(); } }));
  const server = createApp(config, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: auth, logger }),
    tenants: createTenantRouter(scope, session, gateway), platform: createPlatformRouter(scope, session),
    webhooks: createWebhookRouter(db, gateway) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const api = `http://127.0.0.1:${address.port}/api/v1`;
  const userIds: string[] = [];
  const tenantIds: string[] = [];
  const planIds: string[] = [];
  const providerIds: string[] = [];
  const eventIds = new Set<string>();
  const jobIds: string[] = [];

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      const rows = await db.billingWebhook.findMany({ where: { providerEventId: { in: [...eventIds] } }, select: { id: true } });
      await cleanupBilling(db, tenantIds, rows.map((row) => row.id));
      await db.billingJob.deleteMany({ where: { id: { in: jobIds } } });
      await db.platformAuditEvent.deleteMany({ where: { actorId: { in: userIds } } });
      await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
      await db.onboardingPlan.deleteMany({ where: { id: { in: planIds } } });
      await db.courierProvider.deleteMany({ where: { id: { in: providerIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    } finally { await db.$disconnect(); }
  });

  async function assertResponse(response: Response, status: number, code?: string) {
    const body = response.headers.get("Content-Type")?.startsWith("application/json") ? await response.json() : null;
    assert.equal(response.status, status, JSON.stringify(body));
    if (code) assert.equal(body?.error?.code, code);
    return body?.data;
  }

  async function account(role?: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, name: "Billing fixture", emailVerifiedAt: new Date(),
      ...(role && { platformRole: { create: { role } } }) } });
    userIds.push(user.id);
    const { token } = await db.$transaction((tx) => sessions.issue(tx, user.id));
    const identity = await sessions.resolve(token, false);
    assert.ok(identity);
    const cookie = `${sessionCookieSettings(false).name}=${token}`;
    const request = (path: string, method = "GET", body?: unknown, key = randomUUID()) => fetch(api + path, { method,
      headers: { Cookie: cookie, ...(method !== "GET" && { Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key,
        "X-CSRF-Token": identity.csrfToken }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { user, identity, request, cookie };
  }

  async function ready(owner: Awaited<ReturnType<typeof account>>) {
    const model = await paymentPendingBusiness(db, randomUUID(), owner.user.id);
    tenantIds.push(model.tenant.id);
    planIds.push(model.plan.id);
    providerIds.push(model.provider.id);
    await assertResponse(await owner.request("/tenants/select", "POST", { tenantId: model.tenant.id }), 200);
    return model;
  }

  async function deliver(raw: string, eventId = randomUUID(), mac = webhookSignature(raw)) {
    eventIds.add(eventId);
    const response = await fetch(api + "/webhooks/cashfree", { method: "POST", body: raw, headers: {
      "Content-Type": "application/json", "x-webhook-id": eventId, "x-webhook-timestamp": "1735000000000", "x-webhook-signature": mac,
    } });
    return { response, eventId };
  }

  async function runReady() {
    const job = await claimJob(db, new Date());
    assert.ok(job, "Expected a due billing job");
    jobIds.push(job.id);
    return { job, result: await runBillingJob(db, gateway, job) };
  }

  async function dispatch(kind: string, pid: string) {
    const event = await deliver(rawEvent(kind, pid, gatewayOrderId));
    await assertResponse(event.response, 202);
    const row = await db.billingWebhook.findUniqueOrThrow({ where: { providerEventId: event.eventId } });
    const execution = await runReady();
    assert.equal(execution.job.subjectId, row.id);
    return { row, ...execution };
  }

  const owner = await account();
  const outsider = await account();
  const admin = await account("SUPER_ADMIN");
  const support = await account("SUPPORT_ADMIN");
  const { tenant, plan } = await ready(owner);
  const other = await ready(outsider);
  const path = `/tenants/${tenant.id}/billing`;
  const choice = { planId: plan.id, interval: "MONTHLY", planRevision: plan.billingRevision };
  const key = randomUUID();
  const verify = (checkoutId: string, order: string, payment: string) =>
    owner.request(`${path}/checkout/${checkoutId}/confirm`, "POST", { cashfree_order_id: order, cf_payment_id: payment });
  let checkoutId: string;
  let gatewayOrderId: string;

  await t.test("checkout uses the assigned plan and stored terms with cross-tenant and CSRF enforcement", async () => {
    await assertResponse(await fetch(api + path + "/checkout", { method: "POST", body: JSON.stringify(choice), headers: {
      Cookie: owner.cookie, Origin: origin, "Content-Type": "application/json", "Idempotency-Key": randomUUID(),
    } }), 403, "CSRF_INVALID");
    await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, amount: 100 }), 422, "VALIDATION_FAILED");
    await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, planId: other.plan.id }), 409, "CHECKOUT_INELIGIBLE");
    await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, planRevision: 0 }), 409, "STALE_BILLING_PLAN");
    await assertResponse(await outsider.request(path + "/checkout", "POST", choice), 404);
    await assertResponse(await outsider.request(path), 404);
    await assertResponse(await outsider.request(path + "/payments"), 404);
    await assertResponse(await outsider.request(path + "/invoices"), 404);
    const created = await assertResponse(await owner.request(path + "/checkout", "POST", choice, key), 200);
    checkoutId = created.id;
    gatewayOrderId = created.launch.orderId;
    assert.equal(created.amount, 56789);
    assert.equal(created.launch.paymentSessionId.startsWith("session_"), true);
    assert.equal(orders.get(gatewayOrderId)?.amount, 56789);
    assert.equal(orders.get(gatewayOrderId)?.currency, "INR");
    assert.equal((await assertResponse(await owner.request(path + "/checkout", "POST", choice, key), 200)).id, checkoutId);
    await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, interval: "ANNUAL" }, key), 409, "IDEMPOTENCY_CONFLICT");
    assert.equal(await db.billingCheckout.count({ where: { tenantId: tenant.id } }), 1);
    assert.equal(hits.filter((hit) => hit === "POST /pg/orders").length, 1);
  });

  await t.test("invalid checkout and raw webhook signatures cannot mutate billing", async () => {
    const pid = providerId("pay");
    await assertResponse(await verify(checkoutId, "wrong_order", pid), 422, "BILLING_ORDER_MISMATCH");
    const raw = rawEvent("payment.captured", pid);
    const invalid = await deliver(raw.replaceAll("\n", " "), randomUUID(), webhookSignature(raw));
    await assertResponse(invalid.response, 401, "INVALID_WEBHOOK_SIGNATURE");
    const invalidEnvelope = await deliver("{}", randomUUID());
    await assertResponse(invalidEnvelope.response, 422, "INVALID_WEBHOOK_EVENT");
    assert.equal(await db.billingWebhook.count({ where: { providerEventId: invalid.eventId } }), 0);
    assert.equal(await db.billingInvoice.count({ where: { checkoutId } }), 0);
  });

  await t.test("mismatched amount and currency become visible dead jobs without creating an invoice", async () => {
    for (const data of [{ amount: 500 }, { currency: "USD" }]) {
      const pay = observe(gatewayOrderId, "captured", data);
      await assertResponse(await verify(checkoutId, gatewayOrderId, pay.id), 422, "BILLING_PAYMENT_MISMATCH");
      const run = await dispatch("payment.captured", pay.id);
      assert.deepEqual(run.result, { ok: false, code: "BILLING_PAYMENT_MISMATCH" });
      assert.equal((await db.billingJob.findUniqueOrThrow({ where: { id: run.job.id } })).state, "DEAD");
      payments.delete(pay.id);
    }
    orders.get(gatewayOrderId)!.status = "attempted";
    assert.equal(await db.billingInvoice.count({ where: { checkoutId } }), 0);
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).status, "PENDING");
  });

  await t.test("failed payment leaves the first subscription inactive and callback cannot activate a business", async (stage) => {
    const failed = observe(gatewayOrderId, "failed");
    assert.equal((await dispatch("payment.failed", failed.id)).result.ok, true);
    const detail = await assertResponse(await owner.request(path), 200);
    assert.equal(detail.pending.state, "FAILED");
    assert.equal(detail.subscription.state, "PENDING_PAYMENT");
    const captured = observe(gatewayOrderId, "captured");
    await assertResponse(await verify(checkoutId, gatewayOrderId, captured.id), 202);
    assert.equal((await assertResponse(await owner.request(path), 200)).pending.state, "CONFIRMING");
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).status, "PENDING");
    assert.equal(await db.billingInvoice.count({ where: { checkoutId } }), 0);

    await stage.test("signed duplicates and concurrent worker observations activate only the correct business and invoice once", async () => {
      const raw = rawEvent("payment.captured", captured.id);
      const id = randomUUID();
      const deliveries = await Promise.all([deliver(raw, id), deliver(raw, id), deliver(raw), deliver(rawEvent("payment.authorized", captured.id))]);
      for (const result of deliveries) await assertResponse(result.response, 202);
      assert.equal(await db.billingWebhook.count({ where: { providerEventId: { in: deliveries.map((entry) => entry.eventId) } } }), 2);
      // The callback queued a provider reconciliation and the inbox contains two distinct observations.
      await Promise.all([runReady(), runReady(), runReady()]);
      const invoice = await db.billingInvoice.findUniqueOrThrow({ where: { checkoutId } });
      assert.equal(invoice.state, "PAID");
      assert.match(invoice.number, /^BM-[0-9A-F]{32}$/);
      assert.equal(await db.billingInvoice.count({ where: { checkoutId } }), 1);
      assert.equal(await db.businessSubscription.count({ where: { tenantId: tenant.id, state: "ACTIVE" } }), 1);
      assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).status, "ACTIVE");
      assert.equal((await db.businessApplication.findUniqueOrThrow({ where: { tenantId: tenant.id } })).state, "ACTIVE");
      assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: other.tenant.id } })).status, "PENDING");
      const downloadPath = `${path}/invoices/${invoice.id}/download`;
      const download = await owner.request(downloadPath);
      assert.equal(download.status, 200);
      assert.match(download.headers.get("Content-Disposition") ?? "", /attachment/);
      assert.match(await download.text(), /INR 567\.89/);
      await assertResponse(await outsider.request(downloadPath), 404);
      await assertResponse(await owner.request(`${path}/invoices/${invoice.id}`, "PATCH", { state: "PAID" }), 404);
    });

    await stage.test("a late failure does not regress a paid order or overwrite previous snapshots", async () => {
      assert.equal((await dispatch("payment.failed", failed.id)).result.ok, true);
      assert.equal((await db.billingCheckout.findUniqueOrThrow({ where: { id: checkoutId } })).state, "PAID");
      assert.equal((await db.businessSubscription.findUniqueOrThrow({ where: { tenantId: tenant.id } })).state, "ACTIVE");
      await assertResponse(await admin.request(`/platform/billing/plans/${plan.id}`, "PUT", { billingRevision: 1, billingEnabled: true,
        monthlyAmount: 60123, annualAmount: 600000, threeMonthAmount: null, sixMonthAmount: null,
        billingFeatures: ["Updated feature"], graceDays: 3, taxBasisPoints: 500 }), 200);
      const old = await db.billingCheckout.findUniqueOrThrow({ where: { id: checkoutId } });
      assert.equal(old.amount, 56789);
      assert.equal(old.taxAmount, null);
    });
  });

  await t.test("renewal failure, grace and recovery respect the paid period and preserve history", async (stage) => {
    const future = new Date(Date.now() + 120_000);
    await db.businessSubscription.update({ where: { tenantId: tenant.id }, data: { periodEnd: future, graceUntil: new Date(Date.now() + 300_000) } });
    await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, interval: "ANNUAL", planRevision: 2 }), 409, "RENEWAL_WINDOW");
    const renewal = await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, planRevision: 2 }), 200);
    assert.equal(renewal.amount, 60123);
    const failed = observe(renewal.launch.orderId, "failed");
    assert.equal((await dispatch("payment.failed", failed.id)).result.ok, true);
    assert.equal((await assertResponse(await owner.request(path), 200)).subscription.state, "PAST_DUE");
    await db.businessSubscription.update({ where: { tenantId: tenant.id }, data: { periodEnd: new Date(Date.now() - 10_000) } });
    const grace = await db.billingJob.create({ data: { kind: "LIFECYCLE", subjectId: tenant.id, dedupeKey: `fixture:${randomUUID()}`, runAt: new Date() } });
    assert.equal((await runReady()).job.id, grace.id);
    assert.equal((await db.businessSubscription.findUniqueOrThrow({ where: { tenantId: tenant.id } })).state, "GRACE_PERIOD");
    assert.ok((await scope.selected(owner.identity))?.permissions.includes("shipments.create"));
    const captured = observe(renewal.launch.orderId, "captured");
    assert.equal((await dispatch("payment.captured", captured.id)).result.ok, true);
    assert.equal(await db.billingInvoice.count({ where: { checkout: { tenantId: tenant.id } } }), 2);
    assert.equal((await assertResponse(await owner.request(path), 200)).subscription.state, "ACTIVE");
    const current = await db.billingCheckout.findUniqueOrThrow({ where: { id: renewal.id } });
    assert.equal(current.taxAmount, 2863);
    const newInvoice = await db.billingInvoice.findUniqueOrThrow({ where: { checkoutId: renewal.id } });
    assert.equal(newInvoice.periodEnd.toISOString(), nextPeriod(newInvoice.periodStart, "MONTHLY").toISOString());

    await stage.test("administrative holds are authorized and audited and expiry blocks access before cron", async () => {
      const target = `/platform/billing/subscriptions/${tenant.id}/hold`;
      const action = { suspended: true, reason: "ACCOUNT_REVIEW" };
      await assertResponse(await support.request(target, "PATCH", action), 403);
      await assertResponse(await owner.request(target, "PATCH", action), 403);
      await assertResponse(await admin.request(target, "PATCH", action), 204);
      assert.equal((await assertResponse(await owner.request(path), 200)).subscription.state, "SUSPENDED");
      assert.equal((await scope.selected(owner.identity))?.permissions.includes("shipments.create"), false);
      assert.ok(await db.platformAuditEvent.findFirst({ where: { tenantId: tenant.id, actorId: admin.user.id, actorRole: "SUPER_ADMIN", action: "BILLING_ADMINISTRATIVE_HOLD" } }));
      await assertResponse(await admin.request(target, "PATCH", { suspended: false, reason: "ACCOUNT_RESOLVED" }), 204);
      assert.ok((await scope.selected(owner.identity))?.permissions.includes("shipments.create"));
      await db.businessSubscription.update({ where: { tenantId: tenant.id }, data: { periodEnd: new Date(0), graceUntil: new Date(1) } });
      assert.equal((await scope.selected(owner.identity))?.permissions.includes("shipments.create"), false);
      await db.billingJob.create({ data: { kind: "LIFECYCLE", subjectId: tenant.id, dedupeKey: `fixture:${randomUUID()}`, runAt: new Date() } });
      assert.equal((await runReady()).result.ok, true);
      assert.equal((await db.businessSubscription.findUniqueOrThrow({ where: { tenantId: tenant.id } })).state, "EXPIRED");
    });
  });

  await t.test("cancellation ends at the term boundary and processed refunds update only the matching invoice", async () => {
    const nextCheckout = await assertResponse(await owner.request(path + "/checkout", "POST", { ...choice, interval: "ANNUAL", planRevision: 2 }), 200);
    const captured = observe(nextCheckout.launch.orderId, "captured");
    assert.equal((await dispatch("payment.captured", captured.id)).result.ok, true);
    await assertResponse(await owner.request(path + "/cancel", "POST", {}), 204);
    assert.equal((await assertResponse(await owner.request(path), 200)).subscription.cancelAtEnd, true);
    assert.ok((await scope.selected(owner.identity))?.permissions.includes("shipments.create"));
    const periodEnd = new Date(Date.now() - 1);
    await db.businessSubscription.update({ where: { tenantId: tenant.id }, data: { periodEnd, graceUntil: new Date(Date.now() + 120_000) } });
    await db.billingJob.create({ data: { kind: "LIFECYCLE", subjectId: tenant.id, dedupeKey: `fixture:${randomUUID()}`, runAt: periodEnd } });
    assert.equal((await runReady()).result.ok, true);
    assert.equal((await assertResponse(await owner.request(path), 200)).subscription.state, "CANCELLED");
    assert.equal((await scope.selected(owner.identity))?.permissions.includes("shipments.create"), false);
    payments.set(captured.id, { ...captured, amount_refunded: 100 });
    assert.equal((await dispatch("refund.processed", captured.id)).result.ok, true);
    assert.equal((await db.billingInvoice.findUniqueOrThrow({ where: { checkoutId: nextCheckout.id } })).state, "PARTIALLY_REFUNDED");
    payments.set(captured.id, { ...captured, status: "refunded", amount_refunded: captured.amount });
    assert.equal((await dispatch("refund.processed", captured.id)).result.ok, true);
    assert.equal((await db.billingInvoice.findUniqueOrThrow({ where: { checkoutId: nextCheckout.id } })).state, "REFUNDED");
    assert.equal((await db.billingInvoice.findUniqueOrThrow({ where: { checkoutId } })).state, "PAID");
  });

  await t.test("interrupted creation, job retry and stale lease ownership reconcile the same order", async () => {
    faults.lostCreateResponse = true;
    faults.missingReceiptLookup = true;
    const secondPath = `/tenants/${other.tenant.id}/billing`;
    const entry = await assertResponse(await outsider.request(secondPath + "/checkout", "POST", { planId: other.plan.id,
      interval: "ANNUAL", planRevision: other.plan.billingRevision }), 202);
    assert.equal(entry.state, "CREATING");
    const saved = await db.billingCheckout.findUniqueOrThrow({ where: { id: entry.id } });
    assert.equal(saved.amount, 500000);
    faults.lostCreateResponse = false;
    faults.missingReceiptLookup = false;
    faults.unavailable = true;
    await db.billingJob.update({ where: { dedupeKey: `checkout:${saved.id}` }, data: { runAt: new Date(0) } });
    const first = await runReady();
    assert.deepEqual(first.result, { ok: false, code: "BILLING_PROVIDER_UNAVAILABLE" });
    const retry = await db.billingJob.findUniqueOrThrow({ where: { id: first.job.id } });
    assert.equal(retry.state, "QUEUED");
    assert.ok(retry.runAt > new Date());
    faults.unavailable = false;
    await assertResponse(await admin.request(`/platform/billing/jobs/${retry.id}/retry`, "POST", {}), 202);
    const original = await claimJob(db, new Date());
    assert.equal(original?.id, retry.id);
    await db.billingJob.update({ where: { id: retry.id }, data: { leaseUntil: new Date(0) } });
    const reclaimed = await claimJob(db, new Date());
    assert.equal(reclaimed?.id, retry.id);
    assert.ok(original && reclaimed);
    assert.notEqual(original.claimToken, reclaimed.claimToken);
    assert.equal(await finishJob(db, original, other.tenant.id, async () => { assert.fail("stale claim executed"); }), false);
    assert.equal((await runBillingJob(db, gateway, reclaimed)).ok, true);
    const linked = await db.billingCheckout.findUniqueOrThrow({ where: { id: saved.id } });
    assert.equal(linked.state, "OPEN");
    assert.equal([...orders.values()].filter((order) => order.receipt === saved.receipt).length, 1);
    assert.ok(!logs.join("\n").includes(fixtureCredentials.clientSecret));
    assert.ok(!logs.join("\n").includes(fixtureCredentials.webhook));
  });

  await t.test("a captured order already partially refunded stays under review until fully refunded", async () => {
    const entry = await db.billingCheckout.findUniqueOrThrow({ where: { openTenantId: other.tenant.id } });
    assert.ok(entry.orderId);
    const paid = observe(entry.orderId, "captured", { amount_refunded: 100 });
    assert.equal((await dispatch("refund.processed", paid.id)).result.ok, true);
    const secondPath = `/tenants/${other.tenant.id}/billing`;
    assert.equal((await assertResponse(await outsider.request(secondPath), 200)).needsReview, true);
    await assertResponse(await outsider.request(secondPath + "/checkout", "POST", {
      planId: other.plan.id, interval: "ANNUAL", planRevision: other.plan.billingRevision,
    }), 409, "CHECKOUT_NEEDS_REVIEW");
    assert.equal(await db.billingInvoice.count({ where: { checkoutId: entry.id } }), 0);
    payments.set(paid.id, { ...paid, status: "refunded", amount_refunded: paid.amount });
    assert.equal((await dispatch("refund.processed", paid.id)).result.ok, true);
    assert.equal((await assertResponse(await outsider.request(secondPath), 200)).needsReview, false);
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: other.tenant.id } })).status, "PENDING");
  });
});
