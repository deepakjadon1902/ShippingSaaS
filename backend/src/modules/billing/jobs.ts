import { randomUUID } from "node:crypto";
import type { BillingCheckout, BillingJob, Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { lockTenant } from "../tenancy/scope.js";
import { applyPayment, attachOrder, getOrCreateOrder, validateOrder } from "./payments.js";
import { providerUnavailable, type Gateway } from "./razorpay.js";
import { day, recordState } from "./subscriptions.js";

export const maxJobAttempts = 8;
const clearLease = { claimToken: null, leaseUntil: null };
const eligible = (now: Date) => ({ OR: [
  { state: "QUEUED" as const, runAt: { lte: now } }, { state: "RUNNING" as const, leaseUntil: { lte: now } },
] });

export async function claimJob(db: PrismaClient, now: Date, id?: string) {
  const pending = await db.billingJob.findMany({ where: { ...eligible(now), id }, orderBy: [{ runAt: "asc" }, { id: "asc" }], take: 10 });
  for (const job of pending) {
    const where = { id: job.id, attempts: job.attempts, ...eligible(now) };
    if (job.attempts >= maxJobAttempts) {
      await db.billingJob.updateMany({ where, data: { ...clearLease, state: "DEAD", lastError: "LEASE_EXPIRED" } });
      continue;
    }
    const claimToken = randomUUID();
    const leaseUntil = new Date(now.valueOf() + 60_000);
    const { count } = await db.billingJob.updateMany({ where,
      data: { state: "RUNNING", claimToken, leaseUntil, attempts: { increment: 1 } } });
    if (count) return { ...job, state: "RUNNING" as const, claimToken, leaseUntil, attempts: job.attempts + 1 };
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
    const data = next && !(next instanceof Date)
      ? { state: next.dead ? "DEAD" as const : "QUEUED" as const, runAt: next.retryAt, lastError: next.code }
      : { attempts: 0, lastError: null, ...(next ? { state: "QUEUED" as const, runAt: next } : { state: "DONE" as const }) };
    await tx.billingJob.update({ where: { id: job.id }, data: { ...clearLease, ...data } });
    return true;
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}

export async function failJob(db: PrismaClient, job: BillingJob, error: unknown) {
  const code = error instanceof ApiError ? error.code : "BILLING_JOB_ERROR";
  const dead = job.attempts >= maxJobAttempts || (error instanceof ApiError && error.status === 422);
  const delay = Math.min(3_600_000, 30_000 * 2 ** (job.attempts - 1)) + Math.floor(Math.random() * 5000);
  await db.billingJob.updateMany({ where: { id: job.id, state: "RUNNING", claimToken: job.claimToken, leaseUntil: { gt: new Date() } },
    data: { ...clearLease, state: dead ? "DEAD" : "QUEUED", lastError: code, runAt: new Date(Date.now() + delay) } });
  return code;
}

async function reconcileCheckout(db: PrismaClient, gateway: Gateway, job: BillingJob, checkout: BillingCheckout) {
  const order = await getOrCreateOrder(gateway, checkout);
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
  const payment = await gateway.getPayment(event.paymentId);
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
