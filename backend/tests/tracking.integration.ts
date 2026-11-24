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
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { claimJob } from "../src/modules/billing/jobs.js";
import { credentialSlot } from "../src/modules/shipments/credentials.js";
import { TrackingFault } from "../src/modules/shipments/providers.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { discoverTracking, pollKey, reservePoll, runTrackingJob } from "../src/modules/tracking/sync.js";
import { createTrackingWebhooks } from "../src/modules/tracking/webhooks.js";
import { cleanupCourier, createCourierFixture, fixtureSecret, readyOrders, seedCourier, signTrackingFixture } from "./courier-fixture.js";
import { cleanupOrders } from "./order-fixture.js";
import { billingTestDatabase } from "./razorpay-fixture.js";

const origin = "http://127.0.0.1:5173";

test("Phase 9 tracking through Express and migrated MariaDB", async (t) => {
  const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
  const cfg = parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL, ALLOWED_ORIGINS: origin });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, cfg);
  const scope = new TenantScope(db, new Sessions(db, auth));
  const session = resolveSession(scope.sessions, false);
  const code = `p9-${randomUUID().slice(0, 8)}`;
  const codes = [code, `${code}-unverified`];
  const fixture = createCourierFixture(codes, [code]);
  const { runtime } = fixture;
  const logs: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, done) { logs.push(String(chunk)); done(); } }));
  const server = createApp(cfg, { logger, checkReadiness: checkSchemaBaseline(db),
    tenants: createTenantRouter(scope, session, undefined, undefined, runtime), platform: createPlatformRouter(scope, session, runtime),
    trackingWebhooks: createTrackingWebhooks(db, runtime) }).listen(0, "127.0.0.1");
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
      await db.platformAuditEvent.deleteMany({ where: { actorId: { in: users } } });
      await db.tenant.deleteMany({ where: { id: { in: tenants } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally { await db.$disconnect(); }
  });

  async function check(response: Response, status: number, error?: string) {
    const body = await response.text();
    assert.equal(response.status, status, body);
    const parsed = body ? JSON.parse(body) : null;
    if (error) assert.equal(parsed?.error?.code, error);
    return parsed?.data;
  }
  async function business() {
    const row = await db.tenant.create({ data: { name: `Tracking contract ${randomUUID()}`, status: "ACTIVE" } });
    tenants.push(row.id);
    return row.id;
  }
  async function user(tenantId?: string, role: "OWNER" | "VIEWER" = "OWNER", platform?: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const record = await db.user.create({ data: { email: `${randomUUID()}@example.test`, name: "Tracking fixture",
      emailVerifiedAt: new Date(), ...(platform && { platformRole: { create: { role: platform } } }) } });
    users.push(record.id);
    if (tenantId) await db.tenantMembership.create({ data: { tenantId, userId: record.id, role } });
    const { token } = await db.$transaction((tx) => scope.sessions.issue(tx, record.id));
    const identity = await scope.sessions.resolve(token, false);
    assert.ok(identity);
    const call = (path: string, body?: unknown) => fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: `${sessionCookieSettings(false).name}=${token}`,
        ...(body !== undefined && { Origin: origin, "Content-Type": "application/json",
          "X-CSRF-Token": identity.csrfToken, "Idempotency-Key": randomUUID() }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (tenantId) await check(await call("/tenants/select", { tenantId }), 200);
    return { id: record.id, call };
  }
  const tenant = await business();
  const different = await business();
  const owner = await user(tenant);
  const viewer = await user(tenant, "VIEWER");
  const outsider = await user(different);
  const admin = await user(undefined, "OWNER", "SUPER_ADMIN");
  const support = await user(undefined, "OWNER", "SUPPORT_ADMIN");
  const provider = await seedCourier(db, tenant, code, "Tracking adapter fixture", { tracking: true });
  const unavailable = await seedCourier(db, tenant, codes[1]!, "Unverified tracking fixture");
  const prefix = `/tenants/${tenant}`;
  const [order1, order2, order3] = await readyOrders(db, tenant, owner.id, ["TRACK-ONE", "TRACK-TWO", "TRACK-THREE"]);
  async function book(orderId: string, providerId: string): Promise<string> {
    const quote = await check(await owner.call(prefix + "/shipping/quotes", { orderId, providerId }), 201);
    const booking = await check(await owner.call(prefix + "/shipping/bookings", { orderId, providerId, quoteId: quote.id }), 202);
    assert.equal(booking.state, "CONFIRMED");
    return booking.shipmentId;
  }
  const shipment = await book(order1!, provider.id);
  const otherShipment = await book(order2!, provider.id);
  const unverified = await book(order3!, unavailable.id);
  const record = await db.shipment.findUniqueOrThrow({ where: { id: shipment } });
  const otherRecord = await db.shipment.findUniqueOrThrow({ where: { id: otherShipment } });
  const credential = await db.courierCredential.findFirstOrThrow({ where: { tenantId: tenant, providerId: provider.id } });
  const path = `${prefix}/tracking/${shipment}`;
  const webhook = (body: string, signature = signTrackingFixture(body), target = credential.id) =>
    fetch(`${base}/tracking-webhooks/${target}`, { method: "POST", body,
      headers: { "Content-Type": "application/json", "X-Fixture-Signature": signature } });
  const when = (hour: number) => `2026-11-19T${String(hour).padStart(2, "0")}:00:00Z`;
  const movement = { code: "MOVE", occurredAt: when(10), location: "Delhi sorting hub", providerEventId: "carrier-movement" };
  const packet = (events: unknown[], deliveryId = randomUUID(), awb = record.awb) => JSON.stringify({
    awb, deliveryId, tenantId: different, events,
  });
  const takePoll = async (target = shipment) => db.billingJob.findUniqueOrThrow({ where: { dedupeKey: pollKey(target) } });
  async function runPoll(target = shipment) {
    const job = await takePoll(target);
    await db.billingJob.update({ where: { id: job.id }, data: { runAt: new Date(0) } });
    const claimed = await claimJob(db, new Date(), job.id);
    assert.ok(claimed);
    return runTrackingJob(db, runtime, claimed);
  }
  async function applyWebhook(body: string) {
    await check(await webhook(body), 202);
    const job = await db.billingJob.findFirstOrThrow({ where: { kind: "TRACKING_WEBHOOK", state: "QUEUED" }, orderBy: { runAt: "asc" } });
    const claimed = await claimJob(db, new Date(), job.id);
    assert.ok(claimed);
    assert.equal((await runTrackingJob(db, runtime, claimed)).ok, true);
    return job.id;
  }

  await t.test("tenant, object, role, settings and refresh quota gates", async () => {
    assert.equal((await check(await owner.call(path), 200)).state, "PENDING");
    assert.equal((await check(await owner.call(`${prefix}/tracking/${unverified}`), 200)).state, "UNVERIFIED");
    await check(await owner.call(`${prefix}/tracking/${unverified}/refresh`, {}), 422, "TRACKING_UNAVAILABLE");
    await check(await fetch(base + path), 401);
    await check(await outsider.call(path), 404);
    await check(await outsider.call(`/tenants/${different}/tracking/${shipment}/events`), 404);
    await check(await outsider.call(`/tenants/${different}/tracking/${shipment}/refresh`, {}), 404);
    await check(await viewer.call(path + "/refresh", {}), 403);
    await check(await owner.call(path + "/refresh", { url: "http://169.254.169.254", callback: "https://example.test" }), 422);
    assert.deepEqual(await check(await owner.call(path + "/refresh", {}), 202), { accepted: true });
    const limited = await owner.call(path + "/refresh", {});
    assert.ok(Number(limited.headers.get("Retry-After")) > 0);
    await check(limited, 429, "TRACKING_REFRESH_LIMIT");
    assert.equal(await db.tenantAuditEvent.count({ where: { tenantId: tenant, action: "TRACKING_REFRESH_QUEUED" } }), 1);
    assert.equal(await discoverTracking(db, runtime), 1);
    assert.equal(await discoverTracking(db, runtime), 0);
    await check(await support.call("/platform/tracking"), 403);
    await assert.rejects(db.trackingSync.create({ data: { shipmentId: unverified, tenantId: different, providerId: unavailable.id } }),
      /foreign key constraint/i);
  });

  await t.test("one lease owner persists polling results and deduplicates recurring events", async () => {
    fixture.tracking.set(record.awb, [movement]);
    const job = await takePoll();
    const claims = await Promise.all(Array.from({ length: 4 }, () => claimJob(db, new Date(), job.id)));
    const owned = claims.filter((claim) => !!claim);
    assert.equal(owned.length, 1);
    assert.ok((await runTrackingJob(db, runtime, owned[0]!)).ok);
    assert.equal(fixture.counts.tracking, 1);
    const detail = await check(await owner.call(path), 200);
    assert.equal(detail.status, "IN_TRANSIT");
    assert.equal(detail.state, "SUCCESS");
    assert.equal(detail.newEvents, 1);
    assert.ok(detail.lastSuccessAt);
    assert.ok((await runPoll()).ok);
    assert.equal((await check(await viewer.call(path), 200)).newEvents, 0);
    assert.equal(await db.trackingEvent.count({ where: { shipmentId: shipment } }), 1);
  });

  await t.test("raw signature, replay, schema, size, credential binding and sensitive field protection", async () => {
    const callback = packet([movement]);
    await check(await webhook(callback, "0".repeat(64)), 401, "INVALID_WEBHOOK_SIGNATURE");
    await check(await webhook(callback + " ", signTrackingFixture(callback)), 401);
    await check(await webhook("{}"), 422, "INVALID_TRACKING_PAYLOAD");
    await check(await webhook("x".repeat(33 * 1024)), 413);
    await check(await webhook(packet([movement], randomUUID(), "MISSING-AWB")), 404);
    await check(await webhook(callback, signTrackingFixture(callback), randomUUID()), 404);
    await db.tenantCourierAssignment.create({ data: { tenantId: different, providerId: provider.id } });
    const foreign = { id: randomUUID(), tenantId: different, providerId: provider.id, environment: "SANDBOX" as const };
    await db.courierCredential.create({ data: { ...foreign, activeSlot: credentialSlot(different, provider.id, "SANDBOX"),
      pickupPin: credential.pickupPin, keyId: fixture.vault.currentId, ciphertext: fixture.vault.seal(foreign, { token: fixtureSecret }) } });
    await check(await webhook(callback, signTrackingFixture(callback), foreign.id), 404);
    await check(await webhook(JSON.stringify({ awb: record.awb, providerRef: "wrong-reference", events: [] })), 404);
    const raw = packet([movement, { code: "NEW", providerDate: "2026-11-19", location: fixtureSecret,
      description: '<img src=x onerror="globalThis.__trackingXss=1"> Received user@example.test +91 9999999999',
      token: fixtureSecret, arbitraryCallback: "http://169.254.169.254" }]);
    const [first, second] = await Promise.all([webhook(raw), webhook(raw)]);
    await check(first, 202); await check(second, 202);
    assert.equal(await db.trackingDelivery.count({ where: { shipmentId: shipment } }), 1);
    await check(await webhook(raw + " "), 409, "TRACKING_WEBHOOK_CONFLICT");
    await applyWebhook(raw);
    await check(await webhook(raw), 202);
    const delivery = await db.trackingDelivery.findFirstOrThrow({ where: { shipmentId: shipment } });
    assert.equal(delivery.outcome, "SUCCESS");
    assert.equal(delivery.payload, null);
    const timeline = await check(await owner.call(path + "/events?limit=1"), 200);
    assert.equal(timeline.items[0].status, "IN_TRANSIT");
    const tail = await check(await owner.call(path + "/events?limit=1&cursor=" + timeline.nextCursor), 200);
    assert.equal(tail.items[0].status, "UNKNOWN");
    assert.equal(tail.items[0].providerDate, "2026-11-19");
    assert.equal(tail.items[0].location, null);
    assert.equal(tail.items[0].description, "Received [redacted] [redacted]");
    assert.equal(tail.items[0].payload, undefined);
    assert.equal(tail.nextCursor, null);
    assert.doesNotMatch(JSON.stringify(await db.trackingEvent.findMany({ where: { shipmentId: shipment } })),
      /courier-fixture-not-a-provider-key|user@example|9999999999|onerror|169\.254/);
    assert.doesNotMatch(logs.join(""), /courier-fixture-not-a-provider-key|user@example|onerror|169\.254/);
  });

  await t.test("provider rate limits, malformed responses, backoff, exhaustion and lease recovery", async () => {
    const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 60_000);
    const limiter = await Promise.all(Array.from({ length: 7 }, () => reservePoll(db, unavailable.id, "SANDBOX", 3, minute)));
    assert.equal(limiter.filter(Boolean).length, 3);
    assert.equal(await reservePoll(db, unavailable.id, "LIVE", 3, minute), true);
    fixture.tracking.set(otherRecord.awb, { invalid: true, secret: fixtureSecret });
    assert.deepEqual(await runPoll(otherShipment), { ok: false, code: "INVALID_RESPONSE" });
    let job = await takePoll(otherShipment);
    assert.equal(job.state, "QUEUED");
    assert.ok(job.runAt.valueOf() >= Date.now() + 28_000);
    fixture.tracking.set(otherRecord.awb, new TrackingFault("RATE_LIMITED", 120));
    assert.deepEqual(await runPoll(otherShipment), { ok: false, code: "RATE_LIMITED" });
    job = await takePoll(otherShipment);
    assert.ok(job.runAt.valueOf() >= Date.now() + 118_000);
    const expired = await db.billingJob.update({ where: { id: job.id }, data: {
      state: "RUNNING", claimToken: randomUUID(), attempts: 7, leaseUntil: new Date(0), runAt: new Date(0),
    } });
    fixture.tracking.set(otherRecord.awb, new Error(fixtureSecret));
    const recovered = await claimJob(db, new Date(), job.id);
    assert.equal(recovered?.attempts, 8);
    assert.ok(recovered);
    const calls = fixture.counts.tracking;
    await runTrackingJob(db, runtime, expired);
    assert.equal(fixture.counts.tracking, calls);
    assert.deepEqual(await runTrackingJob(db, runtime, recovered), { ok: false, code: "TRANSIENT" });
    job = await takePoll(otherShipment);
    assert.equal(job.state, "DEAD");
    assert.equal(await claimJob(db, new Date(Date.now() + 4 * 60 * 60_000), job.id), undefined);
    assert.equal((await check(await owner.call(`${prefix}/tracking/${otherShipment}`), 200)).state, "FAILED");
    await check(await support.call(`/platform/tracking/jobs/${job.id}/retry`, {}), 403);
    assert.equal((await check(await admin.call("/platform/tracking/jobs?filter=dead"), 200)).items.some((row: { id: string }) => row.id === job.id), true);
    await check(await admin.call(`/platform/tracking/jobs/${job.id}/retry`, {}), 202);
    assert.equal((await takePoll(otherShipment)).state, "QUEUED");
    assert.equal(await db.platformAuditEvent.count({ where: { action: "TRACKING_JOB_RETRY_QUEUED", actorId: admin.id } }), 1);
  });

  await t.test("retired booking credentials stop both ingestion paths and restored access resumes discovery", async () => {
    const job = await takePoll(otherShipment);
    await db.courierCredential.update({ where: { id: credential.id }, data: { activeSlot: null, retiredAt: new Date() } });
    try {
      assert.equal((await check(await owner.call(path), 200)).state, "UNAVAILABLE");
      await check(await webhook(packet([movement])), 404);
      const calls = fixture.counts.tracking;
      await runPoll(otherShipment);
      assert.equal(fixture.counts.tracking, calls);
      assert.equal((await takePoll(otherShipment)).state, "DONE");
      assert.equal(await db.trackingAttempt.count({ where: { jobId: job.id, outcome: "INELIGIBLE" } }), 1);
    } finally {
      await db.courierCredential.update({ where: { id: credential.id }, data: { activeSlot: credential.activeSlot, retiredAt: null } });
    }
    assert.equal(await discoverTracking(db, runtime), 1);
  });

  await t.test("delayed milestones and deterministic terminal conflicts across arrival orders", async () => {
    const candidates = [{ code: "DONE", occurredAt: when(18) }, { code: "BACK", occurredAt: when(17) },
      { code: "OUT", occurredAt: when(14) }, { code: "HOLD", occurredAt: when(20) }, { code: "PICK", occurredAt: when(9) }];
    for (const event of candidates) await applyWebhook(packet([event]));
    const reversed = [...candidates].reverse();
    await applyWebhook(packet(reversed.slice(0, -1), randomUUID(), otherRecord.awb));
    await applyWebhook(packet(reversed.slice(-1), randomUUID(), otherRecord.awb));
    assert.equal((await check(await owner.call(path), 200)).status, "DELIVERED");
    assert.equal((await check(await owner.call(`${prefix}/tracking/${otherShipment}`), 200)).status, "DELIVERED");
    await check(await owner.call(path + "/refresh", {}), 422);
    const before = fixture.counts.tracking;
    assert.ok((await runPoll()).ok);
    assert.equal(fixture.counts.tracking, before);
    assert.equal((await takePoll()).state, "DONE");
    await check(await admin.call(`/platform/tracking/${shipment}/reconcile`, {}), 204);
    assert.equal(await db.platformAuditEvent.count({ where: { action: "TRACKING_HISTORY_RECONCILED", actorId: admin.id } }), 1);
    const summary = await check(await admin.call("/platform/tracking"), 200);
    const monitor = summary.providers.find((row: { id: string }) => row.id === provider.id);
    assert.ok(monitor.polling && monitor.webhooks && monitor.successful >= 3);
    assert.equal(monitor.invalidWebhooks, 2);
    assert.equal(monitor.rateLimited, 1);
    assert.doesNotMatch(JSON.stringify(summary), /ciphertext|credentialId|courier-fixture-not-a-provider-key/);
  });
});
