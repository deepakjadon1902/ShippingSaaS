import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { PlatformPermission } from "../tenancy/permissions.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { actor, id, pagination } from "../tenancy/http.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { lockTenant, type TenantScope } from "../tenancy/scope.js";
import {
  addMerchantReply, addPlatformMessage, assignCase, context, contextForCaseId, createCase, exportCases, getCase, getCaseById,
  getSummary, listCases, manageCase, reopenCase,
} from "./service.js";

const statuses = ["OPEN", "TRIAGED", "IN_PROGRESS", "WAITING_FOR_MERCHANT", "WAITING_FOR_INTERNAL_TEAM", "RESOLVED", "CLOSED"] as const;
const priorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const severities = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
const status = z.enum(statuses);
const priority = z.enum(priorities);
const severity = z.enum(severities);
const listQuery = pagination.extend({ status: status.optional(), priority: priority.optional(), q: z.string().trim().max(120).optional(), tenantId: id.optional(), assignedToId: id.optional() });
const createInput = z.strictObject({
  subject: z.string().trim().min(3).max(180), description: z.string().trim().min(10).max(10000),
  category: z.string().trim().min(2).max(48), subcategory: z.string().trim().max(80).nullable().optional(),
  priority: priority.default("NORMAL"), severity: severity.default("NORMAL"),
  relatedOrderId: id.optional(), relatedShipmentId: id.optional(), relatedAwb: z.string().trim().min(1).max(96).optional(),
  relatedPaymentId: id.optional(), relatedInvoiceId: id.optional(), relatedSettlementId: id.optional(),
});
const replyInput = z.strictObject({ body: z.string().trim().min(1).max(10000), expectedRevision: z.number().int().nonnegative() });
const reopenInput = z.strictObject({ reason: z.string().trim().min(3).max(300), expectedRevision: z.number().int().nonnegative() });
const manageInput = z.strictObject({ status: status.optional(), priority: priority.optional(), severity: severity.optional(),
  resolutionSummary: z.string().trim().min(3).max(10000).optional(), closureReason: z.string().trim().min(3).max(300).optional(), expectedRevision: z.number().int().nonnegative() })
  .refine((input) => input.status !== undefined || input.priority !== undefined || input.severity !== undefined || input.resolutionSummary !== undefined || input.closureReason !== undefined, "Enter a case change.");
const assignmentInput = z.strictObject({ assignedToId: id.nullable(), expectedRevision: z.number().int().nonnegative() });
const noteInput = z.strictObject({ body: z.string().trim().min(1).max(10000) });
const idempotency = z.string().trim().min(8).max(180).optional();

function tenantId(req: { params: { tenantId?: string; caseId?: string } }) { return validate(id, req.params.tenantId); }
function caseId(req: { params: { caseId?: string } }) { return validate(id, req.params.caseId); }
export function mountTenantSupport(router: Router, scope: TenantScope) {
  router.get("/support", async (req, res) => {
    const tenant = tenantId(req);
    const query = validate(listQuery.omit({ tenantId: true, assignedToId: true }), req.query);
    res.json({ data: await scope.read(actor(res), tenant, "support.read", (db) => listCases(db, { ...query, tenantId: tenant }, false)) });
  });
  router.post("/support", async (req, res) => {
    const tenant = tenantId(req);
    const input = validate(createInput, req.body);
    const key = validate(idempotency, req.get("Idempotency-Key") ?? undefined);
    res.status(201).json({ data: await scope.write(actor(res), tenant, "support.create", (db) => createCase(db, actor(res), tenant, { ...input, idempotencyKey: key })) });
  });
  router.get("/support/:caseId", async (req, res) => {
    const tenant = tenantId(req);
    const idValue = caseId(req);
    res.json({ data: await scope.read(actor(res), tenant, "support.read", (db) => getCase(db, tenant, idValue, false)) });
  });
  router.get("/support/:caseId/context", async (req, res) => {
    const tenant = tenantId(req);
    const idValue = caseId(req);
    res.json({ data: await scope.read(actor(res), tenant, "support.read", async (db) => context(db, await getSummary(db, tenant, idValue))) });
  });
  router.post("/support/:caseId/replies", async (req, res) => {
    const tenant = tenantId(req);
    const input = validate(replyInput, req.body);
    res.status(201).json({ data: await scope.write(actor(res), tenant, "support.reply", (db) => addMerchantReply(db, actor(res), tenant, caseId(req), input.body, input.expectedRevision)) });
  });
  router.post("/support/:caseId/reopen", async (req, res) => {
    const tenant = tenantId(req);
    const input = validate(reopenInput, req.body);
    res.json({ data: await scope.write(actor(res), tenant, "support.reopen", async (db) => reopenCase(db, actor(res), await getSummary(db, tenant, caseId(req)), input.reason, input.expectedRevision)) });
  });
}

function platformCaseId(req: { params: { caseId?: string } }) { return validate(id, req.params.caseId); }

export function mountPlatformSupport(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler) {
  const read = requirePermission("platform.support.read");
  const reply = requirePermission("platform.support.reply");
  const assign = requirePermission("platform.support.assign");
  const manage = requirePermission("platform.support.manage");
  const internal = requirePermission("platform.support.internal_note");
  const exportPermission = requirePermission("platform.support.export");

  router.get("/support", read, async (req, res) => {
    res.json({ data: await listCases(scope.db, validate(listQuery, req.query), true) });
  });
  router.get("/support/export.csv", exportPermission, async (req, res) => {
    const query = validate(listQuery, req.query);
    res.attachment("support-cases.csv").type("text/csv").send(await exportCases(scope.db, query));
  });
  router.get("/support/:caseId", read, async (req, res) => {
    res.json({ data: await getCaseById(scope.db, platformCaseId(req), true) });
  });
  router.get("/support/:caseId/context", read, async (req, res) => {
    res.json({ data: await contextForCaseId(scope.db, platformCaseId(req)) });
  });
  router.post("/support/:caseId/replies", reply, async (req, res) => {
    const input = validate(replyInput, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const idValue = platformCaseId(req);
      const raw = await db.supportCase.findUnique({ where: { id: idValue }, select: { tenantId: true } });
      if (!raw) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
      await lockTenant(db, raw.tenantId);
      const admin = await authorizePlatformWrite(db, scope, current, "platform.support.reply");
      return addPlatformMessage(db, admin, await getSummary(db, raw.tenantId, idValue), input.body, "MERCHANT");
    });
    res.status(201).json({ data: result });
  });
  router.post("/support/:caseId/internal-notes", internal, async (req, res) => {
    const input = validate(noteInput, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const idValue = platformCaseId(req);
      const raw = await db.supportCase.findUnique({ where: { id: idValue }, select: { tenantId: true } });
      if (!raw) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
      await lockTenant(db, raw.tenantId);
      const admin = await authorizePlatformWrite(db, scope, current, "platform.support.internal_note");
      return addPlatformMessage(db, admin, await getSummary(db, raw.tenantId, idValue), input.body, "INTERNAL");
    });
    res.status(201).json({ data: result });
  });
  router.patch("/support/:caseId/assignment", assign, async (req, res) => {
    const input = validate(assignmentInput, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const idValue = platformCaseId(req);
      const raw = await db.supportCase.findUnique({ where: { id: idValue }, select: { tenantId: true } });
      if (!raw) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
      await lockTenant(db, raw.tenantId);
      const admin = await authorizePlatformWrite(db, scope, current, "platform.support.assign");
      return assignCase(db, admin, await getSummary(db, raw.tenantId, idValue), input.assignedToId);
    });
    res.json({ data: result });
  });
  router.patch("/support/:caseId", manage, async (req, res) => {
    const input = validate(manageInput, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const idValue = platformCaseId(req);
      const raw = await db.supportCase.findUnique({ where: { id: idValue }, select: { tenantId: true } });
      if (!raw) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
      await lockTenant(db, raw.tenantId);
      const admin = await authorizePlatformWrite(db, scope, current, "platform.support.manage");
      const row = await getSummary(db, raw.tenantId, idValue);
      if (row.revision !== input.expectedRevision) throw new ApiError(409, "SUPPORT_CASE_CONFLICT", "This support case changed elsewhere. Refresh it before trying again.");
      return manageCase(db, admin, row, input);
    });
    res.json({ data: result });
  });
  router.post("/support/:caseId/reopen", manage, async (req, res) => {
    const input = validate(reopenInput, req.body);
    const current = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const idValue = platformCaseId(req);
      const raw = await db.supportCase.findUnique({ where: { id: idValue }, select: { tenantId: true } });
      if (!raw) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
      await lockTenant(db, raw.tenantId);
      const admin = await authorizePlatformWrite(db, scope, current, "platform.support.manage");
      return reopenCase(db, admin, await getSummary(db, raw.tenantId, idValue), input.reason, input.expectedRevision);
    });
    res.json({ data: result });
  });
}
