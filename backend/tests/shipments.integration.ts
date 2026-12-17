import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { Writable } from "node:stream";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { claimJob } from "../src/modules/billing/jobs.js";
import { labelJobKey, runLabelJob } from "../src/modules/labels/labels.js";
import { LabelVault } from "../src/modules/labels/storage.js";
import { runTrackingJob } from "../src/modules/tracking/sync.js";
import { createTrackingWebhooks } from "../src/modules/tracking/webhooks.js";
import { runCourierMaintenance } from "../src/modules/shipments/admin.js";
import { courierVault } from "../src/modules/shipments/credentials.js";
import { prepareOperation, runCourierOperation } from "../src/modules/shipments/operations.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { cleanupCourier, createCourierFixture, fixtureSecret, readyOrders, seedCourier, signTrackingFixture } from "./courier-fixture.js";
import { cleanupOrders, orderFixture } from "./order-fixture.js";
import { billingTestDatabase } from "./razorpay-fixture.js";

const origin = "http://127.0.0.1:5173";

test("shipment operations enforce the courier boundary against real MariaDB", async (t) => {
  const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
  const cfg = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, cfg);
  const scope = new TenantScope(db, new Sessions(db, auth));
  const session = resolveSession(scope.sessions, false);
  const id = randomUUID().slice(0, 8);
  const [okCode, badCode, disabledCode, otherCode, invalidCode] = ["ok", "broken", "disabled", "unassigned", "invalid"].map((suffix) => `p8-${id}-${suffix}`) as [string, string, string, string, string];
  const codes = [okCode, badCode, disabledCode, otherCode, invalidCode];
  const fixture = createCourierFixture(codes, [okCode]);
  const { runtime, vault } = fixture;
  const labelStorage = new LabelVault({ id: "workflow-test", key: randomBytes(32) });
  const logs: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, done) { logs.push(String(chunk)); done(); } }));
  const server = createApp(cfg, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: auth, logger }),
    tenants: createTenantRouter(scope, session, undefined, undefined, runtime, labelStorage),
    platform: createPlatformRouter(scope, session, runtime, labelStorage), trackingWebhooks: createTrackingWebhooks(db, runtime) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const tenants: string[] = [];
  const users: string[] = [];
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      await cleanupCourier(db, tenants, codes);
      await cleanupOrders(db, tenants);
      await db.businessSubscription.deleteMany({ where: { tenantId: { in: tenants } } });
      await db.platformAuditEvent.deleteMany({ where: { actorId: { in: users } } });
      await db.tenant.deleteMany({ where: { id: { in: tenants } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally { await db.$disconnect(); }
  });

  async function check(response: Response, status: number, code?: string) {
    const content = await response.text();
    const body = content ? JSON.parse(content) : null;
    assert.equal(response.status, status, JSON.stringify(body));
    if (code) assert.equal(body?.error?.code, code);
    return body?.data;
  }
  async function business(status: "ACTIVE" | "PENDING") {
    const row = await db.tenant.create({ data: { status, name: `Courier contract fixture ${randomUUID()}` } });
    tenants.push(row.id);
    return row.id;
  }
  async function account(tenantId?: string, role: "OWNER" | "VIEWER" = "OWNER", platform?: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, name: "Courier test identity", emailVerifiedAt: new Date(),
      ...(platform && { platformRole: { create: { role: platform } } }) } });
    users.push(user.id);
    if (tenantId) await db.tenantMembership.create({ data: { tenantId, userId: user.id, role } });
    const { token } = await db.$transaction((tx) => scope.sessions.issue(tx, user.id));
    const identity = await scope.sessions.resolve(token, false);
    assert.ok(identity);
    const call = (path: string, method = "GET", body?: unknown, key: string = randomUUID()) => fetch(base + path, {
      method, headers: { Cookie: `${sessionCookieSettings(false).name}=${token}`, ...(method !== "GET" && { Origin: origin,
        "Content-Type": "application/json", "X-CSRF-Token": identity.csrfToken, "Idempotency-Key": key }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (tenantId) await check(await call("/tenants/select", "POST", { tenantId }), 200);
    return { user, call, identity };
  }
  const tenant = await business("ACTIVE");
  const otherTenant = await business("ACTIVE");
  const pending = await business("PENDING");
  const owner = await account(tenant);
  const other = await account(otherTenant);
  const viewer = await account(tenant, "VIEWER");
  const blocked = await account(pending);
  const admin = await account(undefined, "OWNER", "SUPER_ADMIN");
  const support = await account(undefined, "OWNER", "SUPPORT_ADMIN");
  const good = await seedCourier(db, tenant, okCode, "Local courier fixture", { tracking: true });
  const broken = await seedCourier(db, tenant, badCode, "Unavailable fixture");
  const disabled = await seedCourier(db, tenant, disabledCode, "Disabled fixture", { enabled: false });
  const unassigned = await seedCourier(db, tenant, otherCode, "Unassigned fixture", { active: false });
  const invalid = await seedCourier(db, tenant, invalidCode, "Invalid fixture", { token: "fixture-invalid-key" });
  const [a, b, timeout, dupe1, dupe2, malformed, incomplete, recovered] = await readyOrders(db, tenant, owner.user.id,
    ["P8-ONE", "P8-TWO", "P8-TIMEOUT", "P8-DUPAWB-A", "P8-DUPAWB-B", "P8-MALFORMED", "P8-INCOMPLETE", "P8-TIMEOUT-RECOVER"]) as
    [string, string, string, string, string, string, string, string];
  const [otherOrder] = await readyOrders(db, otherTenant, other.user.id, ["P8-FOREIGN"]);
  const path = `/tenants/${tenant}`;
  const quotes = async (orderId: string, providerId = good.id) => check(await owner.call(`${path}/shipping/quotes`, "POST", { orderId, providerId }), 201);
  async function booking(orderId: string, quoteId: string, key?: string) {
    return owner.call(`${path}/shipping/bookings`, "POST", { orderId, quoteId, providerId: good.id }, key);
  }
  async function bookingFor(orderId: string) {
    return check(await booking(orderId, (await quotes(orderId)).id), 202);
  }
  let bookedShipment: string;

  await t.test("a catalog provider with database proof remains unavailable and administrators see only capability evidence", async () => {
    const provider = await db.courierProvider.findUniqueOrThrow({ where: { code: "shadowfax" } });
    const proof = { providerId: provider.id, kind: "RATES" as const };
    const assignment = { tenantId: tenant, providerId: provider.id };
    assert.equal(provider.enabled, false);
    try {
      await db.courierProvider.update({ where: { id: provider.id }, data: { enabled: true } });
      await db.tenantCourierAssignment.create({ data: { ...assignment, active: true } });
      await db.courierCapability.create({ data: { ...proof, enabled: true, reference: "synthetic database switch", verifiedAt: new Date() } });
      const offer = (await check(await owner.call(`${path}/shipping/providers`), 200)).items.find((entry: { id: string }) => entry.id === provider.id);
      assert.equal(offer.unavailableReason, "UNVERIFIED_CONTRACT");
      assert.deepEqual(offer.capabilities, []);
      assert.match(offer.verificationNote, /approved forward-product credentials/);
      await check(await owner.call(`${path}/shipping/quotes`, "POST", { orderId: a, providerId: provider.id }), 422, "COURIER_CAPABILITY_UNAVAILABLE");
      const integrations = await check(await admin.call("/platform/courier-integrations"), 200);
      const summary = integrations.items.find((entry: { id: string }) => entry.id === provider.id);
      assert.equal(summary.adapterVersion, null);
      assert.ok(summary.evidence.every((entry: { liveEnabled: boolean }) => !entry.liveEnabled));
      assert.deepEqual(summary.activity, { confirmed: 0, failed: 0, pending: 0, uncertain: 0 });
      await check(await support.call("/platform/courier-integrations"), 403);
    } finally {
      await db.courierCapability.deleteMany({ where: proof });
      await db.tenantCourierAssignment.deleteMany({ where: assignment });
      await db.courierProvider.update({ where: { id: provider.id }, data: { enabled: false } });
    }
  });

  await t.test("assignment, capability, credential, package and account gates fail closed", async () => {
    await db.order.update({ where: { id: incomplete }, data: { weightKg: null } });
    const checkService = (providerId: string, orderId = a) => owner.call(`${path}/shipping/serviceability`, "POST", { providerId, orderId });
    await check(await checkService(unassigned.id), 404);
    await check(await checkService(disabled.id), 422, "COURIER_UNAVAILABLE");
    await check(await checkService(invalid.id), 503, "COURIER_CREDENTIAL_UNAVAILABLE");
    await check(await checkService(good.id, incomplete), 422, "PACKAGE_INVALID");
    await check(await checkService(good.id, otherOrder), 404);
    await check(await blocked.call(`/tenants/${pending}/shipping/bookings`, "POST", { orderId: a, providerId: good.id }), 403);
    await check(await viewer.call(`${path}/shipping/bookings`, "POST", { orderId: a, providerId: good.id }), 403);
    await db.businessSubscription.create({ data: { tenantId: tenant, state: "SUSPENDED", hold: "ADMIN" } });
    await check(await owner.call(`${path}/shipping/bookings`, "POST", { orderId: a, providerId: good.id }), 403);
    await db.businessSubscription.delete({ where: { tenantId: tenant } });
    await check(await owner.call(`${path}/shipping/quotes`, "POST", { providerId: broken.id, orderId: a }), 502, "COURIER_UNAVAILABLE");
    const valid = await check(await checkService(good.id), 200);
    assert.equal(valid.available, true);
    assert.equal(valid.providerId, good.id);
    assert.ok(valid.checkedAt);
  });

  await t.test("provider rates retain source, inputs and expiry and expired quotes cannot be used", async () => {
    const quote = await quotes(a);
    assert.equal(quote.amount, "74.25");
    assert.equal(quote.provider.id, good.id);
    assert.equal(quote.sourceExpiry, true);
    assert.equal(quote.assumptions.pickupPin, "110001");
    await db.courierQuote.update({ where: { id: quote.id }, data: { expiresAt: new Date(0) } });
    await check(await booking(a, quote.id), 409, "QUOTE_EXPIRED_OR_INVALID");
    const scheduled = await db.billingJob.update({ where: { dedupeKey: `courier-quote:${quote.id}` }, data: { runAt: new Date(0) } });
    const job = await claimJob(db, new Date(), scheduled.id);
    assert.ok(job);
    assert.equal((await runCourierMaintenance(db, runtime, job)).ok, true);
    assert.ok((await db.courierQuote.findUniqueOrThrow({ where: { id: quote.id } })).expiredAt);
  });

  await t.test("booking idempotency, authoritative AWB persistence and tenant-owned shipment reads", async () => {
    const quote = await quotes(a);
    const key = randomUUID();
    const expectedCalls = fixture.counts.booking + 1;
    const results = await Promise.all([booking(a, quote.id, key), booking(a, quote.id, key)].map(async (result) => check(await result, 202)));
    assert.equal(results[0].id, results[1].id);
    assert.equal(fixture.counts.booking, expectedCalls);
    const confirmed = await check(await owner.call(`${path}/shipping/operations/${results[0].id}`), 200);
    assert.equal(confirmed.state, "CONFIRMED");
    bookedShipment = confirmed.shipmentId;
    const shipment = await check(await owner.call(`${path}/shipments/${bookedShipment}`), 200);
    assert.match(shipment.awb, /^FIXTURE-/);
    assert.equal(shipment.items.length, 2);
    assert.equal(shipment.state, "BOOKED");
    await check(await other.call(`/tenants/${otherTenant}/shipments/${bookedShipment}`), 404);
    await check(await other.call(`${path}/shipping/bookings`, "POST", { orderId: a, providerId: good.id, quoteId: quote.id }), 404);
    await check(await booking(a, quote.id), 409, "COURIER_OPERATION_EXISTS");
    await check(await owner.call(`${path}/orders/${a}/state`, "PATCH", { revision: 1, change: { to: "CANCELLED", reason: "Local cancellation test" } }),
      409, "ORDER_SHIPMENT_EXISTS");
  });

  await t.test("timeouts and malformed success remain uncertain, reconciliation performs lookup only", async () => {
    const timedOut = await bookingFor(timeout);
    assert.equal(timedOut.state, "UNCERTAIN");
    assert.equal(timedOut.code, "TIMEOUT");
    assert.equal(timedOut.shipmentId, null);
    const repeat = await quotes(timeout);
    await check(await booking(timeout, repeat.id), 409, "COURIER_OPERATION_EXISTS");
    const invalid = await bookingFor(malformed);
    assert.equal(invalid.state, "UNCERTAIN");
    assert.equal(invalid.code, "INVALID_RESPONSE");
    const delayed = await bookingFor(recovered);
    fixture.recovery.set(delayed.id, { awb: "FIXTURE-RECOVERED", reference: "fixture-recovered" });
    const retries = fixture.counts.booking;
    await check(await support.call(`/platform/courier-operations/${delayed.id}/reconcile`, "POST", {}), 403);
    await check(await admin.call(`/platform/courier-operations/${delayed.id}/reconcile`, "POST", {}), 204);
    const entry = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `courier-op:${delayed.id}` } });
    const claim = await claimJob(db, new Date(), entry.id);
    assert.ok(claim);
    assert.equal((await runCourierOperation(db, runtime, claim)).ok, true);
    assert.equal(fixture.counts.booking, retries);
    assert.equal(fixture.counts.lookup, 1);
    const row = await db.courierOperation.findUniqueOrThrow({ where: { id: delayed.id } });
    assert.equal(row.state, "CONFIRMED");
    assert.equal((await db.shipment.findUniqueOrThrow({ where: { id: row.shipmentId ?? "" } })).awb, "FIXTURE-RECOVERED");
  });

  await t.test("reclaimed dispatch leases become uncertain without replaying a courier mutation", async () => {
    const [orderId] = await readyOrders(db, tenant, owner.user.id, ["P8-CRASH"]);
    assert.ok(orderId);
    const quote = await quotes(orderId);
    const actor = { id: owner.identity.id, userId: owner.user.id, requestId: randomUUID() };
    const result = await scope.write(actor, tenant, "shipments.book", (tx) => prepareOperation(tx, runtime, actor, tenant, randomUUID(),
      { kind: "BOOKING", orderId, providerId: good.id, quoteId: quote.id }));
    assert.ok(result.job);
    const formerlyClaimed = await claimJob(db, new Date(), result.job);
    assert.ok(formerlyClaimed);
    await db.courierOperation.update({ where: { id: result.id }, data: { state: "DISPATCHING", dispatchedAt: new Date() } });
    await db.billingJob.update({ where: { id: result.job }, data: { leaseUntil: new Date(0) } });
    const next = await claimJob(db, new Date(), result.job);
    assert.ok(next);
    const before = fixture.counts.booking;
    assert.equal((await runCourierOperation(db, runtime, next)).ok, true);
    assert.equal(fixture.counts.booking, before);
    await check(await support.call("/platform/courier-operations?state=UNCERTAIN"), 403);
    const rows = await check(await admin.call("/platform/courier-operations?state=UNCERTAIN"), 200);
    assert.ok(rows.items.some((row: { id: string; state: string }) => row.id === result.id && row.state === "UNCERTAIN"));
    assert.ok(!JSON.stringify(rows).includes(fixtureSecret));
  });

  await t.test("duplicate provider AWBs stay unresolved and pickup and cancellation respect verified capability and state", async () => {
    assert.equal((await bookingFor(dupe1)).state, "CONFIRMED");
    const duplicate = await bookingFor(dupe2);
    assert.equal(duplicate.state, "UNCERTAIN");
    assert.equal(duplicate.code, "DUPLICATE_AWB");
    const pickup = `${path}/shipments/${bookedShipment}/pickups`;
    const cancelled = `${path}/shipments/${bookedShipment}/cancel`;
    const time = { from: new Date(Date.now() + 3_600_000).toISOString(), to: new Date(Date.now() + 7_200_000).toISOString() };
    const pickupCap = { providerId_kind: { providerId: good.id, kind: "PICKUP" as const } };
    await db.courierCapability.update({ where: pickupCap, data: { enabled: false } });
    await check(await owner.call(pickup, "POST", time), 422, "COURIER_CAPABILITY_UNAVAILABLE");
    await db.courierCapability.update({ where: pickupCap, data: { enabled: true } });
    assert.equal((await check(await owner.call(pickup, "POST", time), 202)).state, "CONFIRMED");
    await check(await owner.call(pickup, "POST", time), 409, "COURIER_OPERATION_EXISTS");
    const cancelCap = { providerId_kind: { providerId: good.id, kind: "CANCELLATION" as const } };
    await db.courierCapability.update({ where: cancelCap, data: { enabled: false } });
    await check(await owner.call(cancelled, "POST", { reason: "CUSTOMER_REQUEST" }), 422, "COURIER_CAPABILITY_UNAVAILABLE");
    await db.courierCapability.update({ where: cancelCap, data: { enabled: true } });
    assert.equal((await check(await owner.call(cancelled, "POST", { reason: "CUSTOMER_REQUEST" }), 202)).state, "CONFIRMED");
    assert.equal((await check(await owner.call(`${path}/shipments/${bookedShipment}`), 200)).state, "CANCELLED");
    await check(await owner.call(cancelled, "POST", { reason: "CUSTOMER_REQUEST" }), 409, "SHIPMENT_STATE_INVALID");
  });

  await t.test("definitive rejection allows revision-safe draft reopening while ambiguous and pending attempts remain reserved", async () => {
    const [rejected, ambiguous, pendingOrder] = await readyOrders(db, tenant, owner.user.id,
      ["FIXTURE-REJECTED", "FIXTURE-AMBIGUOUS", "FIXTURE-PENDING"]) as [string, string, string];
    const first = await bookingFor(rejected);
    assert.equal(first.state, "FAILED");
    assert.equal(first.code, "REJECTED");
    assert.equal(first.shipmentId, null);
    const detailPath = `${path}/orders/${rejected}`;
    const detail = await check(await owner.call(detailPath), 200);
    assert.equal(detail.fulfillment.canReopen, true);
    await check(await viewer.call(`${detailPath}/reopen`, "POST", { revision: detail.revision }), 403);
    await check(await other.call(`/tenants/${otherTenant}/orders/${rejected}/reopen`, "POST", { revision: detail.revision }), 404);
    const key = randomUUID();
    for (let replay = 0; replay < 2; replay++) await check(await owner.call(`${detailPath}/reopen`, "POST", { revision: detail.revision }, key), 204);
    assert.equal((await check(await owner.call(detailPath), 200)).state, "DRAFT");
    assert.equal(await db.orderEvent.count({ where: { tenantId: tenant, orderId: rejected, action: "ORDER_REOPENED" } }), 1);

    for (const [orderId, expected] of [[ambiguous, "UNCERTAIN"], [pendingOrder, "PENDING"]] as const) {
      const attempt = await bookingFor(orderId);
      assert.equal(attempt.state, expected);
      assert.equal(attempt.shipmentId, null);
      const held = await check(await owner.call(`${path}/orders/${orderId}`), 200);
      assert.equal(held.fulfillment.booking.id, attempt.id);
      assert.equal(held.fulfillment.booking.active, true);
      await check(await owner.call(`${path}/orders/${orderId}/reopen`, "POST", { revision: held.revision }), 409, "ORDER_SHIPMENT_EXISTS");
      await check(await owner.call(`${path}/orders/${orderId}/state`, "PATCH", { revision: held.revision, change: { to: "CANCELLED", reason: "Avoid duplicate dispatch" } }), 409, "ORDER_SHIPMENT_EXISTS");
      await check(await booking(orderId, (await quotes(orderId)).id), 409, "COURIER_OPERATION_EXISTS");
      assert.equal(await db.shipment.count({ where: { tenantId: tenant, orderId } }), 0);
    }
    const scoped = await check(await owner.call(`${path}/shipping/operations?orderId=${ambiguous}&state=UNCERTAIN`, "GET"), 200);
    assert.equal(scoped.items.length, 1);
  });

  async function applyTracking(shipmentId: string, events: { code: string; occurredAt: string; providerEventId: string }[]) {
    const shipment = await db.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
    const credential = await db.courierCredential.findFirstOrThrow({ where: { tenantId: tenant, providerId: good.id, activeSlot: { not: null } } });
    const body = JSON.stringify({ awb: shipment.awb, deliveryId: randomUUID(), events });
    await check(await fetch(`${base}/tracking-webhooks/${credential.id}`, { method: "POST", body,
      headers: { "Content-Type": "application/json", "X-Fixture-Signature": signTrackingFixture(body) } }), 202);
    const delivery = await db.trackingDelivery.findFirstOrThrow({ where: { tenantId: tenant, shipmentId, processedAt: null } });
    const job = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `tracking-webhook:${delivery.id}` } });
    const claimed = await claimJob(db, new Date(), job.id);
    assert.ok(claimed);
    assert.equal((await runTrackingJob(db, runtime, claimed)).ok, true);
  }
  const occurred = (code: string, at: number, eventId = randomUUID()) => ({ code, occurredAt: new Date(at).toISOString(), providerEventId: eventId });
  const currentAnalytics = () => owner.call(`${path}/dashboard/analytics?period=last7`).then((response) => check(response, 200));

  await t.test("persisted COD order, booking, labels, pickup, exceptions and delivery agree across tenant views and dashboard", async () => {
    const start = await currentAnalytics();
    await check(await owner.call(`${path}/orders`, "POST", { ...orderFixture("WORKFLOW-INVALID"), paymentMode: "COD", codAmount: "9999.00" }), 422);
    const { id: orderId } = await check(await owner.call(`${path}/orders`, "POST", {
      ...orderFixture("WORKFLOW-COD"), paymentMode: "COD", codAmount: "50.00",
    }), 201);
    const draft = await check(await owner.call(`${path}/orders/${orderId}`), 200);
    await check(await owner.call(`${path}/orders/${orderId}/state`, "PATCH", { revision: draft.revision, change: { to: "CONFIRMED" } }), 204);
    assert.equal((await currentAnalytics()).orders.awaiting, start.orders.awaiting + 1);
    const booked = await bookingFor(orderId);
    assert.equal(booked.state, "CONFIRMED");
    const shipmentId = booked.shipmentId as string;
    const persisted = await db.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
    assert.equal(persisted.orderId, orderId);
    assert.equal(persisted.activeOrderId, orderId);
    assert.match(JSON.stringify(persisted.snapshot), /"paymentMode":"COD"/);
    assert.match(JSON.stringify(persisted.snapshot), /"codAmount":"50(?:\.00)?"/);
    const partial = await check(await owner.call(`${path}/labels/batches`, "POST", {
      type: "MERCHANT_BRANDED", shipmentIds: [shipmentId], options: { format: "A4" },
    }), 202);
    const label = await db.shippingLabel.findFirstOrThrow({ where: { tenantId: tenant, shipmentId, type: "MERCHANT_BRANDED" } });
    const job = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: labelJobKey(label.id) } });
    const claimed = await claimJob(db, new Date(), job.id);
    assert.ok(claimed);
    assert.equal((await runLabelJob(db, { courier: runtime, vault: labelStorage }, claimed)).ok, true);
    assert.equal((await check(await owner.call(`${path}/labels/batches/${partial.id}`), 200)).ready, 1);
    const pdf = await owner.call(`${path}/labels/${label.id}/file`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("Content-Type"), "application/pdf");
    await pdf.arrayBuffer();
    await check(await other.call(`/tenants/${otherTenant}/labels/${label.id}/file`), 404);
    const pickup = { from: new Date(Date.now() + 600_000).toISOString(), to: new Date(Date.now() + 900_000).toISOString() };
    await check(await viewer.call(`${path}/shipments/${shipmentId}/pickups`, "POST", pickup), 403);
    assert.equal((await check(await owner.call(`${path}/shipments/${shipmentId}/pickups`, "POST", pickup), 202)).state, "CONFIRMED");
    assert.equal((await check(await owner.call(`${path}/shipments/${shipmentId}`), 200)).status, "PICKUP_SCHEDULED");
    const scheduled = await check(await owner.call(`${path}/tracking/${shipmentId}`), 200);
    assert.equal(scheduled.status, "PICKUP_SCHEDULED");
    assert.equal(scheduled.statusAt, null);
    const stamp = Date.now();
    const exception = occurred("MISS", stamp - 30_000);
    await applyTracking(shipmentId, [occurred("MOVE", stamp - 45_000), exception]);
    await applyTracking(shipmentId, [exception, occurred("PICK", stamp - 50_000), occurred("DONE", stamp + 86_400_000)]);
    const tracked = await check(await owner.call(`${path}/tracking/${shipmentId}`), 200);
    assert.equal(tracked.status, "DELIVERY_ATTEMPTED");
    const timeline = await check(await owner.call(`${path}/tracking/${shipmentId}/events`), 200);
    assert.equal(timeline.items[0].futureDated, true);
    assert.equal(await db.trackingEvent.count({ where: { shipmentId, status: "DELIVERY_ATTEMPTED" } }), 1);
    assert.equal((await currentAnalytics()).shipments.byStatus.DELIVERY_ATTEMPTED, start.shipments.byStatus.DELIVERY_ATTEMPTED + 1);
    const exceptions = await check(await admin.call("/platform/courier-exceptions?status=DELIVERY_ATTEMPTED"), 200);
    assert.ok(exceptions.items.some((entry: { id: string }) => entry.id === shipmentId));
    await check(await support.call("/platform/courier-exceptions"), 403);
    await check(await owner.call(`${path}/shipments/${shipmentId}/cancel`, "POST", { reason: "OTHER" }), 409, "SHIPMENT_ALREADY_MOVING");
    await applyTracking(shipmentId, [occurred("DONE", stamp - 10_000)]);
    const finishedOrder = await check(await owner.call(`${path}/orders/${orderId}`), 200);
    assert.equal(finishedOrder.state, "CONFIRMED");
    assert.equal(finishedOrder.fulfillment.shipments[0].status, "DELIVERED");
    const delivered = await check(await owner.call(`${path}/shipments?status=DELIVERED`), 200);
    assert.ok(delivered.items.some((entry: { id: string }) => entry.id === shipmentId));
    const after = await currentAnalytics();
    assert.equal(after.orders.awaiting, start.orders.awaiting);
    assert.equal(after.shipments.byStatus.DELIVERED, start.shipments.byStatus.DELIVERED + 1);
    assert.equal(after.shipments.byStatus.DELIVERY_ATTEMPTED, start.shipments.byStatus.DELIVERY_ATTEMPTED);
  });

  await t.test("queued cancellation rechecks tracking and a conflicting confirmation cannot erase a terminal return", async () => {
    const [queuedOrder, conflictOrder] = await readyOrders(db, tenant, owner.user.id, ["WORKFLOW-QUEUED-CANCEL", "WORKFLOW-CONFLICT"]) as [string, string];
    const queued = await bookingFor(queuedOrder);
    const before = fixture.counts.cancellation;
    const prepared = await scope.write(owner.identity, tenant, "shipments.cancel", (tx) => prepareOperation(tx, runtime,
      { id: owner.identity.id, userId: owner.user.id, requestId: randomUUID() }, tenant, randomUUID(), {
        kind: "CANCELLATION", shipmentId: queued.shipmentId, reason: "OTHER",
      }));
    await applyTracking(queued.shipmentId, [occurred("MOVE", Date.now() - 10_000)]);
    assert.ok(prepared.job);
    const claim = await claimJob(db, new Date(), prepared.job);
    assert.ok(claim);
    await runCourierOperation(db, runtime, claim);
    const result = await check(await owner.call(`${path}/shipping/operations/${prepared.id}`), 200);
    assert.equal(result.state, "FAILED");
    assert.equal(result.code, "SHIPMENT_PROGRESS_CHANGED");
    assert.equal(fixture.counts.cancellation, before);

    const booked = await bookingFor(conflictOrder);
    const adapter = runtime.registry.get(okCode, "SANDBOX")!;
    const cancel = adapter.cancel;
    const lookup = adapter.findCancellation;
    adapter.cancel = async () => ({ state: "PENDING", reference: "held-cancellation" });
    adapter.findCancellation = async () => ({ state: "CONFIRMED", reference: "conflicting-cancellation" });
    try {
      const pending = await check(await owner.call(`${path}/shipments/${booked.shipmentId}/cancel`, "POST", { reason: "OTHER" }), 202);
      assert.equal(pending.state, "PENDING");
      const start = await currentAnalytics();
      const now = Date.now();
      await applyTracking(booked.shipmentId, [occurred("RETURN", now - 2_000)]);
      assert.equal((await currentAnalytics()).shipments.byStatus.RTO_INITIATED, start.shipments.byStatus.RTO_INITIATED + 1);
      await applyTracking(booked.shipmentId, [occurred("BACK", now - 1000)]);
      const auditScope = { actorId: admin.user.id, tenantId: tenant, action: "COURIER_RECONCILIATION_QUEUED" };
      const priorReviews = await db.platformAuditEvent.count({ where: auditScope });
      await check(await admin.call(`/platform/courier-operations/${pending.id}/reconcile`, "POST", {}), 204);
      assert.equal(await db.platformAuditEvent.count({ where: auditScope }), priorReviews + 1);
      const job = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `courier-op:${pending.id}` } });
      const claimed = await claimJob(db, new Date(), job.id);
      assert.ok(claimed);
      await runCourierOperation(db, runtime, claimed);
      const held = await check(await owner.call(`${path}/shipping/operations/${pending.id}`), 200);
      assert.equal(held.state, "UNCERTAIN");
      assert.equal(held.code, "TRACKING_CONFLICT");
      assert.equal((await check(await owner.call(`${path}/shipments/${booked.shipmentId}`), 200)).status, "RTO_DELIVERED");
      assert.equal((await currentAnalytics()).shipments.byStatus.RTO_DELIVERED, start.shipments.byStatus.RTO_DELIVERED + 1);
      const row = await db.shipment.findUniqueOrThrow({ where: { id: booked.shipmentId } });
      assert.equal(row.activeOrderId, conflictOrder);
      assert.equal(row.cancelledAt, null);
    } finally {
      adapter.cancel = cancel;
      adapter.findCancellation = lookup;
    }
  });

  await t.test("credential rotation is authenticated, sealed, tamper resistant and redacted from API, logs and audit", async () => {
    const path = `/platform/courier-credentials/${tenant}`;
    const binding = `${path}/${good.id}`;
    const body = { environment: "SANDBOX", pickupPin: "110001", credentials: { token: fixtureSecret } };
    await check(await support.call(binding, "PUT", body), 403);
    await check(await admin.call(binding, "PUT", { ...body, environment: "LIVE" }), 503);
    await check(await admin.call(binding, "PUT", body), 204);
    const result = await check(await admin.call(path), 200);
    assert.equal(result.items.find((row: { id: string }) => row.id === good.id).credential.pickupPin, "110001");
    const text = JSON.stringify(result);
    assert.ok(!text.includes(fixtureSecret) && !text.includes("ciphertext"));
    const credentials = await db.courierCredential.findMany({ where: { tenantId: tenant, providerId: good.id }, take: 5 });
    assert.equal(credentials.length, 2);
    const current = credentials.find((row) => row.activeSlot);
    assert.ok(current);
    assert.ok(!current.ciphertext.includes(fixtureSecret));
    assert.equal(vault.open(current).token, fixtureSecret);
    assert.throws(() => vault.open({ ...current, tenantId: otherTenant }), /unavailable/);
    const parts = current.ciphertext.split(".");
    parts[4] = (parts[4]?.startsWith("A") ? "B" : "A") + parts[4]?.slice(1);
    assert.throws(() => vault.open({ ...current, ciphertext: parts.join(".") }), /unavailable/);
    assert.equal(courierVault({}), undefined);
    assert.throws(() => courierVault({ COURIER_ENCRYPTION_KEY: "wrong" }), /Invalid courier/);
    const health = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `courier-health:${current.id}` } });
    const job = await claimJob(db, new Date(), health.id);
    assert.ok(job);
    assert.equal((await runCourierMaintenance(db, runtime, job)).ok, true);
    assert.equal((await db.courierCredential.findUniqueOrThrow({ where: { id: current.id } })).healthCode, "AVAILABLE");
    assert.equal((await bookingFor(b)).state, "CONFIRMED");
    await check(await admin.call(`${binding}?environment=SANDBOX`, "DELETE"), 204);
    await check(await owner.call(`/tenants/${tenant}/shipping/quotes`, "POST", { orderId: a, providerId: good.id }), 503, "COURIER_CREDENTIAL_UNAVAILABLE");
    const audit = await db.platformAuditEvent.findMany({ where: { actorId: admin.user.id }, take: 10 });
    assert.deepEqual(audit.map((row) => row.action).filter((action) => action.startsWith("COURIER_CREDENTIAL_")).sort(),
      ["COURIER_CREDENTIAL_CONFIGURED", "COURIER_CREDENTIAL_RETIRED"]);
    assert.match(JSON.stringify(audit), /"operation":"ROTATE"/);
    assert.match(JSON.stringify(audit), /"operation":"REVOKE"/);
    assert.ok(!JSON.stringify(audit).includes(fixtureSecret));
    assert.ok(!logs.join("").includes(fixtureSecret));
  });
});
