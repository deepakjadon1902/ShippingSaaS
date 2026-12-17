import type { RequestHandler, Router } from "express";
import { z } from "zod";
import type { BillingJobKind, BillingJobState } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { auditPlatform } from "../onboarding/history.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing, type PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { pageOf, type TenantScope } from "../tenancy/scope.js";
import { enqueueDueSchedules } from "./schedules.js";

const kinds = z.enum(["CHECKOUT", "WEBHOOK", "LIFECYCLE", "ORDER_IMPORT", "COURIER_OPERATION", "COURIER_QUOTE", "COURIER_HEALTH",
  "TRACKING_POLL", "TRACKING_WEBHOOK", "LABEL_GENERATE", "FINANCIAL_RECONCILIATION", "FINANCIAL_IMPORT", "FINANCIAL_STALE",
  "NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE", "TRACKING_SWEEP"]);
const states = z.enum(["QUEUED", "CLAIMED", "RUNNING", "RETRY_WAIT", "FAILED", "DONE", "DEAD", "DEAD_LETTER", "CANCELLED"]);
const query = pagination.extend({ state: states.optional(), kind: kinds.optional(), queue: z.enum(["GENERAL", "TRACKING"]).optional(), q: z.string().trim().max(120).optional() });
const jobSelect = { id: true, kind: true, subjectId: true, state: true, queue: true, correlationId: true, scheduleId: true,
  runAt: true, leaseUntil: true, workerId: true, claimedAt: true, startedAt: true, completedAt: true, failedAt: true,
  attempts: true, maxAttempts: true, lastError: true, lastFailureClass: true, createdAt: true, updatedAt: true } as const;
const safeRetryKinds = new Set<BillingJobKind>(["ORDER_IMPORT", "COURIER_QUOTE", "COURIER_HEALTH", "TRACKING_POLL", "TRACKING_WEBHOOK",
  "LABEL_GENERATE", "FINANCIAL_RECONCILIATION", "FINANCIAL_IMPORT", "FINANCIAL_STALE", "NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE", "LIFECYCLE"]);
const ambiguousKinds = new Set<BillingJobKind>(["CHECKOUT", "WEBHOOK", "COURIER_OPERATION"]);

function retryable(kind: BillingJobKind, state: BillingJobState) {
  if (!safeRetryKinds.has(kind) || ambiguousKinds.has(kind)) return false;
  return state === "DEAD" || state === "DEAD_LETTER" || state === "FAILED";
}

export function mountAutomationAdmin(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler) {
  const read = requirePermission("operations.jobs.read");
  const write = requirePermission("operations.jobs.retry");
  const db = scope.db;

  router.get("/operations/summary", read, async (req, res) => {
    validate(empty, req.query);
    const now = new Date();
    const [groups, stalled, schedules] = await Promise.all([
      db.billingJob.groupBy({ by: ["kind", "state"], _count: true }),
      db.billingJob.count({ where: { state: { in: ["CLAIMED", "RUNNING"] }, leaseUntil: { lte: now } } }),
      db.automationSchedule.findMany({ orderBy: [{ enabled: "desc" }, { nextRunAt: "asc" }], take: 20,
        select: { id: true, key: true, kind: true, timezone: true, cron: true, enabled: true, nextRunAt: true, lastRunAt: true, lastOutcome: true, lastError: true } }),
    ]);
    const counts: Record<string, number> = {};
    for (const row of groups) counts[`${row.kind}:${row.state}`] = row._count;
    res.json({ data: { counts, stalled, schedules } });
  });

  router.get("/operations/jobs", read, async (req, res) => {
    const input = validate(query, req.query);
    const rows = await db.billingJob.findMany({ where: { state: input.state, kind: input.kind, queue: input.queue,
      ...(input.q ? { OR: [{ id: input.q }, { correlationId: input.q }] } : {}), ...(input.cursor ? { id: { lt: input.cursor } } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: input.limit + 1, select: jobSelect });
    res.json({ data: pageOf(rows, input.limit, (row) => row.id) });
  });

  router.get("/operations/jobs/:jobId", read, async (req, res) => {
    validate(empty, req.query);
    const jobId = validate(id, req.params.jobId);
    const row = await db.billingJob.findUnique({ where: { id: jobId }, select: { ...jobSelect,
      attemptHistory: { orderBy: [{ attempt: "desc" }, { startedAt: "desc" }], take: 20,
        select: { id: true, attempt: true, workerId: true, correlationId: true, startedAt: true, finishedAt: true, durationMs: true,
          outcome: true, retryable: true, errorCode: true, errorMessage: true } },
      schedule: { select: { id: true, key: true, timezone: true, cron: true, enabled: true, nextRunAt: true, lastRunAt: true, lastOutcome: true } },
    } });
    if (!row) throw missing();
    res.json({ data: row });
  });

  router.post("/operations/jobs/:jobId/retry", write, async (req, res) => {
    validate(empty, req.query); validate(empty, req.body ?? {});
    const jobId = validate(id, req.params.jobId);
    const operator = actor(res);
    await db.$transaction(async (tx) => {
      const admin = await authorizePlatformWrite(tx, scope, operator, "operations.jobs.retry");
      await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${jobId} FOR UPDATE`;
      const job = await tx.billingJob.findUnique({ where: { id: jobId }, select: { ...jobSelect } });
      if (!job) throw missing();
      if (ambiguousKinds.has(job.kind)) throw new ApiError(409, "JOB_RETRY_REQUIRES_RECONCILIATION", "This external operation requires provider reconciliation before retrying.");
      if (!retryable(job.kind, job.state)) throw new ApiError(409, "JOB_NOT_RETRYABLE", "This job is not eligible for manual retry.");
      await tx.billingJob.update({ where: { id: job.id }, data: { state: "QUEUED", runAt: new Date(), attempts: 0, claimToken: null,
        leaseUntil: null, workerId: null, failedAt: null, lastError: null, lastFailureClass: null } });
      await auditPlatform(tx, admin, "JOB_MANUAL_RETRY", { jobId, kind: job.kind, previous: job.state });
    });
    res.status(202).json({ data: null });
  });

  router.post("/operations/jobs/:jobId/requeue", requirePermission("operations.jobs.requeue"), async (req, res) => {
    validate(empty, req.query); validate(empty, req.body ?? {});
    const jobId = validate(id, req.params.jobId);
    const operator = actor(res);
    await db.$transaction(async (tx) => {
      const admin = await authorizePlatformWrite(tx, scope, operator, "operations.jobs.requeue");
      await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${jobId} FOR UPDATE`;
      const job = await tx.billingJob.findUnique({ where: { id: jobId }, select: { ...jobSelect } });
      if (!job) throw missing();
      if (job.state !== "DEAD_LETTER" && job.state !== "DEAD") throw new ApiError(409, "JOB_NOT_DEAD_LETTER", "Only a dead-letter job can be requeued.");
      if (ambiguousKinds.has(job.kind)) throw new ApiError(409, "JOB_REQUEUE_REQUIRES_RECONCILIATION", "This external operation must be reconciled instead of requeued.");
      await tx.billingJob.update({ where: { id: job.id }, data: { state: "QUEUED", runAt: new Date(), attempts: 0, claimToken: null,
        leaseUntil: null, workerId: null, failedAt: null, lastError: null, lastFailureClass: null } });
      await auditPlatform(tx, admin, "JOB_DEAD_LETTER_REQUEUED", { jobId, kind: job.kind, previous: job.state });
    });
    res.status(202).json({ data: null });
  });

  router.post("/operations/jobs/:jobId/cancel", requirePermission("operations.jobs.cancel"), async (req, res) => {
    validate(empty, req.query); validate(empty, req.body ?? {});
    const jobId = validate(id, req.params.jobId);
    const operator = actor(res);
    await db.$transaction(async (tx) => {
      const admin = await authorizePlatformWrite(tx, scope, operator, "operations.jobs.cancel");
      await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${jobId} FOR UPDATE`;
      const job = await tx.billingJob.findUnique({ where: { id: jobId }, select: { ...jobSelect } });
      if (!job) throw missing();
      if (!["QUEUED", "RETRY_WAIT", "FAILED"].includes(job.state)) throw new ApiError(409, "JOB_NOT_CANCELLABLE", "A claimed or completed job cannot be cancelled.");
      await tx.billingJob.update({ where: { id: job.id }, data: { state: "CANCELLED", failedAt: new Date(), lastError: "CANCELLED_BY_OPERATOR" } });
      await auditPlatform(tx, admin, "JOB_CANCELLED", { jobId, kind: job.kind, previous: job.state });
    });
    res.status(204).end();
  });

  router.get("/operations/schedules", read, async (req, res) => {
    const input = validate(pagination, req.query);
    await enqueueDueSchedules(db, new Date(), 4);
    const rows = await db.automationSchedule.findMany({ where: input.cursor ? { id: { gt: input.cursor } } : undefined,
      orderBy: { id: "asc" }, take: input.limit + 1, select: { id: true, key: true, kind: true, timezone: true, cron: true, enabled: true,
        nextRunAt: true, lastRunAt: true, lastOutcome: true, lastError: true, catchUpLimit: true } });
    res.json({ data: pageOf(rows, input.limit, (row) => row.id) });
  });

  router.patch("/operations/schedules/:scheduleId", requirePermission("operations.schedules.manage"), async (req, res) => {
    validate(empty, req.query);
    const scheduleId = validate(id, req.params.scheduleId);
    const { enabled } = validate(z.strictObject({ enabled: z.boolean() }), req.body);
    const operator = actor(res);
    const result = await db.$transaction(async (tx) => {
      const admin = await authorizePlatformWrite(tx, scope, operator, "operations.schedules.manage");
      await tx.$queryRaw`SELECT id FROM automation_schedules WHERE id = ${scheduleId} FOR UPDATE`;
      const schedule = await tx.automationSchedule.findUnique({ where: { id: scheduleId } });
      if (!schedule) throw missing();
      const updated = await tx.automationSchedule.update({ where: { id: schedule.id }, data: { enabled } });
      await auditPlatform(tx, admin, enabled ? "SCHEDULE_ENABLED" : "SCHEDULE_DISABLED", { scheduleId, key: schedule.key, previous: schedule.enabled });
      return updated;
    });
    res.json({ data: { id: result.id, key: result.key, enabled: result.enabled, nextRunAt: result.nextRunAt, lastOutcome: result.lastOutcome } });
  });
}
