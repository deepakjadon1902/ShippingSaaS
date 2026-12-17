import { z } from "zod";
import { api } from "./browser-api";
import { sessionMutation } from "./auth-api";

const tracking = z.object({
  id: z.uuid(), awb: z.string(), providerRef: z.string(), provider: z.string(), bookingState: z.enum(["BOOKED", "CANCELLED"]),
  status: z.string(), statusAt: z.string().nullable(), lastSuccessAt: z.string().nullable(), lastAttemptAt: z.string().nullable(),
  newEvents: z.number(), state: z.enum(["UNVERIFIED", "UNAVAILABLE", "PENDING", "SUCCESS", "FAILED"]),
  stale: z.boolean(), canRefresh: z.boolean(), temporaryFailure: z.boolean(),
});
const event = z.object({
  id: z.uuid(), status: z.string(), code: z.string(), description: z.string().nullable(), location: z.string().nullable(),
  occurredAt: z.string().nullable(), providerDate: z.string().nullable(), ingestedAt: z.string(), futureDated: z.boolean().optional(),
});
const provider = z.object({
  id: z.uuid(), name: z.string(), code: z.string(), polling: z.boolean(), webhooks: z.boolean(), state: z.string(),
  successful: z.number(), failed: z.number(), rateLimited: z.number(), invalidWebhooks: z.number(),
});
const monitoring = z.object({
  environment: z.enum(["LIVE", "SANDBOX"]), providers: z.array(provider), pending: z.number(), failed: z.number(), dead: z.number(), stale: z.number(),
});
const job = z.object({
  id: z.uuid(), kind: z.string(), state: z.string(), subjectId: z.uuid(), attempts: z.number(), lastError: z.string().nullable(), runAt: z.string(),
});
const stale = z.object({
  id: z.uuid(), status: z.string(), lastSuccessAt: z.string().nullable(),
  shipment: z.object({ awb: z.string(), provider: z.object({ name: z.string() }), tenant: z.object({ name: z.string() }) }),
});
export type Tracking = z.infer<typeof tracking>;
export type TrackingJobFilter = "pending" | "failed" | "dead";

const path = (tenant: string, shipment?: string) => `/tenants/${encodeURIComponent(tenant)}/tracking${shipment ? "/" + encodeURIComponent(shipment) : ""}`;
const admin = "/platform/tracking";
const accepted = z.object({ accepted: z.literal(true) });
function paged<T>(url: string, schema: z.ZodType<T>, signal: AbortSignal, cursor?: string, filter?: TrackingJobFilter) {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  if (filter) params.set("filter", filter);
  return api.request(`${url}?${params}`, z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}

export const trackingApi = {
  list: (tenant: string, signal: AbortSignal, cursor?: string) => paged(path(tenant), tracking, signal, cursor),
  detail: (tenant: string, shipment: string, signal: AbortSignal) => api.request(path(tenant, shipment), tracking, { signal }),
  events: (tenant: string, shipment: string, signal: AbortSignal, cursor?: string) =>
    paged(path(tenant, shipment) + "/events", event, signal, cursor),
  refresh: (tenant: string, shipment: string) => sessionMutation(path(tenant, shipment) + "/refresh", accepted, "POST"),
  monitoring: (signal: AbortSignal) => api.request(admin, monitoring, { signal }),
  jobs: (signal: AbortSignal, filter: TrackingJobFilter, cursor?: string) => paged(admin + "/jobs", job, signal, cursor, filter),
  stale: (signal: AbortSignal, cursor?: string) => paged(admin + "/stale", stale, signal, cursor),
  retry: (id: string) => sessionMutation(`${admin}/jobs/${encodeURIComponent(id)}/retry`, accepted, "POST"),
  reconcile: (id: string) => sessionMutation(`${admin}/${encodeURIComponent(id)}/reconcile`, z.void(), "POST"),
};
