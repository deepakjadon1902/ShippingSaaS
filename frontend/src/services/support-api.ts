import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

export const supportStatuses = ["OPEN", "TRIAGED", "IN_PROGRESS", "WAITING_FOR_MERCHANT", "WAITING_FOR_INTERNAL_TEAM", "RESOLVED", "CLOSED"] as const;
export const supportPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const supportSeverities = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
const status = z.enum(supportStatuses);
const priority = z.enum(supportPriorities);
const severity = z.enum(supportSeverities);
const person = z.object({ id: z.uuid(), name: z.string(), email: z.string() });
const summary = z.object({
  id: z.uuid(), tenantId: z.uuid(), reference: z.string(), subject: z.string(), description: z.string(), category: z.string(), subcategory: z.string().nullable(),
  priority, severity, status, createdById: z.uuid(), assignedToId: z.uuid().nullable(), relatedOrderId: z.uuid().nullable(), relatedShipmentId: z.uuid().nullable(),
  relatedAwb: z.string().nullable(), relatedPaymentId: z.string().nullable(), relatedInvoiceId: z.string().nullable(), relatedSettlementId: z.uuid().nullable(),
  resolutionSummary: z.string().nullable(), closureReason: z.string().nullable(), reopenReason: z.string().nullable(), revision: z.number(),
  resolvedAt: z.string().nullable(), closedAt: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
  tenant: z.object({ id: z.uuid(), name: z.string(), status: z.string() }), creator: person, assignee: person.nullable(),
});
const message = z.object({ id: z.uuid(), authorId: z.uuid(), visibility: z.enum(["MERCHANT", "INTERNAL"]), body: z.string(), createdAt: z.string(), author: person.pick({ name: true, email: true }) });
const event = z.object({ id: z.uuid(), action: z.string(), fromStatus: status.nullable(), toStatus: status.nullable(), detail: z.unknown().nullable(), createdAt: z.string(), actor: person.nullable() });
const detail = summary.extend({ messages: z.array(message), events: z.array(event) });
const page = z.object({ items: z.array(summary), nextCursor: z.string().nullable() });
const context = z.object({
  order: z.object({ id: z.uuid(), merchantNumber: z.string(), state: z.string(), createdAt: z.string(), updatedAt: z.string() }).nullable(),
  shipment: z.object({ id: z.uuid(), awb: z.string(), state: z.string(), bookedAt: z.string(), cancelledAt: z.string().nullable(), tracking: z.object({ state: z.string(), status: z.string(), statusAt: z.string().nullable(), updatedAt: z.string() }).nullable() }).nullable(),
  payment: z.object({ id: z.uuid(), state: z.string(), invoice: z.object({ number: z.string(), state: z.string() }).nullable() }).nullable(),
  invoice: z.object({ id: z.uuid(), number: z.string(), state: z.string() }).nullable(),
  settlement: z.object({ id: z.uuid(), status: z.string(), updatedAt: z.string() }).nullable(),
});

export type SupportCase = z.infer<typeof summary>;
export type SupportCaseDetail = z.infer<typeof detail>;
export type SupportFilters = { cursor?: string; status?: typeof supportStatuses[number]; priority?: typeof supportPriorities[number]; q?: string };

function query(values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
  return params.toString() ? `?${params}` : "";
}

const tenantPath = (tenantId: string, suffix = "") => `/tenants/${encodeURIComponent(tenantId)}/support${suffix}`;
const casePath = (tenantId: string, caseId: string, suffix = "") => tenantPath(tenantId, `/${encodeURIComponent(caseId)}${suffix}`);

export const supportApi = {
  list: (tenantId: string, signal: AbortSignal, filters: SupportFilters = {}) => api.request(`${tenantPath(tenantId)}${query(filters)}`, page, { signal }),
  get: (tenantId: string, caseId: string, signal: AbortSignal) => api.request(casePath(tenantId, caseId), detail, { signal }),
  context: (tenantId: string, caseId: string, signal: AbortSignal) => api.request(casePath(tenantId, caseId, "/context"), context, { signal }),
  create: (tenantId: string, input: { subject: string; description: string; category: string; subcategory?: string; priority: typeof supportPriorities[number]; severity: typeof supportSeverities[number]; relatedOrderId?: string; relatedShipmentId?: string; relatedAwb?: string; relatedPaymentId?: string; relatedInvoiceId?: string; relatedSettlementId?: string }, idempotencyKey: string) => sessionMutation(tenantPath(tenantId), detail, "POST", input, idempotencyKey),
  reply: (tenantId: string, caseId: string, input: { body: string; expectedRevision: number }) => sessionMutation(casePath(tenantId, caseId, "/replies"), detail, "POST", input),
  reopen: (tenantId: string, caseId: string, input: { reason: string; expectedRevision: number }) => sessionMutation(casePath(tenantId, caseId, "/reopen"), detail, "POST", input),
};

const platformPage = z.object({ items: z.array(summary.extend({ tenant: z.object({ id: z.uuid(), name: z.string(), status: z.string() }) })), nextCursor: z.string().nullable() });
export const platformSupportApi = {
  list: (signal: AbortSignal, filters: SupportFilters & { tenantId?: string; assignedToId?: string } = {}) => api.request(`/platform/support${query(filters)}`, platformPage, { signal }),
  get: (caseId: string, signal: AbortSignal) => api.request(`/platform/support/${encodeURIComponent(caseId)}`, detail, { signal }),
  context: (caseId: string, signal: AbortSignal) => api.request(`/platform/support/${encodeURIComponent(caseId)}/context`, context, { signal }),
  reply: (caseId: string, input: { body: string; expectedRevision: number }) => sessionMutation(`/platform/support/${encodeURIComponent(caseId)}/replies`, detail, "POST", input),
  note: (caseId: string, body: string) => sessionMutation(`/platform/support/${encodeURIComponent(caseId)}/internal-notes`, detail, "POST", { body }),
  assign: (caseId: string, assignedToId: string | null, expectedRevision: number) => sessionMutation(`/platform/support/${encodeURIComponent(caseId)}/assignment`, detail, "PATCH", { assignedToId, expectedRevision }),
  manage: (caseId: string, input: { status?: typeof supportStatuses[number]; priority?: typeof supportPriorities[number]; severity?: typeof supportSeverities[number]; resolutionSummary?: string; closureReason?: string; expectedRevision: number }) => sessionMutation(`/platform/support/${encodeURIComponent(caseId)}`, detail, "PATCH", input),
  reopen: (caseId: string, input: { reason: string; expectedRevision: number }) => sessionMutation(`/platform/support/${encodeURIComponent(caseId)}/reopen`, detail, "POST", input),
  export: () => api.download("/platform/support/export.csv", "text/csv"),
};

export { detail as supportCaseDetailSchema, context as supportContextSchema };
