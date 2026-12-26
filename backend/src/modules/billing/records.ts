import type { BillingCheckout, Prisma } from "../../generated/prisma/client.js";
import { missing } from "../tenancy/permissions.js";
import { pageOf, type PageQuery } from "../tenancy/scope.js";
import type { Gateway } from "./cashfree.js";
import { effectiveSubscription } from "./state.js";
import { checkoutFields, day, planSelect, recentCheckoutNeedsReview } from "./subscriptions.js";

export const paymentSelect = { id: true, state: true, refundedAmount: true, createdAt: true, updatedAt: true,
  checkout: { select: { id: true, tenantId: true, planName: true, amount: true, currency: true,
    subscription: { select: { tenant: { select: { name: true } } } } } },
} satisfies Prisma.BillingPaymentSelect;
export const invoiceSelect = { id: true, number: true, periodStart: true, periodEnd: true, issuedAt: true, state: true,
  checkout: { select: { planName: true, interval: true, currency: true, amount: true, taxAmount: true } },
} satisfies Prisma.BillingInvoiceSelect;

export const checkoutView = (row: BillingCheckout, gateway?: Gateway) => ({ ...checkoutFields(row),
  launch: gateway && row.openTenantId && row.orderId && row.paymentSessionId && (row.state === "OPEN" || row.state === "FAILED") ?
    { orderId: row.orderId, paymentSessionId: row.paymentSessionId, mode: gateway.mode } : null });

export async function billingSummary(db: Prisma.TransactionClient, tenantId: string, gateway?: Gateway, freeCheckoutsEnabled = false) {
  const [tenant, sub, open, needsReview] = await Promise.all([
    db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true, name: true, status: true,
      application: { select: { state: true, assignedPlanId: true } } } }),
    db.businessSubscription.findUnique({ where: { tenantId } }),
    db.billingCheckout.findUnique({ where: { openTenantId: tenantId } }),
    recentCheckoutNeedsReview(db, tenantId),
  ]);
  const current = sub?.currentCheckoutId ? await db.billingCheckout.findFirst({ where: { id: sub.currentCheckoutId, tenantId } }) : null;
  const now = new Date();
  const early = sub?.hold !== "REFUND" && sub?.periodEnd && sub.periodEnd > now;
  const renewalOpensAt = early && sub.periodEnd ? new Date(sub.periodEnd.valueOf() - 14 * day) : null;
  const verifiedPending = tenant.status === "PENDING" && tenant.application &&
    ["ADMIN_APPROVED", "PLAN_ASSIGNED", "SERVICES_ASSIGNED", "PAYMENT_PENDING"].includes(tenant.application.state);
  const canCheckout = (gateway || freeCheckoutsEnabled) && sub?.hold !== "ADMIN" && (tenant.status === "ACTIVE" || verifiedPending);
  const assignments = canCheckout ? await db.tenantCourierAssignment.count({ where: { tenantId, active: true } }) : 0;
  const plans = canCheckout ? await db.onboardingPlan.findMany({ where: { enabled: true, billingEnabled: true, serviceLimit: { gte: assignments },
      ...(tenant.status === "PENDING" && tenant.application?.state === "PAYMENT_PENDING" ? { id: tenant.application.assignedPlanId ?? "" } :
        early ? { id: current?.planId ?? "" } : {}) },
      select: planSelect, take: 100, orderBy: { name: "asc" } }) : [];
  return { tenant: { id: tenant.id, name: tenant.name, status: tenant.status }, providerMode: gateway?.mode ?? null,
    subscription: sub ? { state: effectiveSubscription(sub, now), hold: sub.hold, periodStart: sub.periodStart, periodEnd: sub.periodEnd,
      graceUntil: sub.graceUntil, cancelAtEnd: sub.cancelAtEnd, renewalOpensAt } : null,
    current: current ? checkoutFields(current) : null, pending: open ? checkoutView(open, sub?.hold === "ADMIN" ? undefined : gateway) : null,
    needsReview,
    options: plans.map((plan) => ({ ...plan,
      monthlyAmount: early && current?.interval !== "MONTHLY" ? null : plan.monthlyAmount,
      annualAmount: early && current?.interval !== "ANNUAL" ? null : plan.annualAmount,
      threeMonthAmount: early && current?.interval !== "THREE_MONTH" ? null : plan.threeMonthAmount,
      sixMonthAmount: early && current?.interval !== "SIX_MONTH" ? null : plan.sixMonthAmount })) };
}

export async function paymentHistory(db: Prisma.TransactionClient, { limit, cursor }: PageQuery, filters: {
  tenantId?: string; name?: string; state?: Prisma.EnumBillingPaymentStateFilter["equals"];
}) {
  const rows = await db.billingPayment.findMany({ where: { state: filters.state,
    ...(cursor ? { id: { gt: cursor } } : {}), checkout: { tenantId: filters.tenantId,
      ...(filters.name ? { subscription: { tenant: { name: { contains: filters.name } } } } : {}) },
  }, select: paymentSelect, take: limit + 1, orderBy: { id: "asc" } });
  return pageOf(rows, limit, (row) => row.id);
}

export async function invoiceHistory(db: Prisma.TransactionClient, tenantId: string, { limit, cursor }: PageQuery) {
  const rows = await db.billingInvoice.findMany({ where: { ...(cursor ? { id: { gt: cursor } } : {}), checkout: { tenantId } },
    select: invoiceSelect, take: limit + 1, orderBy: { id: "asc" } });
  return pageOf(rows, limit, (row) => row.id);
}

export async function subscriptionHistory(db: Prisma.TransactionClient, tenantId: string, { limit, cursor }: PageQuery) {
  const events = await db.tenantAuditEvent.findMany({ where: { tenantId, action: { startsWith: "BILLING_" },
    ...(cursor ? { id: { gt: cursor } } : {}) }, select: { id: true, action: true, createdAt: true, detail: true },
    take: limit + 1, orderBy: { id: "asc" } });
  return pageOf(events, limit, (row) => row.id);
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export async function invoiceDownload(db: Prisma.TransactionClient, tenantId: string, invoiceId: string) {
  const invoice = await db.billingInvoice.findFirst({ where: { id: invoiceId, checkout: { tenantId } }, select: invoiceSelect });
  if (!invoice) throw missing();
  const { checkout, number, state, periodStart, periodEnd, issuedAt } = invoice;
  const money = (amount: number) => `${checkout.currency} ${(amount / 100).toFixed(2)}`;
  const date = (value: Date) => value.toISOString().slice(0, 10);
  const tax = checkout.taxAmount === null ? "Tax breakdown unavailable for this billing record." :
    `Subtotal ${money(checkout.amount - checkout.taxAmount)}. Configured tax ${money(checkout.taxAmount)}.`;
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(number)}</title>
<main><h1>BrajMart Shipping billing record</h1><h2>${escapeHtml(number)}</h2><p>Issued ${date(issuedAt)} (UTC)</p>
<p>${escapeHtml(checkout.planName)} · ${escapeHtml(checkout.interval.toLowerCase())}</p><p>Billing period ${date(periodStart)} through ${date(periodEnd)} (UTC)</p>
<p>Total ${money(checkout.amount)}. ${tax}</p><p>Status ${state.toLowerCase().replaceAll("_", " ")}</p>
<p>Payment record for account reference. Tax invoice format is pending accounting review.</p></main></html>`;
  return { number, body };
}
