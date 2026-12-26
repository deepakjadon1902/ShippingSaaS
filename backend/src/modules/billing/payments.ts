import type { BillingCheckout, Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { BillingPaymentState } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { billingAudit, changeSubscription, day, nextPeriod, recordState } from "./subscriptions.js";
import { providerUnavailable, type Gateway, type GatewayCustomer, type GatewayOrder, type GatewayPayment } from "./cashfree.js";

const mismatch = () => new ApiError(422, "BILLING_PAYMENT_MISMATCH", "The provider returned details that do not match this checkout.");

export async function customerForCheckout(db: Prisma.TransactionClient | PrismaClient, checkout: Pick<BillingCheckout, "tenantId">) {
  const owner = await db.tenantMembership.findFirst({ where: { tenantId: checkout.tenantId, role: "OWNER", status: "ACTIVE" },
    select: { user: { select: { name: true, email: true, phone: true } }, tenant: { select: { name: true, contactEmail: true, contactPhone: true } } } });
  const id = `bm_${checkout.tenantId.replaceAll("-", "")}`.slice(0, 45);
  return { id, name: owner?.user.name || owner?.tenant.name, email: owner?.user.email || owner?.tenant.contactEmail || undefined,
    phone: owner?.user.phone || owner?.tenant.contactPhone || undefined };
}

export function validateOrder(checkout: BillingCheckout, order: GatewayOrder) {
  if (checkout.receipt !== order.receipt || order.amount !== checkout.amount || order.currency !== checkout.currency ||
    (checkout.orderId && checkout.orderId !== order.id)) throw mismatch();
}

export async function getOrCreateOrder(gateway: Gateway, checkout: BillingCheckout, customer?: GatewayCustomer) {
  if (checkout.orderId) return gateway.getOrder(checkout.orderId);
  const { receipt, amount, currency } = checkout;
  const existing = await gateway.findOrder(receipt);
  if (existing) return existing;
  try {
    return await gateway.createOrder({ receipt, amount, currency, customer });
  } catch {
    const recovered = await gateway.findOrder(receipt);
    if (!recovered) throw providerUnavailable();
    return recovered;
  }
}

export async function attachOrder(db: Prisma.TransactionClient, id: string, order: GatewayOrder) {
  const current = await db.billingCheckout.findUniqueOrThrow({ where: { id } });
  validateOrder(current, order);
  if (current.orderId) return current;
  return db.billingCheckout.update({ where: { id }, data: {
    orderId: order.id, paymentSessionId: order.paymentSessionId, state: order.status === "paid" ? "CONFIRMING" : "OPEN",
  } });
}

export function validatePayment(checkout: BillingCheckout, order: GatewayOrder, pay: GatewayPayment) {
  validateOrder(checkout, order);
  if (pay.order_id !== order.id || pay.amount !== checkout.amount || pay.currency !== checkout.currency ||
    pay.amount_refunded > pay.amount || (pay.status === "captured" && !pay.captured)) throw mismatch();
  if (pay.captured && order.status !== "paid") throw providerUnavailable();
}

const progress: Record<BillingPaymentState, number> = { PENDING: 0, FAILED: 1, CAPTURED: 2, PARTIALLY_REFUNDED: 3, REFUNDED: 4 };

export async function applyPayment(db: Prisma.TransactionClient, row: BillingCheckout, order: GatewayOrder,
  pay: GatewayPayment, requestId: string, now = new Date()) {
  validatePayment(row, order, pay);
  const checkout = row.orderId ? row : await attachOrder(db, row.id, order);
  const actor = { requestId };
  const previous = await db.billingPayment.findUnique({ where: { providerId: pay.id } });
  if (previous && previous.checkoutId !== checkout.id) throw mismatch();
  const refundedAmount = Math.max(pay.amount_refunded, previous?.refundedAmount ?? 0);
  const state: BillingPaymentState = refundedAmount === checkout.amount ? "REFUNDED" : refundedAmount > 0 ?
    "PARTIALLY_REFUNDED" : pay.status === "captured" ? "CAPTURED" : pay.status === "failed" ? "FAILED" : "PENDING";
  if (previous && (progress[previous.state] > progress[state] ||
    (previous.state === state && previous.refundedAmount === refundedAmount))) return;
  const payment = await db.billingPayment.upsert({ where: { providerId: pay.id }, create: {
    checkoutId: checkout.id, providerId: pay.id, state, refundedAmount,
  }, update: { state, refundedAmount } });
  await billingAudit(db, actor, checkout.tenantId, "BILLING_PAYMENT_OBSERVED", { checkoutId: checkout.id, state });
  const subscription = await db.businessSubscription.findUniqueOrThrow({ where: { tenantId: checkout.tenantId } });
  if (state === "REFUNDED" || state === "PARTIALLY_REFUNDED") {
    const invoice = await db.billingInvoice.findUnique({ where: { paymentId: payment.id } });
    if (invoice) await db.billingInvoice.update({ where: { id: invoice.id }, data: { state } });
    if (state === "REFUNDED" && subscription.currentCheckoutId === checkout.id && subscription.hold !== "ADMIN" && invoice) {
      const changed = await changeSubscription(db, subscription, { hold: "REFUND" });
      await recordState(db, changed, now, actor);
    }
    // A capture with a refund already recorded must never open a new entitlement.
    if (checkout.openTenantId && pay.captured) await db.billingCheckout.update({ where: { id: checkout.id }, data: {
      openTenantId: null, state: "NEEDS_REVIEW",
    } });
    return;
  }
  if (state === "CAPTURED") {
    if (!checkout.openTenantId) {
      const invoice = await db.billingInvoice.findUnique({ where: { checkoutId: checkout.id }, select: { paymentId: true } });
      if (invoice?.paymentId !== payment.id) await billingAudit(db, actor, checkout.tenantId, "BILLING_CAPTURE_REVIEW", { checkoutId: checkout.id });
      return;
    }
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: checkout.tenantId },
      select: { status: true, application: { select: { state: true, assignedPlanId: true } } } });
    const onboarding = tenant.status === "PENDING" && tenant.application &&
      ["ADMIN_APPROVED", "PLAN_ASSIGNED", "SERVICES_ASSIGNED", "PAYMENT_PENDING"].includes(tenant.application.state) &&
      (tenant.application.state !== "PAYMENT_PENDING" || tenant.application.assignedPlanId === checkout.planId);
    const serviceCount = await db.tenantCourierAssignment.count({ where: { tenantId: checkout.tenantId, active: true } });
    if ((tenant.status !== "ACTIVE" && tenant.status !== "SUSPENDED" && !onboarding) || serviceCount > checkout.serviceLimit) {
      await db.billingCheckout.update({ where: { id: checkout.id }, data: { openTenantId: null, state: "NEEDS_REVIEW" } });
      await billingAudit(db, actor, checkout.tenantId, "BILLING_CAPTURE_REVIEW", { checkoutId: checkout.id });
      return;
    }
    const periodStart = subscription.periodEnd && subscription.periodEnd > now && subscription.hold !== "REFUND" ? subscription.periodEnd : now;
    const periodEnd = nextPeriod(periodStart, checkout.interval);
    const graceUntil = new Date(periodEnd.valueOf() + checkout.graceDays * day);
    await db.billingInvoice.create({ data: {
      number: `BM-${checkout.id.replaceAll("-", "").toUpperCase()}`, checkoutId: checkout.id, paymentId: payment.id, periodStart, periodEnd,
    } });
    await db.billingCheckout.update({ where: { id: checkout.id }, data: { openTenantId: null, state: "PAID" } });
    const subscriptionAfter = await changeSubscription(db, subscription, { currentCheckoutId: checkout.id, periodStart, periodEnd,
      graceUntil, renewalFailedAt: null, cancelAtEnd: false, cancelledAt: null, hold: subscription.hold === "ADMIN" ? "ADMIN" : null });
    if (tenant.application) await db.businessApplication.update({ where: { tenantId: checkout.tenantId }, data: {
      state: "ACTIVE", assignedPlanId: checkout.planId, planName: checkout.planName, serviceLimit: checkout.serviceLimit,
    } });
    if (onboarding) await db.tenant.update({ where: { id: checkout.tenantId }, data: { status: "ACTIVE" } });
    await billingAudit(db, actor, checkout.tenantId, "BILLING_TERM_PAID", { checkoutId: checkout.id,
      periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString(), activatedBusiness: onboarding });
    await recordState(db, subscriptionAfter, now, actor);
    return;
  }
  if (!checkout.openTenantId) return;
  if (state === "FAILED") {
    // A failure on a different attempt must not overwrite an authorization still awaiting capture.
    const pending = await db.billingPayment.findFirst({ where: { checkoutId: checkout.id, state: "PENDING" }, select: { id: true } });
    if (!pending) {
      await db.billingCheckout.update({ where: { id: checkout.id }, data: { state: "FAILED" } });
      if (subscription.periodEnd && !subscription.renewalFailedAt) {
        const changed = await changeSubscription(db, subscription, { renewalFailedAt: now });
        await recordState(db, changed, now, actor);
      }
    }
  } else if (pay.status === "authorized") {
    await db.billingCheckout.update({ where: { id: checkout.id }, data: { state: "CONFIRMING" } });
  }
}

/**
 * Development-only free-plan activation. The route that calls this helper is
 * gated by FREE_CHECKOUTS_ENABLED and is rejected in hosted environments.
 */
export async function applyFreePayment(db: Prisma.TransactionClient, row: BillingCheckout, requestId: string, now = new Date()) {
  if (row.amount !== 0) throw mismatch();
  const suffix = row.id.replaceAll("-", "");
  const order: GatewayOrder = {
    id: `order_free_${suffix}`, amount: 0, currency: row.currency, receipt: row.receipt, status: "paid",
  };
  const payment: GatewayPayment = {
    id: `pay_free_${suffix}`, order_id: order.id, amount: 0, currency: row.currency,
    status: "captured", captured: true, amount_refunded: 0,
  };
  await applyPayment(db, row, order, payment, requestId, now);
  return db.billingCheckout.findUniqueOrThrow({ where: { id: row.id } });
}
