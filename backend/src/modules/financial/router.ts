import { Router, raw, type Request } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { auditPlatform } from "../onboarding/history.js";
import { type TenantScope } from "../tenancy/scope.js";
import type { PlatformPermission } from "../tenancy/permissions.js";
import { pageOf } from "../tenancy/scope.js";
import { parseStatement, prepareImport, importHistory, importRows, importView, confirmImport } from "./imports.js";
import { financialSummary, exceptionList, range, remittanceList, settlementDetails, settlementList, statementCsv } from "./queries.js";
import { postAdjustment, recordRemittance, resolveException, reverseRemittance, verifyRemittance } from "./reconciliation.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const period = z.object({ from: date, to: date });
const list = pagination.extend({ providerId: id.optional(), status: z.string().max(32).optional(), from: date, to: date });
const remittanceListQuery = pagination.extend({ providerId: id.optional(), state: z.enum(["PENDING", "MATCHED", "UNMATCHED", "DISPUTED", "REVERSED"]).optional() });
const exceptionListQuery = pagination.extend({ state: z.enum(["OPEN", "RESOLVED", "REJECTED"]).optional() });
const money = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const adjustment = z.strictObject({ settlementId: id.optional(), amount: money, direction: z.enum(["DEBIT", "CREDIT"]), reason: z.string().trim().min(3).max(300) });
const manualRemittance = z.strictObject({ providerId: id, awb: z.string().trim().min(1).max(96), externalReference: z.string().trim().max(128).nullable().optional(),
  grossAmount: money, deductionAmount: money.default("0"), currency: z.string().regex(/^[A-Z]{3}$/).default("INR"), reportedAt: z.coerce.date(), evidenceRef: z.string().trim().min(1).max(180), note: z.string().trim().max(300).optional() });
const verify = z.strictObject({ verified: z.boolean(), reason: z.string().trim().min(3).max(300) });
const resolve = z.strictObject({ state: z.enum(["RESOLVED", "REJECTED"]), resolution: z.string().trim().min(3).max(300) });
const importQuery = z.strictObject({ providerId: id, filename: z.string().min(5).max(120) });
const platformImportQuery = z.strictObject({ tenantId: id, providerId: id, filename: z.string().min(5).max(120) });

const tenantId = (req: unknown) => validate(id, (req as { params: { tenantId?: string } }).params.tenantId);
const requestKey = (value: string | undefined, fallback: string) => {
  const key = value ?? fallback;
  if (key.length < 8 || key.length > 180) throw new ApiError(422, "IDEMPOTENCY_KEY_INVALID", "Provide a valid idempotency key.");
  return key;
};

async function receiveUpload(req: Pick<Request, "body">) {
  if (!Buffer.isBuffer(req.body)) throw new ApiError(422, "SETTLEMENT_FILE_EMPTY", "Choose a settlement statement to upload.");
  return req.body;
}

export function mountTenantFinancial(router: Router, scope: TenantScope) {
  const upload = raw({ type: () => true, limit: "10mb", inflate: false });
  router.get("/financial/summary", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(period.extend({ providerId: id.optional() }), req.query);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => financialSummary(db, { tenantId: tenant, providerId: query.providerId, range: range(query.from, query.to) })) });
  });
  router.get("/financial/settlements", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(list, req.query);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => settlementList(db, { ...query, tenantId: tenant, range: range(query.from, query.to) })) });
  });
  router.get("/financial/settlements/:settlementId", async (req, res) => {
    const tenant = tenantId(req);
    const settlementId = validate(id, req.params.settlementId);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => settlementDetails(db, tenant, settlementId)) });
  });
  router.get("/financial/remittances", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(remittanceListQuery, req.query);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => remittanceList(db, { ...query, tenantId: tenant })) });
  });
  router.get("/financial/exceptions", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(exceptionListQuery, req.query);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => exceptionList(db, { ...query, tenantId: tenant })) });
  });
  router.get("/financial/statement.csv", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(period.extend({ providerId: id.optional() }), req.query);
    const csv = await scope.read(actor(res), tenant, "financial.export", (db) => statementCsv(db, tenant, { providerId: query.providerId, range: range(query.from, query.to) }));
    res.attachment("cod-settlement-statement.csv").type("text/csv").send(csv);
  });
  router.get("/financial/imports", async (req, res) => {
    const tenant = tenantId(req);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => importHistory(db, tenant, validate(pagination, req.query))) });
  });
  router.get("/financial/imports/:importId", async (req, res) => {
    const tenant = tenantId(req);
    const importId = validate(id, req.params.importId);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", async (db) => {
      const row = await db.settlementImport.findFirst({ where: { tenantId: tenant, id: importId } });
      if (!row) throw new ApiError(404, "FINANCIAL_IMPORT_NOT_FOUND", "The settlement import was not found.");
      return importView(db, row);
    }) });
  });
  router.get("/financial/imports/:importId/rows", async (req, res) => {
    const tenant = tenantId(req);
    const importId = validate(id, req.params.importId);
    const query = validate(z.strictObject({ cursor: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }), req.query);
    res.json({ data: await scope.read(actor(res), tenant, "financial.read", (db) => importRows(db, tenant, importId, { cursor: query.cursor === undefined ? undefined : String(query.cursor), limit: query.limit })) });
  });
  router.post("/financial/imports/preview", upload, async (req, res) => {
    const tenant = tenantId(req);
    const current = actor(res);
    const query = validate(importQuery, req.query);
    const bytes = await receiveUpload(req);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const parsed = await parseStatement(bytes, query.filename, req.get("Content-Type") ?? "", query.providerId);
    const row = await scope.write(current, tenant, "financial.import", async (db) => {
      const assignment = await db.tenantCourierAssignment.findFirst({ where: { tenantId: tenant, providerId: query.providerId, active: true }, select: { providerId: true } });
      if (!assignment) throw new ApiError(422, "FINANCIAL_PROVIDER_UNASSIGNED", "Assign this courier to the business before importing its statement.");
      return prepareImport(db, current, tenant, query.providerId, { filename: query.filename, contentType: req.get("Content-Type") ?? "application/octet-stream",
        digest, fileSize: bytes.length }, parsed);
    });
    res.status(201).json({ data: await scope.read(current, tenant, "financial.read", (db) => importView(db, row)) });
  });
  router.post("/financial/imports/:importId/confirm", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const importId = validate(id, req.params.importId);
    const job = await scope.write(current, tenant, "financial.import", (db) => confirmImport(db, current, tenant, importId));
    res.status(202).json({ data: { jobId: job?.id ?? null } });
  });
  router.post("/financial/remittances", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const input = validate(manualRemittance, req.body);
    const remittance = await scope.write(current, tenant, "financial.manage", (db) => recordRemittance(db, { ...input, tenantId: tenant, actorId: current.userId,
      requestId: current.requestId, source: "MANUAL", idempotencyKey: requestKey(req.get("Idempotency-Key") ?? undefined, `manual:${current.requestId}`) }));
    res.status(201).json({ data: { id: remittance.id, state: remittance.state } });
  });
  router.post("/financial/remittances/:remittanceId/verify", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const input = validate(verify, req.body);
    const settlement = await scope.write(current, tenant, "financial.manage", (db) => verifyRemittance(db, tenant, validate(id, req.params.remittanceId), current, input.verified, input.reason));
    res.json({ data: { id: settlement.id, status: settlement.status } });
  });
  router.post("/financial/remittances/:remittanceId/reverse", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const input = validate(z.strictObject({ reason: z.string().trim().min(3).max(300) }), req.body);
    const settlementId = await scope.write(current, tenant, "financial.manage", (db) => reverseRemittance(db, tenant, validate(id, req.params.remittanceId), current, input.reason));
    res.status(202).json({ data: { settlementId } });
  });
  router.post("/financial/adjustments", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const input = validate(adjustment, req.body);
    const entry = await scope.write(current, tenant, "financial.manage", (db) => postAdjustment(db, { ...input, tenantId: tenant, actor: current,
      idempotencyKey: requestKey(req.get("Idempotency-Key") ?? undefined, `adjustment:${current.requestId}`) }));
    res.status(201).json({ data: { id: entry.id, amount: entry.amount.toString(), direction: entry.direction } });
  });
  router.post("/financial/exceptions/:exceptionId/resolve", async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const input = validate(resolve, req.body);
    const exception = await scope.write(current, tenant, "financial.manage", (db) => resolveException(db, tenant, validate(id, req.params.exceptionId), current, input.state, input.resolution));
    res.json({ data: { id: exception.id, state: exception.state } });
  });
}

export function mountPlatformFinancial(router: Router, scope: TenantScope, permission: (permission: PlatformPermission) => import("express").RequestHandler) {
  const read = permission("platform.financial.read");
  const manage = permission("platform.financial.manage");
  const upload = raw({ type: () => true, limit: "10mb", inflate: false });
  router.get("/financial/summary", read, async (req, res) => {
    const query = validate(period.extend({ tenantId: id.optional(), providerId: id.optional() }), req.query);
    res.json({ data: await financialSummary(scope.db, { tenantId: query.tenantId, providerId: query.providerId, range: range(query.from, query.to) }) });
  });
  router.get("/financial/settlements", read, async (req, res) => {
    const query = validate(list.extend({ tenantId: id.optional() }), req.query);
    res.json({ data: await settlementList(scope.db, { ...query, range: range(query.from, query.to) }) });
  });
  router.get("/financial/remittances", read, async (req, res) => {
    const query = validate(remittanceListQuery.extend({ tenantId: id.optional() }), req.query);
    res.json({ data: await remittanceList(scope.db, { ...query }) });
  });
  router.get("/financial/exceptions", read, async (req, res) => {
    const query = validate(exceptionListQuery.extend({ tenantId: id.optional() }), req.query);
    res.json({ data: await exceptionList(scope.db, { ...query }) });
  });
  router.get("/financial/imports", read, async (req, res) => {
    const query = validate(pagination.extend({ tenantId: id.optional() }), req.query);
    const rows = await scope.db.settlementImport.findMany({ where: { tenantId: query.tenantId, ...(query.cursor ? { id: { gt: query.cursor } } : {}) }, orderBy: { id: "asc" }, take: query.limit + 1 });
    const page = pageOf(rows, query.limit, (row) => row.id);
    res.json({ data: { ...page, items: await Promise.all(page.items.map((row) => importView(scope.db, row))) } });
  });
  router.post("/financial/imports/preview", read, upload, async (req, res) => {
    const query = validate(platformImportQuery, req.query);
    const current = actor(res);
    const bytes = await receiveUpload(req);
    const parsed = await parseStatement(bytes, query.filename, req.get("Content-Type") ?? "", query.providerId);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const row = await prepareImport(db, { ...current, id: current.id }, query.tenantId, query.providerId, { filename: query.filename, contentType: req.get("Content-Type") ?? "application/octet-stream",
        digest: createHash("sha256").update(bytes).digest("hex"), fileSize: bytes.length }, parsed);
      await auditPlatform(db, admin, "FINANCIAL_STATEMENT_PREVIEWED", { importId: row.id, tenantId: query.tenantId, providerId: query.providerId });
      return row;
    });
    res.status(201).json({ data: await importView(scope.db, result) });
  });
  router.post("/financial/remittances", manage, async (req, res) => {
    validate(empty, req.query);
    const input = validate(manualRemittance.extend({ tenantId: id }), req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const remittance = await recordRemittance(db, { ...input, actorId: current.userId, requestId: current.requestId, source: "MANUAL",
        idempotencyKey: requestKey(req.get("Idempotency-Key") ?? undefined, `platform-manual:${current.requestId}`) });
      await auditPlatform(db, admin, "FINANCIAL_REMITTANCE_RECORDED", { remittanceId: remittance.id, tenantId: input.tenantId });
      return remittance;
    });
    res.status(201).json({ data: { id: result.id, state: result.state } });
  });
  router.post("/financial/remittances/:remittanceId/verify", manage, async (req, res) => {
    validate(empty, req.query);
    const input = validate(verify, req.body);
    const current = actor(res);
    const remittanceId = validate(id, req.params.remittanceId);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const row = await db.courierRemittance.findUnique({ where: { id: remittanceId }, select: { tenantId: true } });
      if (!row) throw new ApiError(404, "FINANCIAL_REMITTANCE_NOT_FOUND", "The remittance was not found.");
      const settlement = await verifyRemittance(db, row.tenantId, remittanceId, current as never, input.verified, input.reason);
      await auditPlatform(db, admin, "FINANCIAL_REMITTANCE_VERIFIED", { remittanceId, tenantId: row.tenantId, verified: input.verified });
      return settlement;
    });
    res.json({ data: { id: result.id, status: result.status } });
  });
  router.post("/financial/remittances/:remittanceId/reverse", manage, async (req, res) => {
    validate(empty, req.query);
    const input = validate(z.strictObject({ tenantId: id, reason: z.string().trim().min(3).max(300) }), req.body);
    const current = actor(res);
    const remittanceId = validate(id, req.params.remittanceId);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const settlementId = await reverseRemittance(db, input.tenantId, remittanceId, current, input.reason);
      await auditPlatform(db, admin, "FINANCIAL_REMITTANCE_REVERSED", { remittanceId, tenantId: input.tenantId, reason: input.reason });
      return settlementId;
    });
    res.status(202).json({ data: { settlementId: result } });
  });
  router.post("/financial/adjustments", manage, async (req, res) => {
    validate(empty, req.query);
    const input = validate(adjustment.extend({ tenantId: id }), req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const entry = await postAdjustment(db, { ...input, actor: current as never, idempotencyKey: requestKey(req.get("Idempotency-Key") ?? undefined, `platform-adjustment:${current.requestId}`) });
      await auditPlatform(db, admin, "FINANCIAL_ADJUSTMENT_POSTED", { entryId: entry.id, tenantId: input.tenantId, reason: input.reason });
      return entry;
    });
    res.status(201).json({ data: { id: result.id, amount: result.amount.toString(), direction: result.direction } });
  });
  router.post("/financial/exceptions/:exceptionId/resolve", manage, async (req, res) => {
    validate(empty, req.query);
    const input = validate(resolve, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.financial.manage");
      const row = await db.financialException.findUnique({ where: { id: validate(id, req.params.exceptionId) }, select: { tenantId: true } });
      if (!row) throw new ApiError(404, "FINANCIAL_EXCEPTION_NOT_FOUND", "The financial exception was not found.");
      const exception = await resolveException(db, row.tenantId, validate(id, req.params.exceptionId), current as never, input.state, input.resolution);
      await auditPlatform(db, admin, "FINANCIAL_EXCEPTION_RESOLVED", { exceptionId: exception.id, tenantId: row.tenantId, state: input.state });
      return exception;
    });
    res.json({ data: { id: result.id, state: result.state } });
  });
}
