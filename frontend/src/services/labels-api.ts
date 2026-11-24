import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

export const labelTypes = z.enum(["MERCHANT_BRANDED", "OFFICIAL_COURIER"]);
export const labelStates = z.enum(["PENDING", "PROCESSING", "READY", "FAILED", "UNAVAILABLE", "EXPIRED"]);
export const merchantFormats = z.enum(["A4", "THERMAL_4X6", "THERMAL_100X150"]);
const format = z.enum([...merchantFormats.options, "PROVIDER_PDF"]);
const shipment = z.object({ id: z.uuid(), order: z.string(), awb: z.string(), provider: z.string(),
  merchantError: z.string().nullable(), officialError: z.string().nullable() });
const label = z.object({ id: z.uuid(), shipmentId: z.uuid(), type: labelTypes, format, state: labelStates, filename: z.string(),
  errorCode: z.string().nullable(), widthPt: z.number().nullable(), heightPt: z.number().nullable(), pageCount: z.number().nullable(),
  byteSize: z.number().nullable(), expiresAt: z.string().nullable(), createdAt: z.string(), awb: z.string(), order: z.string(),
  provider: z.string().nullable(), canRetry: z.boolean() });
const batch = z.object({ id: z.uuid(), type: labelTypes, format, createdAt: z.string(), ready: z.number(), pending: z.number(),
  failed: z.number(), items: z.array(z.object({ position: z.number(), rejection: z.string().nullable(), label: label.nullable() })) });
const summary = z.object({ volume: z.number(), batches: z.number(), pending: z.number(), dead: z.number(), expired: z.number(),
  unavailable: z.number(), attemptsFailedSample: z.number(), storageFailures: z.number(), providerFailures: z.number(), storageAvailable: z.boolean(),
  providers: z.array(z.object({ id: z.uuid(), name: z.string(), state: z.string() })) });
const failed = z.object({ id: z.uuid(), labelId: z.uuid(), type: labelTypes.nullable(), state: z.string(), attempts: z.number(),
  lastError: z.string(), updatedAt: z.string(), canRetry: z.boolean() });

export type LabelType = z.infer<typeof labelTypes>;
export type ShippingLabel = z.infer<typeof label>;
export type LabelBatch = z.infer<typeof batch>;
export type LabelCommand = { type: "OFFICIAL_COURIER"; shipmentIds: string[] } | { type: "MERCHANT_BRANDED"; shipmentIds: string[];
  options: { format: z.infer<typeof merchantFormats>; accent: "SLATE" | "TEAL"; includePhone: boolean; includeContact: boolean; includeProducts: boolean } };
const path = (tenant: string) => `/tenants/${encodeURIComponent(tenant)}/labels`;
const admin = "/platform/labels";
const resource = encodeURIComponent;
const paging = <T>(item: z.ZodType<T>) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });
function query(cursor?: string, filters: Record<string, string> = {}) {
  return new URLSearchParams({ ...filters, ...(cursor && { cursor }) });
}

export const labelsApi = {
  shipments: (tenant: string, signal: AbortSignal, cursor?: string) =>
    api.request(`${path(tenant)}/shipments?${query(cursor)}`, paging(shipment).extend({ storageAvailable: z.boolean() }), { signal }),
  list: (tenant: string, signal: AbortSignal, cursor?: string, filters?: Record<string, string>) =>
    api.request(`${path(tenant)}?${query(cursor, filters)}`, paging(label), { signal }),
  batches: (tenant: string, signal: AbortSignal, cursor?: string) =>
    api.request(`${path(tenant)}/batches?${query(cursor)}`, paging(batch), { signal }),
  batch: (tenant: string, id: string, signal: AbortSignal) => api.request(`${path(tenant)}/batches/${resource(id)}`, batch, { signal }),
  create: (tenant: string, command: LabelCommand, key: string) =>
    sessionMutation(`${path(tenant)}/batches`, z.object({ id: z.uuid() }), "POST", command, key),
  retry: (tenant: string, id: string) => sessionMutation(`${path(tenant)}/${resource(id)}/retry`, z.void(), "POST"),
  print: (tenant: string, id: string) => sessionMutation(`${path(tenant)}/${resource(id)}/print`, z.void(), "POST"),
  file: (tenant: string, id: string) => api.download(`${path(tenant)}/${resource(id)}/file`, "application/pdf"),
  archive: (tenant: string, id: string) => api.download(`${path(tenant)}/batches/${resource(id)}/archive`, "application/zip"),
  monitoring: (signal: AbortSignal) => api.request(admin, summary, { signal }),
  failed: (signal: AbortSignal, cursor?: string) => api.request(`${admin}/failed?${query(cursor)}`, paging(failed), { signal }),
  adminRetry: (id: string) => sessionMutation(`${admin}/${resource(id)}/retry`, z.void(), "POST"),
};
