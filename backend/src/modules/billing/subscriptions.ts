import { randomUUID } from "node:crypto";
import type { BillingCheckout, BusinessSubscription, Prisma } from "../../generated/prisma/client.js";
import type { BillingInterval, BillingJobKind } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { auditPlatform, type AdminActor } from "../onboarding/history.js";
import { missing } from "../tenancy/permissions.js";
import type { TenantActor } from "../tenancy/scope.js";
import { effectiveSubscription } from "./state.js";
import { providerUnavailable } from "./cashfree.js";

export const day = 86_400_000;
const earlyRenewal = 14 * day;
type BillingActor = { userId?: string; requestId: string; role?: AdminActor["role"] };

export async function billingAudit(db: Prisma.TransactionClient, actor: BillingActor, tenantId: string, action: string, detail: Prisma.InputJsonObject) {
  await db.tenantAuditEvent.create({ data: { tenantId, actorId: actor.userId, requestId: actor.requestId, action, detail } });
  if (actor.userId && actor.role) await db.platformAuditEvent.create({ data: {
    tenantId, actorId: actor.userId, actorRole: actor.role, requestId: actor.requestId, action, detail,
  } });
}

export async function schedule(db: Prisma.TransactionClient, kind: BillingJobKind, subjectId: string, dedupeKey: string, runAt = new Date()) {
  await db.billingJob.upsert({ where: { dedupeKey }, update: {}, create: { kind, subjectId, dedupeKey, runAt } });
}

export function changeSubscription(db: Prisma.TransactionClient, row: BusinessSubscription, data: Prisma.BusinessSubscriptionUpdateInput) {
  return db.businessSubscription.update({ where: { tenantId: row.tenantId }, data });
}

export async function recordState(db: Prisma.TransactionClient, row: BusinessSubscription, now: Date, actor: BillingActor) {
  const state = effectiveSubscription(row, now);
  if (state !== row.state) {
    await changeSubscription(db, row, { state, ...(state === "CANCELLED" ? { cancelledAt: row.cancelledAt ?? now } : {}) });
    await billingAudit(db, actor, row.tenantId, "BILLING_SUBSCRIPTION_STATE", { from: row.state, to: state });
  }
  if (!row.periodEnd || !row.currentCheckoutId) return;
  const next = row.periodEnd > now ? row.periodEnd : row.graceUntil && row.graceUntil > now ? row.graceUntil : null;
  if (next) await schedule(db, "LIFECYCLE", row.tenantId, `life:${row.currentCheckoutId}:${next.valueOf()}`, next);
}

export function nextPeriod(start: Date, interval: BillingInterval) {
  const date = new Date(start);
  const months = interval === "MONTHLY" ? 1 : interval === "ANNUAL" ? 12 : interval === "THREE_MONTH" ? 3 : 6;
  const intendedMonth = date.getUTCMonth() + months;
  date.setUTCMonth(intendedMonth, 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return date;
}

export const planSelect = { id: true, name: true, description: true, enabled: true, billingEnabled: true, monthlyAmount: true,
  annualAmount: true, threeMonthAmount: true, sixMonthAmount: true, billingCurrency: true, billingFeatures: true, billingRevision: true, taxBasisPoints: true,
  graceDays: true, serviceLimit: true } satisfies Prisma.OnboardingPlanSelect;

export const noEligibility = () => new ApiError(409, "CHECKOUT_INELIGIBLE", "This business or plan is unavailable for checkout.");

export async function recentCheckoutNeedsReview(db: Prisma.TransactionClient, tenantId: string) {
  const row = await db.billingCheckout.findFirst({ where: { tenantId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { state: true, payments: { where: { state: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] } }, select: { id: true }, take: 1 } } });
  return row?.state === "NEEDS_REVIEW" && row.payments.length > 0;
}

export async function reserveCheckout(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, input: {
  planId: string; interval: BillingInterval; planRevision: number;
}, key: string, now = new Date(), gatewayAvailable = true, freeCheckoutsEnabled = false) {
  const [tenant, sub, open, previous] = await Promise.all([
    db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { status: true, application: true } }),
    db.businessSubscription.findUnique({ where: { tenantId } }),
    db.billingCheckout.findUnique({ where: { openTenantId: tenantId } }),
    db.billingCheckout.findUnique({ where: { tenantId_commandKey: { tenantId, commandKey: key } } }),
  ]);
  if (sub?.hold === "ADMIN") throw noEligibility();
  if (previous) {
    if (previous.planId !== input.planId || previous.interval !== input.interval || previous.planRevision !== input.planRevision) {
      throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This checkout request key was already used for different terms.");
    }
    return { checkout: previous, created: false };
  }
  if (open) {
    if (open.planId === input.planId && open.interval === input.interval) return { checkout: open, created: false };
    throw new ApiError(409, "CHECKOUT_EXISTS", "An unpaid checkout already exists. Resume it before changing billing terms.");
  }
  if (await recentCheckoutNeedsReview(db, tenantId)) {
    throw new ApiError(409, "CHECKOUT_NEEDS_REVIEW", "The latest captured payment requires review before another checkout.");
  }
  const app = tenant.application;
  const verifiedPending = tenant.status === "PENDING" && app &&
    ["ADMIN_APPROVED", "PLAN_ASSIGNED", "SERVICES_ASSIGNED", "PAYMENT_PENDING"].includes(app.state);
  if (!sub?.periodEnd && !((tenant.status === "ACTIVE" || verifiedPending) && !sub?.currentCheckoutId)) throw noEligibility();
  if (verifiedPending && app?.state === "PAYMENT_PENDING" && app.assignedPlanId !== input.planId) throw noEligibility();
  if (sub?.periodEnd && tenant.status !== "ACTIVE") throw noEligibility();
  if (sub?.periodEnd && sub.periodEnd > now && sub.hold !== "REFUND") {
    const current = sub.currentCheckoutId ? await db.billingCheckout.findUnique({ where: { id: sub.currentCheckoutId } }) : null;
    if (sub.periodEnd.valueOf() - now.valueOf() > earlyRenewal || current?.planId !== input.planId || current.interval !== input.interval) {
      throw new ApiError(409, "RENEWAL_WINDOW", "Renew the same plan in the final 14 days or change plans after the current period ends.");
    }
  }
  await db.$queryRaw`SELECT id FROM onboarding_plans WHERE id = ${input.planId} FOR UPDATE`;
  const plan = await db.onboardingPlan.findUnique({ where: { id: input.planId }, select: planSelect });
  const amount = input.interval === "MONTHLY" ? plan?.monthlyAmount : input.interval === "ANNUAL" ? plan?.annualAmount :
    input.interval === "THREE_MONTH" ? plan?.threeMonthAmount : plan?.sixMonthAmount;
  if (!plan?.enabled || !plan.billingEnabled || amount === null || amount === undefined) throw noEligibility();
  if (!gatewayAvailable && (!freeCheckoutsEnabled || amount !== 0)) throw providerUnavailable();
  if (plan.billingRevision !== input.planRevision) throw new ApiError(409, "STALE_BILLING_PLAN", "The plan terms changed. Refresh to review the latest price.");
  const serviceLimit = tenant.status === "PENDING" ? Math.min(app?.serviceLimit ?? 0, plan.serviceLimit) : plan.serviceLimit;
  const assignments = await db.tenantCourierAssignment.count({ where: { tenantId, active: true } });
  if (assignments > serviceLimit || (tenant.status === "PENDING" && (!assignments || await db.tenantCourierAssignment.count({
    where: { tenantId, active: true, provider: { enabled: false } },
  })))) throw new ApiError(409, "BILLING_COURIER_LIMIT", "The current courier assignments must fit the plan and be available for activation.");

  if (!sub) await db.businessSubscription.create({ data: { tenantId } });
  const checkoutId = randomUUID();
  const taxAmount = plan.taxBasisPoints === null ? null : Math.round(amount * plan.taxBasisPoints / (10_000 + plan.taxBasisPoints));
  const checkout = await db.billingCheckout.create({ data: {
    id: checkoutId, tenantId, openTenantId: tenantId, commandKey: key, receipt: `bm_${checkoutId.replaceAll("-", "")}`,
    planId: plan.id, planName: plan.name, planRevision: plan.billingRevision, serviceLimit, features: plan.billingFeatures ?? [],
    interval: input.interval, currency: plan.billingCurrency, amount, taxAmount, graceDays: plan.graceDays,
  } });
  await schedule(db, "CHECKOUT", checkout.id, `checkout:${checkout.id}`, new Date(now.valueOf() + 60_000));
  await billingAudit(db, actor, tenantId, "BILLING_CHECKOUT_CREATED", { checkoutId, planId: plan.id, interval: input.interval });
  return { checkout, created: true };
}

export async function closeSubscriptionAtEnd(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string) {
  const row = await db.businessSubscription.findUnique({ where: { tenantId } });
  if (!row?.periodEnd) throw noEligibility();
  if (row.cancelAtEnd || row.cancelledAt) return;
  if (await db.billingCheckout.findUnique({ where: { openTenantId: tenantId } })) {
    throw new ApiError(409, "CHECKOUT_EXISTS", "Resolve the open checkout before scheduling cancellation.");
  }
  const updated = await changeSubscription(db, row, { cancelAtEnd: true });
  await billingAudit(db, actor, tenantId, "BILLING_CANCELLATION_SCHEDULED", { periodEnd: row.periodEnd.toISOString() });
  await recordState(db, updated, new Date(), actor);
}

export async function setAdministrativeHold(db: Prisma.TransactionClient, actor: AdminActor, tenantId: string, suspended: boolean, reason: string) {
  const row = await db.businessSubscription.findUnique({ where: { tenantId } });
  if (!row) throw missing();
  if (suspended && row.hold === "ADMIN") return;
  if (row.hold === "REFUND" || (!suspended && row.hold !== "ADMIN")) throw noEligibility();
  const now = new Date();
  const invoice = !suspended && row.currentCheckoutId ? await db.billingInvoice.findUnique({ where: { checkoutId: row.currentCheckoutId } }) : null;
  const target = suspended ? "ADMIN" : invoice?.state === "REFUNDED" ? "REFUND" : null;
  const state = effectiveSubscription({ ...row, hold: target }, now);
  const updated = await changeSubscription(db, row, { hold: target });
  await auditPlatform(db, actor, "BILLING_ADMINISTRATIVE_HOLD", { reason, from: row.state, to: state }, tenantId);
  await recordState(db, updated, now, actor);
}

export const checkoutFields = (row: BillingCheckout) => ({ id: row.id, planId: row.planId, planName: row.planName,
  interval: row.interval, amount: row.amount, currency: row.currency, taxAmount: row.taxAmount, state: row.state,
  serviceLimit: row.serviceLimit, features: row.features, createdAt: row.createdAt });
