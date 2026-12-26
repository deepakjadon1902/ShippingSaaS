import { randomUUID } from "node:crypto";
import type { BillingCheckout, BillingJob, BillingJobKind, Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { BillingJobState } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { lockTenant } from "../tenancy/scope.js";
import { applyPayment, attachOrder, customerForCheckout, getOrCreateOrder, validateOrder } from "./payments.js";
import { providerUnavailable, type Gateway } from "./cashfree.js";
import { day, recordState } from "./subscriptions.js";

export const maxJobAttempts = 8;
const clearLease = { claimToken: null, leaseUntil: null };
const eligible = (now: Date): Prisma.BillingJobWhereInput => ({ OR: [
  { state: { in: ["QUEUED", "RETRY_WAIT"] as BillingJobState[] }, runAt: { lte: now } },
  { state: { in: ["CLAIMED", "RUNNING"] as BillingJobState[] }, leaseUntil: { lte: now } },
] });

export type JobFailureClass = "TRANSIENT" | "PERMANENT" | "AMBIGUOUS" | "RATE_LIMITED" | "VALIDATION";

/**
 * Jobs are persisted data, so workers must reject unknown envelope versions or
 * primitive payloads before dispatching a handler. Existing jobs use subjectId
 * as their durable input and therefore keep a null payload.
 */
export function validateJobPayload(job: Pick<BillingJob, "payloadVersion" | "payload">) {
  if (job.payloadVersion !== 1) {
    throw new ApiError(422, "JOB_PAYLOAD_UNSUPPORTED", "The background job payload version is not supported.");
  }
  if (job.payload !== null && (typeof job.payload !== "object" || Array.isArray(job.payload))) {
    throw new ApiError(422, "JOB_PAYLOAD_INVALID", "The background job payload is invalid.");
  }
}

export const jobPolicy = (kind: BillingJobKind) => ({
  maxAttempts: kind === "COURIER_OPERATION" ? 1 : maxJobAttempts,
  backoffSeconds: kind === "TRACKING_POLL" || kind === "TRACKING_WEBHOOK" ? 60 : 30,
  ambiguousExternalEffect: kind === "COURIER_OPERATION",
});

export function classifyJobFailure(error: unknown, kind: BillingJobKind): { code: string; class: JobFailureClass; retryable: boolean } {
  const code = error instanceof ApiError ? error.code : "JOB_EXECUTION_FAILED";
  const status = error instanceof ApiError ? error.status : 500;
  const validation = status === 400 || status === 409 || status === 422;
  const rateLimited = status === 429 || code.includes("RATE_LIMIT");
  // A courier mutation can have reached the provider even when the worker
  // receives an unclassified exception. Never turn that uncertainty into an
  // automatic duplicate mutation; the reconciliation handler owns recovery.
  const ambiguous = kind === "COURIER_OPERATION";
  if (ambiguous) return { code, class: "AMBIGUOUS", retryable: false };
  if (validation) return { code, class: "VALIDATION", retryable: false };
  if (rateLimited) return { code, class: "RATE_LIMITED", retryable: true };
  return { code, class: "TRANSIENT", retryable: true };
}

const workerName = (workerId?: string) => workerId?.trim() || `worker-${randomUUID()}`;

export async function claimJob(db: PrismaClient, now: Date, id?: string, kind?: Prisma.BillingJobWhereInput["kind"], workerId?: string) {
  // Existing targeted callers that omit `kind` are business/courier workers.
  // Keep the communication outbox queues isolated unless they are explicitly
  // requested by the worker dispatcher.
  const kindFilter: Prisma.BillingJobWhereInput = kind ? { kind } : {
    kind: { notIn: ["NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE"] },
  };
  const pending = await db.billingJob.findMany({ where: { ...eligible(now), id, ...kindFilter }, orderBy: [{ runAt: "asc" }, { id: "asc" }], take: 10 });
  for (const job of pending) {
    const where = { id: job.id, attempts: job.attempts, ...eligible(now) };
    const policy = jobPolicy(job.kind);
    if (job.attempts >= (job.maxAttempts || policy.maxAttempts)) {
      await db.billingJob.updateMany({ where, data: { ...clearLease, state: "DEAD", failedAt: now, lastError: "LEASE_EXPIRED", lastFailureClass: "TRANSIENT" } });
      continue;
    }
    const claimToken = randomUUID();
    const leaseUntil = new Date(now.valueOf() + 60_000);
    const owner = workerName(workerId);
    const { count } = await db.billingJob.updateMany({ where,
      data: { state: "RUNNING", claimToken, leaseUntil, workerId: owner, claimedAt: now, startedAt: now,
        attempts: { increment: 1 }, queue: job.kind === "TRACKING_POLL" || job.kind === "TRACKING_WEBHOOK" ? "TRACKING" : "GENERAL" } });
    if (count) {
      // Manual retries in older platform routes reset the live attempt counter
      // to zero. Keep the durable history monotonic while preserving that
      // compatibility counter for the existing workers.
      const previous = await db.billingJobAttempt.findFirst({ where: { jobId: job.id }, orderBy: { attempt: "desc" }, select: { attempt: true } });
      const attempt = Math.max(job.attempts + 1, (previous?.attempt ?? 0) + 1);
      await db.billingJobAttempt.create({ data: { jobId: job.id, attempt, workerId: owner, claimToken,
        correlationId: job.correlationId, startedAt: now } });
      return { ...job, state: "RUNNING" as const, claimToken, leaseUntil, attempts: attempt, workerId: owner, startedAt: now };
    }
  }
  return undefined;
}

type FailedJob = { retryAt: Date; code: string; dead: boolean };
export async function finishJob(db: PrismaClient, job: BillingJob, tenantId: string | undefined,
  work: (tx: Prisma.TransactionClient) => Promise<Date | FailedJob | void>) {
  return db.$transaction(async (tx) => {
    if (tenantId) await lockTenant(tx, tenantId);
    await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${job.id} FOR UPDATE`;
    const owned = await tx.billingJob.findFirst({ where: { id: job.id, state: "RUNNING", claimToken: job.claimToken,
      leaseUntil: { gt: new Date() } }, select: { id: true } });
    if (!owned || !job.claimToken) return false;
    const next = await work(tx);
    const finishedAt = new Date();
    const data = next && !(next instanceof Date)
      ? { state: next.dead ? "DEAD" as const : "QUEUED" as const, runAt: next.retryAt, lastError: next.code,
          failedAt: next.dead ? finishedAt : null, lastFailureClass: next.dead ? "PERMANENT" : "TRANSIENT" }
      : { attempts: 0, lastError: null, lastFailureClass: null, ...(next ? { state: "QUEUED" as const, runAt: next } : { state: "DONE" as const, completedAt: finishedAt }) };
    await tx.billingJob.update({ where: { id: job.id }, data: { ...clearLease, workerId: null, ...data } });
    await tx.billingJobAttempt.updateMany({ where: { jobId: job.id, claimToken: job.claimToken }, data: {
      finishedAt, durationMs: Math.max(0, finishedAt.valueOf() - (job.startedAt?.valueOf() ?? finishedAt.valueOf())),
      outcome: next && !(next instanceof Date) ? (next.dead ? "DEAD_LETTER" : "RETRY_WAIT") : next ? "RESCHEDULED" : "SUCCEEDED",
      retryable: Boolean(next && !(next instanceof Date) && !next.dead), errorCode: next && !(next instanceof Date) ? next.code : null,
    } });
    return true;
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}

export async function failJob(db: PrismaClient, job: BillingJob, error: unknown) {
  const failure = classifyJobFailure(error, job.kind);
  const code = failure.code;
  const maxAttempts = job.maxAttempts || jobPolicy(job.kind).maxAttempts;
  const dead = job.attempts >= maxAttempts || !failure.retryable;
  const base = Math.max(1, job.backoffSeconds || jobPolicy(job.kind).backoffSeconds) * 1000;
  const delay = Math.min(3_600_000, base * 2 ** Math.max(0, job.attempts - 1)) + Math.floor(Math.random() * 5000);
  const finishedAt = new Date();
  await db.billingJob.updateMany({ where: { id: job.id, state: "RUNNING", claimToken: job.claimToken, leaseUntil: { gt: new Date() } },
    data: { ...clearLease, workerId: null, state: dead ? "DEAD" : "QUEUED", lastError: code,
      lastFailureClass: failure.class, failedAt: dead ? finishedAt : null, runAt: new Date(Date.now() + delay) } });
  await db.billingJobAttempt.updateMany({ where: { jobId: job.id, claimToken: job.claimToken }, data: {
    finishedAt, durationMs: Math.max(0, finishedAt.valueOf() - (job.startedAt?.valueOf() ?? finishedAt.valueOf())),
    outcome: dead ? "DEAD_LETTER" : "RETRY_WAIT", retryable: failure.retryable, errorCode: code,
    errorMessage: error instanceof ApiError ? error.message.slice(0, 160) : "The job failed.",
  } });
  return code;
}

async function reconcileCheckout(db: PrismaClient, gateway: Gateway, job: BillingJob, checkout: BillingCheckout) {
  const order = await getOrCreateOrder(gateway, checkout, await customerForCheckout(db, checkout));
  validateOrder(checkout, order);
  const payments = await gateway.getPayments(order.id);
  const paid = (pay: { captured: boolean }) => Number(pay.captured);
  payments.sort((a, b) => paid(b) - paid(a));
  if (order.status === "paid" && !payments.some((pay) => pay.captured || pay.amount_refunded === checkout.amount)) throw providerUnavailable();
  await finishJob(db, job, checkout.tenantId, async (tx) => {
    let current = await attachOrder(tx, checkout.id, order);
    for (const payment of payments) {
      await applyPayment(tx, current, order, payment, job.id);
      current = await tx.billingCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
    }
    if (current.openTenantId) {
      const delay = Date.now() - current.createdAt.valueOf() < day ? 15 * 60_000 : day;
      return new Date(Date.now() + delay);
    }
  });
}

async function processWebhook(db: PrismaClient, gateway: Gateway, job: BillingJob) {
  const event = await db.billingWebhook.findUniqueOrThrow({ where: { id: job.subjectId } });
  if (event.processedAt || !event.paymentId) return finishJob(db, job, undefined, async () => {});
  const payment = await gateway.getPayment(event.paymentId, event.providerOrderId ?? undefined);
  if (payment.id !== event.paymentId) throw new ApiError(422, "BILLING_PAYMENT_MISMATCH", "The payment identifier did not match.");
  const order = payment.order_id ? await gateway.getOrder(payment.order_id) : undefined;
  const checkout = order ? await db.billingCheckout.findUnique({ where: { receipt: order.receipt } }) : null;
  return finishJob(db, job, checkout?.tenantId, async (tx) => {
    if (checkout && order) {
      const current = await tx.billingCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
      await applyPayment(tx, current, order, payment, job.id);
    }
    await tx.billingWebhook.update({ where: { id: job.subjectId }, data: {
      processedAt: new Date(), outcome: checkout ? "PROCESSED" : "UNRELATED",
    } });
  });
}

export async function runBillingJob(db: PrismaClient, gateway: Gateway | undefined, job: BillingJob) {
  try {
    if (job.kind === "LIFECYCLE") {
      await finishJob(db, job, job.subjectId, async (tx) => {
        const row = await tx.businessSubscription.findUnique({ where: { tenantId: job.subjectId } });
        if (row) await recordState(tx, row, new Date(), { requestId: job.id });
      });
    } else {
      if (!gateway) throw providerUnavailable();
      if (job.kind === "WEBHOOK") await processWebhook(db, gateway, job);
      else {
        const checkout = await db.billingCheckout.findUniqueOrThrow({ where: { id: job.subjectId } });
        await reconcileCheckout(db, gateway, job, checkout);
      }
    }
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: await failJob(db, job, error) };
  }
}
