import type { RequestHandler, Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { auditPlatform } from "../onboarding/history.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing, type PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { lockTenant, pageOf, type TenantScope } from "../tenancy/scope.js";
import { billingSummary, invoiceHistory, paymentHistory, subscriptionHistory } from "./records.js";
import { planSelect, setAdministrativeHold } from "./subscriptions.js";

const manage = "platform.subscriptions.manage";
const billingPrice = z.number().int().min(0).max(1_000_000_000).nullable();
const planConfig = z.strictObject({ billingEnabled: z.boolean(), monthlyAmount: billingPrice, annualAmount: billingPrice,
  threeMonthAmount: billingPrice, sixMonthAmount: billingPrice,
  billingFeatures: z.array(z.string().trim().min(1).max(100)).max(20), graceDays: z.number().int().min(0).max(30),
  taxBasisPoints: z.number().int().min(0).max(10_000).nullable(), billingRevision: z.number().int().nonnegative(),
}).refine((row) => !row.billingEnabled || row.monthlyAmount !== null || row.annualAmount !== null || row.threeMonthAmount !== null || row.sixMonthAmount !== null, "Enable a priced billing interval.");
const names = z.string().trim().min(1).max(120).optional();
const subscriptions = pagination.extend({ q: names, state: z.enum(["PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "EXPIRED", "CANCELLED", "SUSPENDED"]).optional() });
const payments = pagination.extend({ q: names, state: z.enum(["PENDING", "FAILED", "CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"]).optional() });
const jobs = pagination.extend({ state: z.enum(["QUEUED", "RUNNING", "DONE", "DEAD"]).optional(), kind: z.enum(["CHECKOUT", "WEBHOOK", "LIFECYCLE"]).optional() });
const jobSelect = { id: true, kind: true, subjectId: true, state: true, attempts: true, lastError: true, runAt: true } as const;

export function mountPlatformBilling(router: Router, scope: TenantScope, permission: (permission: PlatformPermission) => RequestHandler) {
  const allowed = permission(manage);
  router.get("/billing/plans/:planId", allowed, async (req, res) => {
    validate(empty, req.query);
    const planId = validate(id, req.params.planId);
    const plan = await scope.db.onboardingPlan.findUnique({ where: { id: planId }, select: planSelect });
    if (!plan) throw missing();
    res.json({ data: plan });
  });
  router.put("/billing/plans/:planId", allowed, async (req, res) => {
    validate(empty, req.query);
    const planId = validate(id, req.params.planId);
    const { billingRevision, ...input } = validate(planConfig, req.body);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, actor(res), manage);
      await db.$queryRaw`SELECT id FROM onboarding_plans WHERE id = ${planId} FOR UPDATE`;
      const previous = await db.onboardingPlan.findUnique({ where: { id: planId }, select: planSelect });
      if (!previous) throw missing();
      if (previous.billingRevision !== billingRevision) throw new ApiError(409, "STALE_BILLING_PLAN", "Reload the plan before saving changes.");
      const updated = await db.onboardingPlan.update({ where: { id: planId }, data: { ...input,
        billingRevision: { increment: 1 } }, select: planSelect });
      const snapshot = (row: typeof updated) => ({ revision: row.billingRevision, enabled: row.billingEnabled,
        monthly: row.monthlyAmount, annual: row.annualAmount, threeMonth: row.threeMonthAmount, sixMonth: row.sixMonthAmount,
        graceDays: row.graceDays, taxBasisPoints: row.taxBasisPoints });
      await auditPlatform(db, admin, "BILLING_PLAN_UPDATED", { planId, from: snapshot(previous), to: snapshot(updated) });
      return updated;
    }, { isolationLevel: "ReadCommitted" });
    res.json({ data: result });
  });
  router.get("/billing/subscriptions", allowed, async (req, res) => {
    const { limit, cursor, state, q } = validate(subscriptions, req.query);
    const rows = await scope.db.businessSubscription.findMany({ where: { state,
      ...(cursor ? { tenantId: { gt: cursor } } : {}), ...(q ? { tenant: { name: { contains: q } } } : {}) },
      select: { tenant: { select: { id: true, name: true, status: true } }, state: true, periodEnd: true, hold: true },
      orderBy: { tenantId: "asc" }, take: limit + 1 });
    res.json({ data: pageOf(rows, limit, (row) => row.tenant.id) });
  });
  router.get("/billing/subscriptions/:tenantId", allowed, async (req, res) => {
    validate(empty, req.query);
    const tenantId = validate(id, req.params.tenantId);
    const result = await scope.db.$transaction(async (db) => {
      if (!await db.businessSubscription.findUnique({ where: { tenantId }, select: { tenantId: true } })) throw missing();
      return billingSummary(db, tenantId);
    }, { isolationLevel: "RepeatableRead" });
    res.json({ data: result });
  });
  router.get("/billing/subscriptions/:tenantId/history", allowed, async (req, res) => {
    res.json({ data: await subscriptionHistory(scope.db, validate(id, req.params.tenantId), validate(pagination, req.query)) });
  });
  router.get("/billing/subscriptions/:tenantId/invoices", allowed, async (req, res) => {
    res.json({ data: await invoiceHistory(scope.db, validate(id, req.params.tenantId), validate(pagination, req.query)) });
  });
  router.patch("/billing/subscriptions/:tenantId/hold", allowed, async (req, res) => {
    validate(empty, req.query);
    const tenantId = validate(id, req.params.tenantId);
    const input = validate(z.strictObject({ suspended: z.boolean(), reason: z.enum(["ACCOUNT_REVIEW", "ACCOUNT_RESOLVED"]) }), req.body);
    if (input.suspended !== (input.reason === "ACCOUNT_REVIEW")) throw new ApiError(422, "VALIDATION_FAILED", "Select the reason for this action.");
    await scope.db.$transaction(async (db) => {
      await lockTenant(db, tenantId);
      const admin = await authorizePlatformWrite(db, scope, actor(res), manage);
      await setAdministrativeHold(db, admin, tenantId, input.suspended, input.reason);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
  router.get("/billing/payments", allowed, async (req, res) => {
    const { q, state, ...page } = validate(payments, req.query);
    res.json({ data: await paymentHistory(scope.db, page, { name: q, state }) });
  });
  router.get("/billing/jobs", allowed, async (req, res) => {
    const { limit, cursor, state, kind } = validate(jobs, req.query);
    const rows = await scope.db.billingJob.findMany({ where: { state, kind: kind ?? { in: ["CHECKOUT", "WEBHOOK", "LIFECYCLE"] }, ...(cursor ? { id: { gt: cursor } } : {}) },
      take: limit + 1, orderBy: { id: "asc" }, select: jobSelect });
    res.json({ data: pageOf(rows, limit, (row) => row.id) });
  });
  router.get("/billing/webhooks", allowed, async (req, res) => {
    const { limit, cursor } = validate(pagination, req.query);
    const rows = await scope.db.billingWebhook.findMany({ where: cursor ? { id: { gt: cursor } } : undefined, take: limit + 1,
      orderBy: { id: "asc" }, select: { id: true, kind: true, receivedAt: true, processedAt: true, outcome: true } });
    const page = pageOf(rows, limit, (row) => row.id);
    const reconciliation = await scope.db.billingJob.findMany({ where: { kind: "WEBHOOK", subjectId: { in: page.items.map((row) => row.id) } },
      select: { subjectId: true, state: true, lastError: true }, take: limit });
    const byEvent = new Map(reconciliation.map((job) => [job.subjectId, job]));
    res.json({ data: { ...page, items: page.items.map((row) => ({ ...row,
      jobState: byEvent.get(row.id)?.state ?? null, lastError: byEvent.get(row.id)?.lastError ?? null })) } });
  });
  router.post("/billing/jobs/:jobId/retry", allowed, async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    const jobId = validate(id, req.params.jobId);
    await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, actor(res), manage);
      const job = await db.billingJob.findUnique({ where: { id: jobId }, select: jobSelect });
      if (!job || !["CHECKOUT", "WEBHOOK", "LIFECYCLE"].includes(job.kind)) throw missing();
      const allowedStates = job.kind === "CHECKOUT" ? ["DEAD", "QUEUED", "DONE"] as const : ["DEAD"] as const;
      const { count } = await db.billingJob.updateMany({ where: { id: jobId, state: { in: [...allowedStates] } },
        data: { state: "QUEUED", runAt: new Date(), attempts: 0, claimToken: null, leaseUntil: null, lastError: null } });
      if (!count) throw new ApiError(409, "BILLING_JOB_NOT_RETRYABLE", "This job is already processing or cannot be retried.");
      await auditPlatform(db, admin, "BILLING_RECONCILIATION_QUEUED", { jobId, kind: job.kind, previous: job.state });
    });
    res.status(202).json({ data: null });
  });
}
