import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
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
import { cancelSettlement, ensureCodSettlement, postAdjustment, recordRemittance, reverseRemittance, verifyRemittance } from "../src/modules/financial/reconciliation.js";
import { financialSummary, settlementDetails, statementCsv } from "../src/modules/financial/queries.js";
import { parseStatement } from "../src/modules/financial/imports.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";

test("Phase 16 financial reconciliation preserves evidence, arithmetic and tenant scope", async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, "Use TEST_DATABASE_URL for the financial integration database.");
  const settings = parseEnv({ APP_ENV: "test", DATABASE_URL: url }).database;
  assert.ok(settings);
  const db = createDatabase(settings);
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const supportId = randomUUID();
  const providerId = randomUUID();
  const orderId = randomUUID();
  const shipmentId = randomUUID();
  const actor = { id: randomUUID(), userId, requestId: randomUUID() };
  t.after(async () => {
    await db.billingJob.deleteMany({ where: { kind: { in: ["FINANCIAL_RECONCILIATION", "FINANCIAL_IMPORT", "FINANCIAL_STALE"] } } });
    await db.financialException.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.financialLedgerEntry.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] }, kind: "REVERSAL" } });
    await db.financialLedgerEntry.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.courierRemittance.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.settlementImportRow.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.settlementImport.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.codSettlement.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.shipment.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.orderItem.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.order.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.tenantCourierAssignment.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.tenantMembership.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await db.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await db.user.deleteMany({ where: { id: supportId } });
    await db.courierProvider.deleteMany({ where: { id: providerId } });
    await db.$disconnect();
  });
  await db.tenant.createMany({ data: [{ id: tenantId, name: "Financial fixture A", status: "ACTIVE" }, { id: otherTenantId, name: "Financial fixture B", status: "ACTIVE" }] });
  await db.user.createMany({ data: [{ id: userId, name: "Financial owner", email: `${userId}@example.test`, emailVerifiedAt: new Date() },
    { id: otherUserId, name: "Other owner", email: `${otherUserId}@example.test`, emailVerifiedAt: new Date() },
    { id: supportId, name: "Financial support", email: `${supportId}@example.test`, emailVerifiedAt: new Date() }] });
  await db.platformRoleGrant.create({ data: { userId: supportId, role: "SUPPORT_ADMIN" } });
  await db.tenantMembership.createMany({ data: [{ tenantId, userId, role: "OWNER" }, { tenantId: otherTenantId, userId: otherUserId, role: "OWNER" }] });
  await db.courierProvider.create({ data: { id: providerId, code: `phase16-${providerId.slice(0, 8)}`, name: "Evidence courier" } });
  await db.tenantCourierAssignment.create({ data: { tenantId, providerId } });
  await db.order.create({ data: { id: orderId, tenantId, merchantNumber: "FIN-100", merchantKey: "fin-100", source: "MANUAL", state: "READY_TO_SHIP",
    customerName: "COD customer", customerPhone: "+919876543210", address1: "Evidence street", city: "Pune", region: "Maharashtra", postalCode: "411001", country: "IN",
    paymentMode: "COD", currency: "INR", subtotal: "100.00", shipping: "0.00", discount: "0.00", tax: "0.00", total: "100.00", codAmount: "100.00", packageCount: 1 } });
  await db.shipment.create({ data: { id: shipmentId, tenantId, providerId, orderId, activeOrderId: orderId, environment: "SANDBOX", state: "BOOKED", awb: "FIN-AWB-100", awbKey: "FIN-AWB-100", providerRef: "provider-fin-100", serviceCode: "standard",
    weightKg: "1.000", lengthCm: "10.00", widthCm: "10.00", heightCm: "10.00", declaredValue: "100.00", currency: "INR", snapshot: { paymentMode: "COD" } } });
  const settlement = await ensureCodSettlement(db, { tenantId, providerId, shipmentId, orderId, currency: "INR", codAmount: "100.00", actorId: userId, requestId: actor.requestId });
  assert.ok(settlement);

  await t.test("expected amount is persisted without treating delivery as receipt", async () => {
    const row = await db.codSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
    assert.equal(Number(row.expectedAmount), 100);
    assert.equal(Number(row.receivedAmount), 0);
    assert.equal(row.status, "PENDING");
  });

  const first = await recordRemittance(db, { tenantId, providerId, actorId: userId, requestId: actor.requestId, awb: "FIN-AWB-100", idempotencyKey: "statement-fin-1",
    grossAmount: "40.00", deductionAmount: "2.00", currency: "INR", reportedAt: new Date("2026-11-25T00:00:00Z"), evidenceRef: "statement-1", source: "STATEMENT_UPLOAD" });
  await t.test("partial remittance remains pending until explicitly verified", async () => {
    const row = await db.codSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
    assert.equal(Number(row.reportedAmount), 40);
    assert.equal(Number(row.receivedAmount), 0);
    assert.equal(row.status, "PENDING");
    assert.equal(first.verification, "UNVERIFIED");
  });
  await verifyRemittance(db, tenantId, first.id, actor, true, "Statement checked against the bank evidence.");
  await t.test("verified partial remittance uses net amount and Decimal-safe discrepancy", async () => {
    const row = await db.codSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
    assert.equal(Number(row.receivedAmount), 38);
    assert.equal(Number(row.deductionAmount), 2);
    assert.equal(Number(row.discrepancyAmount), 62);
    assert.equal(row.status, "PARTIAL");
  });
  const second = await recordRemittance(db, { tenantId, providerId, actorId: userId, requestId: actor.requestId, awb: "FIN-AWB-100", idempotencyKey: "statement-fin-2",
    grossAmount: "62.00", deductionAmount: "0.00", currency: "INR", reportedAt: new Date("2026-11-26T00:00:00Z"), evidenceRef: "statement-2", source: "MANUAL" });
  await verifyRemittance(db, tenantId, second.id, actor, true, "Second statement checked.");
  await t.test("multiple remittances settle exactly once", async () => {
    const row = await db.codSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
    assert.equal(Number(row.reportedAmount), 102);
    assert.equal(Number(row.receivedAmount), 100);
    assert.equal(row.status, "DISPUTED");
    assert.equal(await db.financialLedgerEntry.count({ where: { settlementId: settlement.id, kind: "COD_RECEIVED" } }), 2);
  });
  const duplicate = await recordRemittance(db, { tenantId, providerId, actorId: userId, requestId: actor.requestId, awb: "FIN-AWB-100", idempotencyKey: "statement-fin-2",
    grossAmount: "62.00", currency: "INR", reportedAt: new Date("2026-11-26T00:00:00Z"), evidenceRef: "statement-2", source: "STATEMENT_UPLOAD" });
  await t.test("replaying the same idempotency key does not post twice", async () => {
    assert.equal(duplicate.id, second.id);
    assert.equal(await db.courierRemittance.count({ where: { tenantId, idempotencyKey: "statement-fin-2" } }), 1);
  });
  await recordRemittance(db, { tenantId, providerId, actorId: userId, requestId: actor.requestId, awb: "UNKNOWN-AWB", idempotencyKey: "unknown-fin-1",
    grossAmount: "10.00", currency: "INR", reportedAt: new Date(), evidenceRef: "unknown-statement", source: "STATEMENT_UPLOAD" });
  await t.test("unknown AWBs remain unmatched and create an exception", async () => {
    assert.equal(await db.courierRemittance.count({ where: { tenantId, state: "UNMATCHED" } }), 1);
    assert.equal(await db.financialException.count({ where: { tenantId, kind: "UNKNOWN_AWB", state: "OPEN" } }), 1);
  });
  const adjustment = await postAdjustment(db, { tenantId, settlementId: settlement.id, actor, amount: "1.25", direction: "DEBIT", reason: "Approved correction", idempotencyKey: "adjustment-fin-1" });
  const replayedAdjustment = await postAdjustment(db, { tenantId, settlementId: settlement.id, actor, amount: "1.25", direction: "DEBIT", reason: "Approved correction", idempotencyKey: "adjustment-fin-1" });
  await t.test("manual adjustments are auditable and idempotent", async () => {
    assert.equal(replayedAdjustment.id, adjustment.id);
    assert.equal(adjustment.amount.toString(), "1.25");
    assert.equal(await db.financialLedgerEntry.count({ where: { tenantId, kind: "ADJUSTMENT" } }), 1);
    await assert.rejects(settlementDetails(db, otherTenantId, settlement.id), /not found/i);
  });
  await assert.rejects(db.$transaction(async (tx) => {
    await postAdjustment(tx, { tenantId, settlementId: settlement.id, actor, amount: "2.00", direction: "CREDIT", reason: "Rollback probe", idempotencyKey: "adjustment-fin-rollback" });
    throw new Error("financial rollback probe");
  }), /financial rollback probe/);
  await t.test("financial postings roll back atomically with their audit record", async () => {
    assert.equal(await db.financialLedgerEntry.count({ where: { tenantId, idempotencyKey: "adjustment-fin-rollback" } }), 0);
    assert.equal(await db.tenantAuditEvent.count({ where: { tenantId, action: "FINANCIAL_ADJUSTMENT_POSTED", detail: { path: "$.reason", equals: "Rollback probe" } } }), 0);
  });
  await t.test("statement parser validates duplicates and keeps row evidence", async () => {
    const rows = await parseStatement(Buffer.from("AWB,Amount,Deduction,Reference,Date\nFIN-AWB-100,40.00,2.00,REF-1,2026-11-25\nFIN-AWB-100,40.00,2.00,REF-1,2026-11-25\n"), "settlement.csv", "text/csv", providerId);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.errors.length, 0);
    assert.match(rows[1]?.errors.join(" ") ?? "", /more than once/);
  });
  await t.test("summary and export are database-backed", async () => {
    const summary = await financialSummary(db, { tenantId });
    assert.equal(summary.expected, "100.00");
    assert.equal(summary.received, "100.00");
    assert.equal(summary.openExceptions, 2);
    const csv = await statementCsv(db, tenantId, {});
    assert.match(csv, /COD expected/);
    assert.match(csv, /FIN-AWB-100/);
  });
  const concurrentInput = { tenantId, providerId, actorId: userId, requestId: actor.requestId, awb: "FIN-AWB-100", idempotencyKey: "statement-fin-concurrent",
    grossAmount: "1.00", currency: "INR", reportedAt: new Date("2026-11-27T00:00:00Z"), evidenceRef: "concurrent-statement", source: "STATEMENT_UPLOAD" as const };
  const [concurrentOne, concurrentTwo] = await Promise.all([recordRemittance(db, concurrentInput), recordRemittance(db, concurrentInput)]);
  await t.test("concurrent remittance retries converge on one idempotent posting", async () => {
    assert.equal(concurrentOne.id, concurrentTwo.id);
    assert.equal(await db.courierRemittance.count({ where: { tenantId, idempotencyKey: "statement-fin-concurrent" } }), 1);
  });

  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: "http://127.0.0.1:5173", DATABASE_URL: url });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const sessions = new Sessions(db, auth);
  const scope = new TenantScope(db, sessions);
  const sessionMiddleware = resolveSession(sessions, false);
  const server = createApp(config, { logger: pino({ level: "silent" }), checkReadiness: checkSchemaBaseline(db),
    auth: createAuthRouter({ database: db, config: auth, logger: pino({ level: "silent" }) }),
    tenants: createTenantRouter(scope, sessionMiddleware), platform: createPlatformRouter(scope, sessionMiddleware) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  t.after(async () => new Promise<void>((resolve) => server.close(() => resolve())));
  async function account(user: string, active?: string) {
    const { token } = await db.$transaction((tx) => sessions.issue(tx, user));
    const identity = await sessions.resolve(token, false);
    assert.ok(identity);
    const call = (path: string, method = "GET", body?: unknown) => fetch(base + path, { method,
      headers: { Cookie: `${sessionCookieSettings(false).name}=${token}`, ...(method !== "GET" ? { Origin: "http://127.0.0.1:5173", "Content-Type": "application/json", "X-CSRF-Token": identity.csrfToken } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (active) { const selected = await call("/tenants/select", "POST", { tenantId: active }); assert.equal(selected.status, 200); }
    return call;
  }
  await t.test("API financial reads are tenant-scoped and exports are protected", async () => {
    const owner = await account(userId, tenantId);
    const summaryResponse = await owner(`/tenants/${tenantId}/financial/summary`);
    assert.equal(summaryResponse.status, 200);
    const summaryBody = await summaryResponse.json() as { data: { received: string } };
    assert.equal(summaryBody.data.received, "100.00");
    const crossTenant = await owner(`/tenants/${otherTenantId}/financial/summary`);
    assert.equal(crossTenant.status, 404);
    const exportResponse = await owner(`/tenants/${tenantId}/financial/statement.csv`);
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers.get("content-type") ?? "", /text\/csv/);
  });
  await t.test("support platform role can read but cannot post financial adjustments", async () => {
    const support = await account(supportId);
    const summaryResponse = await support("/platform/financial/summary");
    assert.equal(summaryResponse.status, 200);
    const denied = await support("/platform/financial/adjustments", "POST", { tenantId, settlementId: settlement.id, amount: "1.00", direction: "DEBIT", reason: "not allowed" });
    assert.equal(denied.status, 403);
  });
  await reverseRemittance(db, tenantId, second.id, actor, "Corrected duplicate statement evidence.");
  await t.test("reversal posts an immutable compensating ledger entry", async () => {
    assert.equal((await db.courierRemittance.findUniqueOrThrow({ where: { id: second.id } })).state, "REVERSED");
    assert.equal(await db.financialLedgerEntry.count({ where: { remittanceId: second.id, kind: "REVERSAL" } }), 1);
  });
  const cancelledOrderId = randomUUID();
  const cancelledShipmentId = randomUUID();
  await db.order.create({ data: { id: cancelledOrderId, tenantId, merchantNumber: "FIN-CANCELLED", merchantKey: "fin-cancelled", source: "MANUAL", state: "READY_TO_SHIP",
    customerName: "Cancelled COD", customerPhone: "+919876543210", address1: "Cancelled street", city: "Pune", region: "Maharashtra", postalCode: "411001", country: "IN",
    paymentMode: "COD", currency: "INR", subtotal: "25.00", shipping: "0.00", discount: "0.00", tax: "0.00", total: "25.00", codAmount: "25.00", packageCount: 1 } });
  await db.shipment.create({ data: { id: cancelledShipmentId, tenantId, providerId, orderId: cancelledOrderId, activeOrderId: cancelledOrderId, environment: "SANDBOX", state: "BOOKED", awb: "FIN-AWB-CANCELLED", awbKey: "FIN-AWB-CANCELLED", providerRef: "provider-fin-cancelled", serviceCode: "standard",
    weightKg: "1.000", lengthCm: "10.00", widthCm: "10.00", heightCm: "10.00", declaredValue: "25.00", currency: "INR", snapshot: { paymentMode: "COD" } } });
  const cancelled = await ensureCodSettlement(db, { tenantId, providerId, shipmentId: cancelledShipmentId, orderId: cancelledOrderId, currency: "INR", codAmount: "25.00", actorId: userId, requestId: actor.requestId });
  assert.ok(cancelled);
  await cancelSettlement(db, tenantId, cancelledShipmentId, userId, actor.requestId);
  await t.test("cancelled shipments reverse their pending COD expectation", async () => {
    const row = await db.codSettlement.findUniqueOrThrow({ where: { id: cancelled.id } });
    assert.equal(row.status, "NOT_APPLICABLE");
    assert.equal(await db.financialLedgerEntry.count({ where: { settlementId: cancelled.id, kind: "REVERSAL" } }), 1);
  });
});
