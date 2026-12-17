import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { Writable } from "node:stream";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { claimJob } from "../src/modules/billing/jobs.js";
import { labelJobKey, purgeExpiredLabels, runLabelJob } from "../src/modules/labels/labels.js";
import { labelSizes, validateLabelPdf } from "../src/modules/labels/pdf.js";
import { LabelVault } from "../src/modules/labels/storage.js";
import { ProviderFault } from "../src/modules/shipments/providers.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { cleanupCourier, createCourierFixture, fixtureSecret, readyOrders, seedCourier } from "./courier-fixture.js";
import { cleanupOrders } from "./order-fixture.js";
import { billingTestDatabase } from "./razorpay-fixture.js";

const origin = "http://127.0.0.1:5173";

test("Phase 10 labels and encrypted files through Express and MariaDB", async (t) => {
  const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
  const configuration = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, configuration);
  const scope = new TenantScope(db, new Sessions(db, auth));
  const session = resolveSession(scope.sessions, false);
  const code = `p10-${randomUUID().slice(0, 8)}`;
  const unsafeCode = `${code}-unsafe`;
  const unverifiedCode = `${code}-unverified`;
  const codes = [code, unsafeCode, unverifiedCode];
  const { runtime: courier } = createCourierFixture(codes);
  const vault = new LabelVault({ id: "local-label-test", key: randomBytes(32) });
  const runtime = { courier, vault };
  const logs: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, done) { logs.push(String(chunk)); done(); } }));
  const server = createApp(configuration, { logger, checkReadiness: checkSchemaBaseline(db),
    tenants: createTenantRouter(scope, session, undefined, undefined, courier, vault),
    platform: createPlatformRouter(scope, session, courier, vault) }).listen(0, "127.0.0.1");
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
    const text = await response.text();
    assert.equal(response.status, status, text);
    const body = text ? JSON.parse(text) : null;
    if (error) assert.equal(body?.error?.code, error);
    return body?.data;
  }
  async function business() {
    const row = await db.tenant.create({ data: { name: "Phase 10 test merchant", status: "ACTIVE", contactEmail: "merchant-label@example.test" } });
    tenants.push(row.id);
    return row.id;
  }
  async function account(tenantId?: string, role: "OWNER" | "VIEWER" = "OWNER", platform?: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, name: "Test user", emailVerifiedAt: new Date(),
      ...(platform && { platformRole: { create: { role: platform } } }) } });
    users.push(user.id);
    if (tenantId) await db.tenantMembership.create({ data: { tenantId, userId: user.id, role } });
    const { token } = await db.$transaction((tx) => scope.sessions.issue(tx, user.id));
    const identity = await scope.sessions.resolve(token, false);
    assert.ok(identity);
    const call = (path: string, body?: unknown, key: string = randomUUID(), csrf = identity.csrfToken) => fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: `${sessionCookieSettings(false).name}=${token}`,
        ...(body !== undefined && { Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": csrf, "Idempotency-Key": key }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (tenantId) await check(await call("/tenants/select", { tenantId }), 200);
    return { id: user.id, call };
  }
  const tenant = await business();
  const foreign = await business();
  const owner = await account(tenant);
  const viewer = await account(tenant, "VIEWER");
  const outsider = await account(foreign);
  const admin = await account(undefined, "OWNER", "SUPER_ADMIN");
  const support = await account(undefined, "OWNER", "SUPPORT_ADMIN");
  const prefix = `/tenants/${tenant}`;
  const route = prefix + "/labels";
  const good = await seedCourier(db, tenant, code, "Read-only courier label fixture");
  const unsafe = await seedCourier(db, tenant, unsafeCode, "Side-effect courier label fixture");
  const unavailable = await seedCourier(db, tenant, unverifiedCode, "Unverified courier fixture");
  for (const provider of [good, unsafe]) {
    await db.courierCapability.create({ data: { providerId: provider.id, kind: "LABEL_RETRIEVAL", enabled: true,
      reference: "Local synthetic label contract", verifiedAt: new Date(0) } });
  }
  const source = await PDFDocument.create();
  const page = source.addPage([288, 432]);
  page.drawText("Isolated courier label fixture", { x: 20, y: 370, size: 12 });
  const providerBytes = await source.save();
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
  let behavior: "PDF" | "UNSAFE_URL" | "TIMEOUT" = "PDF";
  let calls = 0;
  const adapter = courier.registry.get(code, "SANDBOX")!;
  adapter.labelMode = "READ_ONLY";
  adapter.label = async (subject) => {
    assert.ok(subject.awb.startsWith("FIXTURE-") && subject.providerRef.startsWith("fixture-"));
    calls++;
    if (behavior === "TIMEOUT") throw new ProviderFault("TIMEOUT");
    if (behavior === "UNSAFE_URL") return { source: "HTTPS", mediaType: "application/pdf",
      url: `http://127.0.0.1/private?token=${fixtureSecret}` };
    return { source: "BYTES", mediaType: "application/pdf", bytes: providerBytes, expiresAt, filename: "<img onerror=x>.pdf", providerLabelRef: "fixture-label-ref" };
  };
  let unsafeCalls = 0;
  const unsafeAdapter = courier.registry.get(unsafeCode, "SANDBOX")!;
  unsafeAdapter.labelMode = "MAY_CREATE";
  unsafeAdapter.label = async () => { unsafeCalls++; throw new ProviderFault("TIMEOUT"); };
  const [firstOrder, secondOrder, noProofOrder, unsafeOrder] = await readyOrders(db, tenant, owner.id, ["LABEL-ONE", "LABEL-TWO", "LABEL-UNVERIFIED", "LABEL-SIDE"]);
  const [otherOrder] = await readyOrders(db, foreign, outsider.id, ["FOREIGN-LABEL"]);
  const outside = await seedCourier(db, foreign, `${code}-foreign`, "Foreign booking fixture");
  codes.push(outside.code);
  const outsideAdapter = { ...adapter, code: outside.code };
  const { ProviderRegistry } = await import("../src/modules/shipments/providers.js");
  courier.registry = ProviderRegistry.forFixtures([adapter, unsafeAdapter, courier.registry.get(unverifiedCode, "SANDBOX")!, outsideAdapter]);
  async function book(user: typeof owner, businessId: string, orderId: string, providerId: string) {
    const path = `/tenants/${businessId}/shipping/`;
    const quote = await check(await user.call(path + "quotes", { orderId, providerId }), 201);
    const result = await check(await user.call(path + "bookings", { orderId, providerId, quoteId: quote.id }), 202);
    assert.equal(result.state, "CONFIRMED");
    return result.shipmentId as string;
  }
  const first = await book(owner, tenant, firstOrder!, good.id);
  const second = await book(owner, tenant, secondOrder!, good.id);
  const noProof = await book(owner, tenant, noProofOrder!, unavailable.id);
  const sideEffect = await book(owner, tenant, unsafeOrder!, unsafe.id);
  const outsideShipment = await book(outsider, foreign, otherOrder!, outside.id);
  const merchant = (shipmentIds: string[], format = "A4") => ({ type: "MERCHANT_BRANDED", shipmentIds, options: { format } });
  const official = (shipmentIds: string[]) => ({ type: "OFFICIAL_COURIER", shipmentIds });
  const create = (body: unknown, key?: string) => owner.call(route + "/batches", body, key).then((response) => check(response, 202));
  const batch = (id: string) => owner.call(`${route}/batches/${id}`).then((response) => check(response, 200));
  const file = (id: string) => `${route}/${id}/file`;
  async function run(id: string, force = false) {
    const job = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: labelJobKey(id) } });
    if (force) await db.billingJob.update({ where: { id: job.id }, data: { runAt: new Date(0) } });
    const claimed = await claimJob(db, new Date(), job.id);
    assert.ok(claimed);
    return runLabelJob(db, runtime, claimed);
  }
  let firstLabel: string;
  let secondLabel: string;

  await t.test("concurrent requests deduplicate queued work and preserve partial batch order", async () => {
    await check(await viewer.call(route + "/batches", merchant([first])), 403);
    await check(await owner.call(route + "/batches", merchant([first]), randomUUID(), "bad-csrf"), 403);
    await check(await owner.call(route + "/batches", merchant([first, first])), 422);
    await check(await owner.call(route + "/batches", { ...official([first]), url: "http://local/private" }), 422);
    const requestKey = randomUUID();
    const [one, duplicate, alternate] = await Promise.all([
      create(merchant([first, outsideShipment, second]), requestKey), create(merchant([first, outsideShipment, second]), requestKey),
      create(merchant([first])),
    ]);
    assert.equal(one.id, duplicate.id);
    await check(await owner.call(route + "/batches", merchant([second]), requestKey), 409, "IDEMPOTENCY_CONFLICT");
    const detail = await batch(one.id);
    firstLabel = detail.items[0].label.id;
    secondLabel = detail.items[2].label.id;
    assert.equal((await batch(alternate.id)).items[0].label.id, firstLabel);
    assert.equal(detail.items[1].position, 2);
    assert.equal(detail.items[1].label, null);
    assert.equal(detail.items[1].rejection, "LABEL_SHIPMENT_INELIGIBLE");
    assert.equal(detail.pending, 2);
    await check(await owner.call(`${route}/batches/${one.id}/archive`), 409);
    const firstJob = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: labelJobKey(firstLabel) } });
    const claims = (await Promise.all(Array.from({ length: 4 }, () => claimJob(db, new Date(), firstJob.id)))).filter((job) => !!job);
    assert.equal(claims.length, 1);
    assert.equal((await runLabelJob(db, runtime, claims[0]!)).ok, true);
    assert.equal((await run(secondLabel)).ok, true);
    const result = await batch(one.id);
    assert.equal(result.ready, 2);
    assert.equal(result.failed, 1);
    const response = await owner.call(`${route}/batches/${one.id}/archive`);
    assert.equal(response.headers.get("Content-Type"), "application/zip");
    const unzip = unzipSync(new Uint8Array(await response.arrayBuffer()));
    assert.equal(Object.keys(unzip).length, 3);
    assert.match(Buffer.from(unzip["summary.csv"]!).toString(), /2,,UNAVAILABLE,LABEL_SHIPMENT_INELIGIBLE/);
    assert.ok(Object.keys(unzip).some((name) => name.startsWith("03-merchant-label-")));
  });

  await t.test("downloads validate session, tenant, print permission, ownership, integrity and headers", async () => {
    await check(await fetch(base + file(firstLabel)), 401);
    await check(await outsider.call(`/tenants/${foreign}/labels/${firstLabel}/file`), 404);
    await check(await viewer.call(file(firstLabel)), 403);
    await check(await viewer.call(`${route}/${firstLabel}/print`, {}), 403);
    await check(await owner.call(`${route}/${encodeURIComponent("../private")}/file`), 422);
    await check(await owner.call(file(firstLabel) + "?path=private"), 422);
    const response = await owner.call(file(firstLabel));
    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Disposition") ?? "", /^attachment; filename="merchant-label-[a-f0-9-]+\.pdf"$/);
    assert.match(response.headers.get("Cache-Control") ?? "", /private.*no-store/);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal((await validateLabelPdf(bytes, "A4")).pageCount, 1);
    const asset = await db.shippingLabelAsset.findUniqueOrThrow({ where: { labelId: firstLabel } });
    assert.doesNotMatch(Buffer.from(asset.ciphertext).toString(), /%PDF|Local Example Recipient/);
    assert.deepEqual(vault.open(asset), Buffer.from(bytes));
    await check(await owner.call(`${route}/${firstLabel}/print`, {}), 204);
    assert.equal(await db.tenantAuditEvent.count({ where: { tenantId: tenant, action: "SHIPPING_LABEL_PRINT_REQUESTED" } }), 1);
    const history = await check(await viewer.call(route + "?state=READY&limit=1"), 200);
    assert.ok(history.nextCursor);
    assert.doesNotMatch(JSON.stringify(history), /recipient|9876543210|ciphertext|local-label-test/i);
    const following = await check(await viewer.call(route + "?state=READY&limit=1&cursor=" + history.nextCursor), 200);
    assert.notEqual(history.items[0].id, following.items[0].id);
    await db.shippingLabelAsset.update({ where: { labelId: secondLabel }, data: { ciphertext: Buffer.alloc(90) } });
    await check(await owner.call(file(secondLabel)), 503, "LABEL_STORAGE_FAILURE");
    assert.equal(await db.tenantAuditEvent.count({ where: { tenantId: tenant, action: "SHIPPING_LABEL_STORAGE_READ_FAILED" } }), 1);
  });

  await t.test("only a verified booking-bound adapter supplies an official PDF", async () => {
    const created = await create(official([first, noProof]));
    const pending = await batch(created.id);
    assert.equal(pending.items[1].label.errorCode, "LABEL_PROVIDER_UNVERIFIED");
    assert.equal(pending.items[1].label.type, "OFFICIAL_COURIER");
    await check(await owner.call(file(pending.items[1].label.id)), 409);
    const label = pending.items[0].label.id;
    await run(label);
    const ready = await batch(created.id);
    assert.equal(ready.ready, 1);
    assert.equal(ready.failed, 1);
    assert.equal(ready.items[0].label.widthPt, labelSizes.THERMAL_4X6[0]);
    assert.equal(ready.items[0].label.expiresAt, expiresAt);
    const bytes = new Uint8Array(await (await owner.call(file(label))).arrayBuffer());
    assert.deepEqual(bytes, providerBytes);
    assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(ready), /onerror|fixture-label-ref|providerMetadata/i);
  });

  await t.test("bounded retries distinguish safe retrieval, unsafe destinations and uncertain provider outcomes", async () => {
    const created = await create(official([second, sideEffect]));
    const pending = await batch(created.id);
    const readOnlyId = pending.items[0].label.id;
    const sideId = pending.items[1].label.id;
    behavior = "TIMEOUT";
    assert.equal((await run(readOnlyId)).ok, false);
    const scheduled = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: labelJobKey(readOnlyId) } });
    assert.equal(scheduled.state, "QUEUED");
    assert.ok(scheduled.runAt.valueOf() > Date.now() + 25_000);
    await db.billingJob.update({ where: { id: scheduled.id }, data: { attempts: 7 } });
    await run(readOnlyId, true);
    assert.equal((await batch(created.id)).items[0].label.state, "FAILED");
    await check(await support.call(`/platform/labels/${readOnlyId}/retry`, {}), 403);
    await check(await admin.call(`/platform/labels/${readOnlyId}/retry`, {}), 204);
    behavior = "UNSAFE_URL";
    await run(readOnlyId);
    assert.equal((await batch(created.id)).items[0].label.errorCode, "UNSAFE_PROVIDER_URL");
    await run(sideId);
    assert.equal((await batch(created.id)).items[1].label.errorCode, "PROVIDER_UNCERTAIN");
    await check(await admin.call(`/platform/labels/${sideId}/retry`, {}), 422, "LABEL_RETRY_UNAVAILABLE");
    const replay = await create(official([sideEffect]));
    assert.equal((await batch(replay.id)).items[0].label.id, sideId);
    assert.equal(unsafeCalls, 1);
    let lookups = 0;
    unsafeAdapter.findLabel = async () => {
      lookups++;
      return { source: "BYTES", mediaType: "application/pdf", bytes: providerBytes };
    };
    await check(await admin.call(`/platform/labels/${sideId}/retry`, {}), 204);
    assert.equal((await run(sideId)).ok, true);
    assert.equal((await batch(replay.id)).items[0].label.state, "READY");
    assert.equal(lookups, 1);
    assert.equal(unsafeCalls, 1);
    assert.equal(await db.platformAuditEvent.count({ where: { actorId: admin.id, action: "SHIPPING_LABEL_ADMIN_RETRY_QUEUED" } }), 2);
    const summary = await check(await admin.call("/platform/labels"), 200);
    assert.ok(summary.providerFailures >= 3);
    assert.ok(summary.storageFailures >= 1);
    assert.doesNotMatch(JSON.stringify(summary) + logs.join(""), /Local Example Recipient|9876543210|courier-fixture-not-a-provider-key/);
  });

  await t.test("expiration blocks downloads before cleanup and releases safe merchant variants", async () => {
    await db.shippingLabel.update({ where: { id: firstLabel }, data: { expiresAt: new Date(0) } });
    await check(await owner.call(file(firstLabel)), 409, "LABEL_NOT_READY");
    const expired = await check(await owner.call(route + "?state=EXPIRED"), 200);
    assert.ok(expired.items.some((row: { id: string }) => row.id === firstLabel));
    await purgeExpiredLabels(db, Date.now() + 5000);
    assert.equal(await db.shippingLabelAsset.findUnique({ where: { labelId: firstLabel } }), null);
    const fresh = await create(merchant([first]));
    assert.notEqual((await batch(fresh.id)).items[0].label.id, firstLabel);
    const accessChanged = await create(merchant([first], "THERMAL_4X6"));
    const interrupted = (await batch(accessChanged.id)).items[0].label.id;
    const member = { tenantId_userId: { tenantId: tenant, userId: owner.id } };
    await db.tenantMembership.update({ where: member, data: { role: "VIEWER" } });
    try {
      assert.equal((await run(interrupted)).ok, false);
      assert.equal((await batch(accessChanged.id)).items[0].label.errorCode, "LABEL_ACCESS_CHANGED");
    } finally { await db.tenantMembership.update({ where: member, data: { role: "OWNER" } }); }
    const recovered = await create(merchant([first], "THERMAL_4X6"));
    assert.notEqual((await batch(recovered.id)).items[0].label.id, interrupted);
  });
});
