import type { BusinessSubscription } from "../../generated/prisma/client.js";
import type { SubscriptionState } from "../../generated/prisma/enums.js";

type BillingStatus = Pick<BusinessSubscription, "hold" | "periodEnd" | "graceUntil" | "renewalFailedAt" | "cancelAtEnd" | "cancelledAt">;

export function effectiveSubscription(row: BillingStatus, now: Date): SubscriptionState {
  if (row.hold) return "SUSPENDED";
  if (row.cancelledAt) return "CANCELLED";
  if (!row.periodEnd) return "PENDING_PAYMENT";
  if (row.periodEnd > now) return row.renewalFailedAt ? "PAST_DUE" : "ACTIVE";
  if (row.cancelAtEnd) return "CANCELLED";
  return row.graceUntil && row.graceUntil > now ? "GRACE_PERIOD" : "EXPIRED";
}

export function hasBillingAccess(row: BillingStatus, now = new Date()) {
  const state = effectiveSubscription(row, now);
  return state === "ACTIVE" || state === "PAST_DUE" || state === "GRACE_PERIOD";
}
