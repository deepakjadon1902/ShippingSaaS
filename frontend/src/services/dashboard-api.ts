import { z } from "zod";
import { shipmentStatuses, type ShipmentStatus } from "@/domain/shipment-status";
import { api } from "./browser-api";

export const periods = {
  today: "Today", yesterday: "Yesterday", last7: "Last 7 days", last30: "Last 30 days",
  thisMonth: "This month", previousMonth: "Previous month", all: "All time", custom: "Custom range",
} as const;
export type DashboardFilter = { period: Exclude<keyof typeof periods, "custom"> } | { period: "custom"; from: string; to: string };
export type DashboardShipmentStatus = ShipmentStatus;
const count = z.number().int().nonnegative();
const analytics = z.object({
  window: z.object({ from: z.iso.date(), to: z.iso.date(), today: z.iso.date(), timeZone: z.literal("Asia/Kolkata"), asOf: z.iso.datetime() }),
  orders: z.object({ total: count, awaiting: count, cancelled: count, confirmed: count, today: count.nullable(), importRows: count }),
  shipments: z.object({ total: count, attention: count, stale: count, failedTracking: count, failedLabels: count, byStatus: z.record(shipmentStatuses, count) }),
  averageTatHours: z.number().nonnegative().nullable(),
  operations: z.object({ reconciliation: count, pendingJobs: count }),
  couriers: z.array(z.object({ id: z.uuid(), name: z.string(), assigned: z.boolean(), volume: count, delivered: count,
    exceptions: count, resolved: count })),
  couriersTruncated: z.boolean(),
  trends: z.array(z.object({ day: z.iso.date(), orders: count, bookings: count, delivered: count, exceptions: count, attempts: count, rto: count })),
});
const attention = z.array(z.object({ kind: z.enum(["shipment", "booking", "order"]), id: z.uuid(), reference: z.string(), status: z.string(),
  at: z.iso.datetime(), stale: z.boolean(), failed: z.boolean(), failedLabels: count }));
const activity = z.object({ items: z.array(z.object({ key: z.string(), kind: z.enum(["order", "shipment", "tracking", "label"]),
  id: z.uuid(), reference: z.string(), event: z.string(), at: z.iso.datetime() })), nextCursor: z.string().nullable() });

export type DashboardAnalytics = z.infer<typeof analytics>;
export type DashboardAttention = z.infer<typeof attention>[number];
export type DashboardActivityPage = z.infer<typeof activity>;
export type DashboardActivity = DashboardActivityPage["items"][number];

function request(tenant: string, endpoint: string, filter: DashboardFilter, cursor?: string) {
  const params = new URLSearchParams(filter);
  if (cursor) params.set("cursor", cursor);
  return `/tenants/${encodeURIComponent(tenant)}/dashboard/${endpoint}?${params}`;
}

export const dashboardApi = {
  analytics: (tenant: string, filter: DashboardFilter, signal: AbortSignal) => api.request(request(tenant, "analytics", filter), analytics, { signal }),
  attention: (tenant: string, filter: DashboardFilter, signal: AbortSignal) => api.request(request(tenant, "attention", filter), attention, { signal }),
  activity: (tenant: string, filter: DashboardFilter, signal: AbortSignal, cursor?: string) => api.request(request(tenant, "activity", filter, cursor), activity, { signal }),
};
