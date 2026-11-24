import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { Readable } from "node:stream";
import { test } from "node:test";
import ExcelJS from "exceljs";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { Prisma } from "../src/generated/prisma/client.js";
import { sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { claimJob, finishJob } from "../src/modules/billing/jobs.js";
import { runOrderImportJob } from "../src/modules/orders/imports.js";
import { templateWorkbook } from "../src/modules/orders/workbook.js";
import { xlsxType } from "../src/modules/orders/workbook-safety.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { billingTestDatabase } from "./razorpay-fixture.js";
import { cleanupOrders, orderFixture } from "./order-fixture.js";

const origin = "http://127.0.0.1:5173";
const baseRow = (merchant: string): ExcelJS.CellValue[] => [merchant, null, "Workbook Example", null, "+919876543210", null, null,
  "42 Fixture Street", null, null, "Pune", "Maharashtra", "411001", "IN", null, "PREPAID", 20, 0, null, null,
  1.1, 20, 15, 10, 1, null, "Padded envelope", "EXAMPLE", 2, 50, null, null];

async function workbook(rows: ExcelJS.CellValue[][], extra: ExcelJS.CellValue[][] = [], rename = false) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.read(Readable.from([await templateWorkbook()]));
  const orders = book.getWorksheet("Orders");
  assert.ok(orders);
  if (rename) orders.getCell("A1").value = "Local account reference";
  orders.addRows(rows);
  book.getWorksheet("Additional Items")?.addRows(extra);
  return Buffer.from(await book.xlsx.writeBuffer());
}

test("Phase 7 tenant-scoped orders and workbook imports run through Express and MariaDB", async (t) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const db = createDatabase(billingTestDatabase(databaseUrl));
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: databaseUrl });
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const sessions = new Sessions(db, auth);
  const scope = new TenantScope(db, sessions);
  const session = resolveSession(sessions, false);
  const logger = pino({ level: "silent" });
  const server = createApp(config, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: auth, logger }),
    tenants: createTenantRouter(scope, session, undefined, { bytes: 32768, rows: 30 }), platform: createPlatformRouter(scope, session) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const ids: string[] = [];
  const users: string[] = [];
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      await cleanupOrders(db, ids);
      await db.businessSubscription.deleteMany({ where: { tenantId: { in: ids } } });
      await db.tenant.deleteMany({ where: { id: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally { await db.$disconnect(); }
  });

  async function check(response: Response, status: number, code?: string) {
    const body = response.headers.get("Content-Type")?.startsWith("application/json") ? await response.json() : null;
    assert.equal(response.status, status, JSON.stringify(body));
    if (code) assert.equal(body?.error?.code, code);
    return body?.data;
  }

  async function account(tenantId?: string, role: "OWNER" | "VIEWER" | "OPERATOR" = "OWNER", grant?: "SUPPORT_ADMIN" | "SUPER_ADMIN") {
    const user = await db.user.create({ data: { name: "Orders local fixture", email: `${randomUUID()}@example.test`, emailVerifiedAt: new Date(),
      ...(grant && { platformRole: { create: { role: grant } } }) } });
    users.push(user.id);
    if (tenantId) await db.tenantMembership.create({ data: { tenantId, userId: user.id, role } });
    const { token } = await db.$transaction((tx) => sessions.issue(tx, user.id));
    const identity = await sessions.resolve(token, false);
    assert.ok(identity);
    const cookie = `${sessionCookieSettings(false).name}=${token}`;
    const call = (path: string, method = "GET", body?: unknown, key = randomUUID(), mime = "application/json") => fetch(base + path, { method,
      headers: { Cookie: cookie, ...(method !== "GET" && { Origin: origin, "Content-Type": mime, "X-CSRF-Token": identity.csrfToken, "Idempotency-Key": key }) },
      body: body instanceof Uint8Array ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body),
    });
    if (tenantId) await check(await call("/tenants/select", "POST", { tenantId }), 200);
    return { call, user, identity };
  }

  async function business(status: "ACTIVE" | "PENDING") {
    const row = await db.tenant.create({ data: { name: `Orders integration ${randomUUID()}`, status } });
    ids.push(row.id);
    return row.id;
  }
  const alpha = await business("ACTIVE");
  const beta = await business("ACTIVE");
  const pending = await business("PENDING");
  const owner = await account(alpha);
  const outsider = await account(beta);
  const viewer = await account(alpha, "VIEWER");
  const operator = await account(alpha, "OPERATOR");
  const blocked = await account(pending);
  const support = await account(undefined, "OWNER", "SUPPORT_ADMIN");
  const admin = await account(undefined, "OWNER", "SUPER_ADMIN");
  const path = `/tenants/${alpha}/orders`;
  const imports = `/tenants/${alpha}/order-imports`;
  const key = randomUUID();
  const original = orderFixture("PO-001");
  let id: string;
  let previewId: string;

  function upload(bytes: Buffer, filename = "orders.xlsx", mapping?: Record<string, number>) {
    return owner.call(`${imports}/preview?${new URLSearchParams({ filename, ...(mapping && { mapping: JSON.stringify(mapping) }) })}`,
      "POST", bytes, randomUUID(), xlsxType);
  }

  await t.test("creates and replays drafts with multiple items, scoped uniqueness, and server-calculated amounts", async () => {
    id = (await check(await owner.call(path, "POST", original, key), 201)).id;
    const detail = await check(await owner.call(`${path}/${id}`), 200);
    assert.equal(detail.subtotal, "210.55");
    assert.equal(detail.total, "229.37");
    assert.equal(detail.items.length, 2);
    assert.equal(detail.items[0].total, "200.5");
    assert.equal((await check(await owner.call(path, "POST", original, key), 201)).id, id);
    await check(await owner.call(path, "POST", { ...original, customerName: "Different" }, key), 409, "IDEMPOTENCY_CONFLICT");
    await check(await owner.call(path, "POST", { ...original, merchantNumber: " po-001 " }), 409, "MERCHANT_ORDER_EXISTS");
    const second = await check(await outsider.call(`/tenants/${beta}/orders`, "POST", original), 201);
    assert.notEqual(second.id, id);
  });

  await t.test("rejects invalid values, submitted totals and COD amounts", async () => {
    for (const values of [{ quantity: 0 }, { quantity: 2.5 }, { unitPrice: "-2" }, { unitPrice: "1.239" }]) {
      const bad = await owner.call(path, "POST", { ...original, merchantNumber: "INVALID", items: [{ ...original.items[0], ...values }] });
      assert.equal(bad.status, 422);
      const body = await bad.json();
      assert.ok(Object.keys(body.error.fieldErrors).some((field) => field.startsWith("items.0.")));
    }
    for (const values of [{ total: "229.37" }, { customerPhone: "12" }, { postalCode: "012345" }, { widthCm: "501" },
      { codAmount: "50" }, { paymentMode: "COD", codAmount: "300" }, { paymentMode: "COD" }]) {
      await check(await owner.call(path, "POST", { ...original, merchantNumber: "INVALID", ...values }), 422, "VALIDATION_FAILED");
    }
    await check(await owner.call(path, "POST", { ...orderFixture("COD-1"), paymentMode: "COD", codAmount: "50" }), 201);
  });

  await t.test("draft edits are optimistic, order transitions are explicit and cancellation preserves history", async () => {
    const target = `${path}/${id}`;
    const edit = await Promise.all(["A", "B"].map((text) => owner.call(target, "PUT", { revision: 1, order: { ...original, customerName: `Updated ${text}` } })));
    assert.deepEqual(edit.map((response) => response.status).sort(), [204, 409]);
    const change = (revision: number, to: string, reason?: string) => owner.call(`${target}/state`, "PATCH", { revision, change: { to, reason } });
    await check(await change(2, "READY_TO_SHIP"), 409, "ORDER_TRANSITION_INVALID");
    await check(await change(2, "CONFIRMED"), 204);
    await check(await owner.call(target, "PUT", { revision: 3, order: original }), 409, "ORDER_NOT_DRAFT");
    await check(await change(3, "READY_TO_SHIP"), 204);
    await check(await change(4, "CANCELLED"), 422);
    await check(await change(4, "CANCELLED", "Customer requested cancellation"), 204);
    const record = await check(await owner.call(target), 200);
    assert.equal(record.state, "CANCELLED");
    assert.equal(record.cancellationReason, "Customer requested cancellation");
    const history = await check(await owner.call(`${target}/history`), 200);
    assert.equal(history.items.length, 5);
    const duplicate = await check(await owner.call(`${target}/duplicate`, "POST", { merchantNumber: "COPY-1" }), 201);
    const draft = await check(await owner.call(`${path}/${duplicate.id}`), 200);
    assert.equal(draft.state, "DRAFT");
    assert.equal(draft.cancellationReason, null);
    assert.equal(draft.items.length, 2);
    await check(await change(5, "CONFIRMED"), 409, "ORDER_TRANSITION_INVALID");
  });

  await t.test("scope, filtering, bulk atomicity and spreadsheet text preserve tenant and role boundaries", async () => {
    const a = await check(await owner.call(path, "POST", { ...orderFixture("TEXT-1"), customerName: "=Plain workbook text" }), 201);
    const b = await check(await owner.call(path, "POST", orderFixture("FILTER-2")), 201);
    const page = await check(await owner.call(`${path}?limit=2`), 200);
    const next = await check(await owner.call(`${path}?limit=2&cursor=${page.nextCursor}`), 200);
    assert.equal(next.items.length, 2);
    assert.ok(next.items.every((row: { id: string }) => !page.items.some((first: { id: string }) => first.id === row.id)));
    assert.equal((await check(await owner.call(`${path}?state=CANCELLED&q=001`), 200)).items[0].id, id);
    assert.equal((await check(await owner.call(`${path}?paymentMode=COD&q=9876543210`), 200)).items.length, 1);
    assert.equal((await check(await owner.call(`${path}?from=2000-01-01&to=2000-01-02`), 200)).items.length, 0);
    await check(await outsider.call(`${path}/${id}`), 404);
    await check(await outsider.call(`${path}/${id}/state`, "PATCH", { revision: 5, change: { to: "CANCELLED", reason: "Fixture" } }), 404);
    await check(await outsider.call(`/tenants/${beta}/orders/${id}`), 404);
    await check(await viewer.call(`${path}/export`), 403);
    await check(await viewer.call(imports), 403);
    await check(await viewer.call(`${imports}/template`), 403);
    const command = { orders: [{ id: a.id, revision: 1 }, { id: b.id, revision: 2 }], change: { to: "CONFIRMED" } };
    await check(await owner.call(`${path}/bulk`, "PATCH", command), 409, "STALE_ORDER");
    assert.equal((await check(await owner.call(`${path}/${a.id}`), 200)).state, "DRAFT");
    await check(await viewer.call(`${path}/bulk`, "PATCH", command), 403);
    await check(await operator.call(`${path}/bulk`, "PATCH", { ...command, change: { to: "CANCELLED", reason: "Fixture" } }), 403);
    const file = await owner.call(`${path}/export?q=TEXT-1`);
    assert.equal(file.status, 200);
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.read(Readable.from([Buffer.from(await file.arrayBuffer())]));
    assert.equal(exported.getWorksheet("Orders")?.getCell("B2").value, "=Plain workbook text");
    assert.equal(exported.getWorksheet("Orders")?.getCell("B2").type, ExcelJS.ValueType.String);
  });

  await t.test("template, mapping, multi-item workbook, duplicates and failed rows remain tenant-scoped and idempotent", async () => {
    const file = await owner.call(`${imports}/template`);
    assert.equal(file.status, 200);
    const template = new ExcelJS.Workbook();
    await template.xlsx.read(Readable.from([Buffer.from(await file.arrayBuffer())]));
    assert.deepEqual(template.worksheets.map((sheet) => sheet.name), ["Orders", "Additional Items", "Guide"]);
    const formula = baseRow("FORMULA-1");
    formula[29] = { formula: "1+1", result: 2 };
    const invalid = baseRow("WRONG-1");
    invalid[12] = "123";
    const bytes = await workbook([baseRow("XLS-1"), invalid, formula, baseRow("PO-001"), baseRow("repeat-1"), baseRow(" REPEAT-1 ")],
      [["XLS-1", "Additional material", "EXTRA", 3, 12.30]], true);
    await check(await upload(bytes), 422, "WORKBOOK_HEADERS_MISSING");
    const uploadResult = await check(await upload(bytes, "local-mapped.xlsx", { merchantNumber: 1 }), 201);
    previewId = uploadResult.id;
    assert.equal(uploadResult.rowCount, 7);
    assert.equal(uploadResult.validRows, 1);
    assert.equal(uploadResult.invalidRows, 2);
    assert.equal(uploadResult.duplicateRows, 3);
    assert.equal((await check(await upload(bytes, "local-mapped.xlsx", { merchantNumber: 1 }), 200)).id, previewId);
    const before = await check(await owner.call(`${path}?q=XLS-1`), 200);
    assert.equal(before.items.length, 0);
    const preview = await check(await owner.call(`${imports}/${previewId}/rows`), 200);
    assert.ok(preview.items.some((row: { errors: { field: string }[] | null }) => row.errors?.some((field) => field.field === "postalCode")));
    await check(await outsider.call(`${imports}/${previewId}/failed`), 404);
    await check(await outsider.call(`/tenants/${beta}/order-imports/${previewId}`), 404);
    await check(await viewer.call(`${imports}/${previewId}/confirm`, "POST", {}), 403);
    for (const result of await Promise.all([owner.call(`${imports}/${previewId}/confirm`, "POST", {}), owner.call(`${imports}/${previewId}/confirm`, "POST", {})])) {
      assert.ok([200, 202].includes(result.status));
    }
    const completed = await check(await owner.call(`${imports}/${previewId}`), 200);
    assert.equal(completed.state, "COMPLETED");
    assert.equal(completed.importedRows, 1);
    const imported = await db.order.findUniqueOrThrow({ where: { tenantId_merchantKey: { tenantId: alpha, merchantKey: "XLS-1" } }, include: { items: true } });
    assert.equal(imported.items.length, 2);
    assert.equal(imported.source, "EXCEL");
    assert.equal(await db.orderImportRow.count({ where: { importId: previewId, payload: { not: Prisma.DbNull } } }), 0);
    const failed = await owner.call(`${imports}/${previewId}/failed`);
    assert.equal(failed.status, 200);
    const issues = new ExcelJS.Workbook();
    await issues.xlsx.read(Readable.from([Buffer.from(await failed.arrayBuffer())]));
    assert.equal(issues.getWorksheet(1)?.rowCount, 6);
    assert.match(String(issues.getWorksheet(1)?.getCell("E2").value), /postalCode/);
  });

  await t.test("archive bounds, leased batches, late duplicates and operational eligibility are enforced", async () => {
    await check(await upload(Buffer.from("not a workbook")), 422, "INVALID_WORKBOOK");
    await check(await upload(Buffer.alloc(32769)), 413, "PAYLOAD_TOO_LARGE");
    await check(await upload(await workbook(Array.from({ length: 31 }, (_, index) => baseRow(`LARGE-${index}`)))), 413, "WORKBOOK_LIMIT_EXCEEDED");
    await check(await upload(await workbook([baseRow("WRONG-TYPE")]), "orders.xls"), 415, "WORKBOOK_TYPE_UNSUPPORTED");
    await check(await blocked.call(`/tenants/${pending}/orders`, "POST", orderFixture("BLOCKED")), 403);
    await check(await support.call("/platform/order-imports/jobs"), 403);
    await check(await admin.call("/platform/order-imports/jobs"), 200);
    const ready = await check(await upload(await workbook(Array.from({ length: 22 }, (_, index) => baseRow(`BATCH-${index + 1}`)))), 201);
    await check(await owner.call(path, "POST", orderFixture("BATCH-22")), 201);
    const queued = await check(await owner.call(`${imports}/${ready.id}/confirm`, "POST", {}), 202);
    assert.equal(queued.importedRows, 20);
    const scheduled = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `order-import:${ready.id}` } });
    const first = await claimJob(db, new Date(), scheduled.id);
    assert.ok(first);
    await db.billingJob.update({ where: { id: first.id }, data: { leaseUntil: new Date(0) } });
    const second = await claimJob(db, new Date(), scheduled.id);
    assert.ok(second);
    assert.equal(await finishJob(db, first, alpha, async () => { assert.fail("Expired lease executed"); }), false);
    assert.equal((await runOrderImportJob(db, second)).ok, true);
    const done = await check(await owner.call(`${imports}/${ready.id}`), 200);
    assert.equal(done.importedRows, 21);
    assert.equal(done.duplicateRows, 1);
    assert.equal(done.state, "COMPLETED");
    await db.businessSubscription.create({ data: { tenantId: alpha, state: "SUSPENDED", hold: "ADMIN" } });
    await check(await owner.call(path), 403);
    await check(await owner.call(`${imports}/${ready.id}/confirm`, "POST", {}), 403);
    await check(await owner.call(`${path}/export`), 403);
    assert.equal(await db.tenantAuditEvent.count({ where: { tenantId: alpha, action: "ORDER_IMPORT_COMPLETED" } }), 2);
  });

  await t.test("expiry and entitlement changes purge unprocessed preview payloads without creating orders", async () => {
    const rest = `/tenants/${beta}/order-imports`;
    const preview = async (number: string) => check(await outsider.call(`${rest}/preview?filename=retention.xlsx`,
      "POST", await workbook([baseRow(number)]), randomUUID(), xlsxType), 201);
    const expired = await preview("EXPIRES-1");
    await db.orderImport.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
    await check(await outsider.call(`${rest}/${expired.id}/confirm`, "POST", {}), 409, "IMPORT_PREVIEW_EXPIRED");
    const due = await db.billingJob.update({ where: { dedupeKey: `import-expiry:${expired.id}` }, data: { runAt: new Date(0) } });
    const claim = await claimJob(db, new Date(), due.id);
    assert.ok(claim);
    assert.equal((await runOrderImportJob(db, claim)).ok, true);
    const detail = await check(await outsider.call(`${rest}/${expired.id}`), 200);
    assert.equal(detail.state, "EXPIRED");
    assert.equal(detail.validRows, 0);
    assert.equal(await db.orderImportRow.count({ where: { importId: expired.id, payload: { not: Prisma.DbNull } } }), 0);
    assert.equal(await db.order.count({ where: { tenantId: beta, merchantKey: "EXPIRES-1" } }), 0);

    const waiting = await preview("BLOCK-BATCH-1");
    await db.orderImport.update({ where: { id: waiting.id }, data: { state: "QUEUED", confirmedBy: outsider.user.id } });
    const job = await db.billingJob.create({ data: { kind: "ORDER_IMPORT", subjectId: waiting.id, dedupeKey: `order-import:${waiting.id}`, runAt: new Date(0) } });
    await db.tenantMembership.update({ where: { tenantId_userId: { tenantId: beta, userId: outsider.user.id } }, data: { role: "VIEWER" } });
    const worker = await claimJob(db, new Date(), job.id);
    assert.ok(worker);
    assert.equal((await runOrderImportJob(db, worker)).ok, true);
    const denied = await db.orderImport.findUniqueOrThrow({ where: { id: waiting.id } });
    assert.equal(denied.state, "FAILED");
    assert.equal(denied.errorCode, "IMPORT_ACCESS_REVOKED");
    assert.equal(await db.order.count({ where: { tenantId: beta, merchantKey: "BLOCK-BATCH-1" } }), 0);
  });
});
