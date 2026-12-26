import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api, apiBaseUrl } from "./browser-api";
import { tenantStatus } from "./onboarding-api";

export const intervals = z.enum(["MONTHLY", "THREE_MONTH", "SIX_MONTH", "ANNUAL"]);
export const subscriptionStates = z.enum(["PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "EXPIRED", "CANCELLED", "SUSPENDED"]);
export const paymentStates = z.enum(["PENDING", "FAILED", "CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"]);
export const jobStates = z.enum(["QUEUED", "RUNNING", "DONE", "DEAD"]);
const hold = z.enum(["ADMIN", "REFUND"]).nullable();
const featureList = z.array(z.string());
const plan = z.object({ id: z.uuid(), name: z.string(), description: z.string(), serviceLimit: z.number(),
  enabled: z.boolean(), billingEnabled: z.boolean(), monthlyAmount: z.number().nullable(), annualAmount: z.number().nullable(),
  threeMonthAmount: z.number().nullable(), sixMonthAmount: z.number().nullable(),
  billingCurrency: z.literal("INR"), billingFeatures: featureList.nullable(), billingRevision: z.number(),
  taxBasisPoints: z.number().nullable(), graceDays: z.number() });
const terms = z.object({ planName: z.string(), amount: z.number(), currency: z.literal("INR") });
const checkout = terms.extend({ id: z.uuid(), planId: z.uuid(), interval: intervals, taxAmount: z.number().nullable(),
  state: z.enum(["CREATING", "OPEN", "CONFIRMING", "FAILED", "PAID", "NEEDS_REVIEW"]), createdAt: z.string(),
  features: featureList, serviceLimit: z.number() });
const launchable = checkout.extend({ launch: z.object({ orderId: z.string(), paymentSessionId: z.string(), mode: z.enum(["test", "live"]) }).nullable() });
const tenant = z.object({ id: z.uuid(), name: z.string(), status: tenantStatus });
const subscription = z.object({ tenant, state: subscriptionStates, periodEnd: z.string().nullable(), hold });
const summary = z.object({ tenant, providerMode: z.enum(["test", "live"]).nullable(), subscription: z.object({
  state: subscriptionStates, hold, periodStart: z.string().nullable(), periodEnd: z.string().nullable(), graceUntil: z.string().nullable(),
  cancelAtEnd: z.boolean(), renewalOpensAt: z.string().nullable(),
}).nullable(), current: checkout.nullable(), pending: launchable.nullable(), needsReview: z.boolean(), options: z.array(plan) });
const payment = z.object({ id: z.uuid(), state: paymentStates, refundedAmount: z.number(), createdAt: z.string(),
  checkout: terms.extend({ id: z.uuid(), tenantId: z.uuid(), subscription: z.object({ tenant: z.object({ name: z.string() }) }) }) });
const invoice = z.object({ id: z.uuid(), number: z.string(), state: z.enum(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]),
  periodStart: z.string(), periodEnd: z.string(), issuedAt: z.string(), checkout: terms.extend({ interval: intervals, taxAmount: z.number().nullable() }) });
const event = z.object({ id: z.uuid(), action: z.string(), createdAt: z.string(), detail: z.object({
  from: z.string().optional(), to: z.string().optional(), state: z.string().optional(),
}).nullable() });
const job = z.object({ id: z.uuid(), subjectId: z.uuid(), kind: z.enum(["CHECKOUT", "LIFECYCLE", "WEBHOOK"]), state: jobStates,
  runAt: z.string(), attempts: z.number(), lastError: z.string().nullable() });
const webhook = z.object({ id: z.uuid(), kind: z.string(), receivedAt: z.string(), processedAt: z.string().nullable(),
  outcome: z.string().nullable(), jobState: jobStates.nullable(), lastError: z.string().nullable() });

export type BillingPlan = z.infer<typeof plan>;
export type BillingPlanInput = Pick<BillingPlan, "billingEnabled" | "monthlyAmount" | "annualAmount" | "threeMonthAmount" | "sixMonthAmount" | "graceDays" | "taxBasisPoints" | "billingRevision"> & { billingFeatures: string[] };
export type BillingSummary = z.infer<typeof summary>;
export type Checkout = z.infer<typeof launchable>;
export type Interval = z.infer<typeof intervals>;
export interface CheckoutSelection { planId: string; interval: Interval; planRevision: number }
export interface CheckoutResult { cashfree_order_id: string; cf_payment_id?: string }

function paged<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, cursor?: string, filters?: Record<string, string | undefined>) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries({ cursor, ...filters })) if (value) values.set(key, value);
  return api.request(`${path}?${values}`, z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}
const owner = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}/billing`;
const admin = "/platform/billing";
const subscriptionPath = (id: string) => `${admin}/subscriptions/${encodeURIComponent(id)}`;
const invoicePath = (tenant: string, id: string) => `${owner(tenant)}/invoices/${encodeURIComponent(id)}/download`;

export const billingApi = {
  summary: (id: string, signal: AbortSignal) => api.request(owner(id), summary, { signal }),
  checkout: (id: string, body: CheckoutSelection, key: string) =>
    sessionMutation(owner(id) + "/checkout", launchable, "POST", body, key),
  confirm: (id: string, checkout: string, body: CheckoutResult) =>
    sessionMutation(`${owner(id)}/checkout/${encodeURIComponent(checkout)}/confirm`, z.null(), "POST", body),
  cancel: (id: string) => sessionMutation(owner(id) + "/cancel", z.void(), "POST"),
  paymentHistory: (id: string, signal: AbortSignal, cursor?: string) => paged(owner(id) + "/payments", payment, signal, cursor),
  invoices: (id: string, signal: AbortSignal, cursor?: string) => paged(owner(id) + "/invoices", invoice, signal, cursor),
  downloadUrl: (tenant: string, invoiceId: string) => `${apiBaseUrl}/api/v1${invoicePath(tenant, invoiceId)}`,
  history: (id: string, signal: AbortSignal, cursor?: string) => paged(owner(id) + "/history", event, signal, cursor),
  adminPlan: (id: string, signal: AbortSignal) => api.request(`${admin}/plans/${encodeURIComponent(id)}`, plan, { signal }),
  configurePlan: (id: string, body: BillingPlanInput) => sessionMutation(`${admin}/plans/${encodeURIComponent(id)}`, plan, "PUT", body),
  subscriptions: (signal: AbortSignal, cursor?: string, filters?: Record<string, string>) => paged(admin + "/subscriptions", subscription, signal, cursor, filters),
  payments: (signal: AbortSignal, cursor?: string, filters?: Record<string, string>) => paged(admin + "/payments", payment, signal, cursor, filters),
  adminSummary: (id: string, signal: AbortSignal) => api.request(subscriptionPath(id), summary, { signal }),
  adminHistory: (id: string, signal: AbortSignal, cursor?: string) => paged(subscriptionPath(id) + "/history", event, signal, cursor),
  adminInvoices: (id: string, signal: AbortSignal, cursor?: string) => paged(subscriptionPath(id) + "/invoices", invoice, signal, cursor),
  hold: (id: string, suspended: boolean) => sessionMutation(subscriptionPath(id) + "/hold", z.void(),
    "PATCH", { suspended, reason: suspended ? "ACCOUNT_REVIEW" : "ACCOUNT_RESOLVED" }),
  jobs: (signal: AbortSignal, cursor?: string, filters?: Record<string, string>) => paged(admin + "/jobs", job, signal, cursor, filters),
  webhooks: (signal: AbortSignal, cursor?: string) => paged(admin + "/webhooks", webhook, signal, cursor),
  retry: (id: string) => sessionMutation(`${admin}/jobs/${encodeURIComponent(id)}/retry`, z.null(), "POST"),
};
