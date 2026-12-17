import { z } from "zod";
import { shipmentStatuses } from "@/domain/shipment-status";
import { sessionMutation, sessionUpload } from "./auth-api";
import { api } from "./browser-api";

export const orderState = z.enum(["DRAFT", "CONFIRMED", "READY_TO_SHIP", "CANCELLED"]);
const paymentMode = z.enum(["PREPAID", "COD"]);
const item = z.object({ productName: z.string(), sku: z.string().nullable(), quantity: z.number(), unitPrice: z.string(),
  hsn: z.string().nullable(), metadata: z.string().nullable() });
const fields = z.object({ merchantNumber: z.string(), externalReference: z.string().nullable(), customerName: z.string(), customerEmail: z.string().nullable(),
  customerPhone: z.string(), recipientName: z.string().nullable(), recipientPhone: z.string().nullable(), address1: z.string(), address2: z.string().nullable(),
  landmark: z.string().nullable(), city: z.string(), region: z.string(), postalCode: z.string(), country: z.string(), addressNotes: z.string().nullable(),
  paymentMode, shipping: z.string(), discount: z.string(), tax: z.string().nullable(), codAmount: z.string().nullable(), weightKg: z.string().nullable(),
  lengthCm: z.string().nullable(), widthCm: z.string().nullable(), heightCm: z.string().nullable(), packageCount: z.number(), handlingNotes: z.string().nullable(),
  items: z.array(item) });
const summary = fields.pick({ merchantNumber: true, customerName: true, customerPhone: true, paymentMode: true, codAmount: true }).extend({
  id: z.uuid(), state: orderState, source: z.enum(["MANUAL", "EXCEL", "API", "INTEGRATION"]), total: z.string(), currency: z.literal("INR"), createdAt: z.string(), revision: z.number(),
});
const detail = summary.extend({ ...fields.shape, items: z.array(item.extend({ line: z.number(), total: z.string() })), subtotal: z.string(), cancellationReason: z.string().nullable(),
  fulfillment: z.object({ canReopen: z.boolean(), shipments: z.array(z.object({ id: z.uuid(), awb: z.string(), provider: z.string(), active: z.boolean(), status: shipmentStatuses })),
    booking: z.object({ id: z.uuid(), state: z.enum(["QUEUED", "DISPATCHING", "PENDING", "UNCERTAIN", "CONFIRMED", "FAILED"]),
      active: z.boolean(), code: z.string().nullable() }).nullable() }) });
const event = z.object({ revision: z.number(), action: z.string(), from: orderState.nullable(), to: orderState, createdAt: z.string(), actor: z.object({ name: z.string() }).nullable() });
const importConfig = z.object({ bytes: z.number(), rows: z.number(), maxColumns: z.number(), columns: z.array(z.object({ field: z.string(), title: z.string(), required: z.boolean() })) });
const imported = z.object({ id: z.uuid(), filename: z.string(), fileSize: z.number(), rowCount: z.number(), validRows: z.number(), invalidRows: z.number(),
  duplicateRows: z.number(), importedRows: z.number(), state: z.enum(["PREVIEW", "QUEUED", "PROCESSING", "COMPLETED", "FAILED", "EXPIRED"]),
  errorCode: z.string().nullable(), createdAt: z.string(), completedAt: z.string().nullable(), expiresAt: z.string() });
const importRow = z.object({ row: z.number(), sheet: z.string(), merchantNumber: z.string().nullable(), state: z.enum(["VALID", "INVALID", "DUPLICATE", "IMPORTED"]),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).nullable(), orderId: z.uuid().nullable() });
const job = z.object({ id: z.uuid(), subjectId: z.uuid(), state: z.enum(["QUEUED", "RUNNING", "DONE", "DEAD"]),
  attempts: z.number(), lastError: z.string().nullable(), runAt: z.string() });
const created = z.object({ id: z.uuid() });

export type OrderInput = z.infer<typeof fields>;
export type Order = z.infer<typeof detail>;
export type OrderSummary = z.infer<typeof summary>;
export type OrderState = z.infer<typeof orderState>;
export type Change = { to: "CONFIRMED" | "READY_TO_SHIP" } | { to: "CANCELLED"; reason: string };
export type ImportJob = z.infer<typeof imported>;

function queryString(values: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return query.size ? `?${query}` : "";
}
function page<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, filters: Record<string, string | undefined>) {
  return api.request(path + queryString(filters), z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}
const orders = (id: string) => `/tenants/${encodeURIComponent(id)}/orders`;
const imports = (id: string) => `/tenants/${encodeURIComponent(id)}/order-imports`;
const segment = encodeURIComponent;
const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const ordersApi = {
  list: (tenant: string, signal: AbortSignal, cursor: string | undefined, filters: Record<string, string>) => page(orders(tenant), summary, signal, { ...filters, cursor }),
  detail: (tenant: string, id: string, signal: AbortSignal) => api.request(`${orders(tenant)}/${segment(id)}`, detail, { signal }),
  history: (tenant: string, id: string, signal: AbortSignal, before?: string) => page(`${orders(tenant)}/${segment(id)}/history`, event, signal, { before }),
  create: (tenant: string, input: OrderInput, key: string) => sessionMutation(orders(tenant), created, "POST", input, key),
  edit: (tenant: string, id: string, revision: number, order: OrderInput, key: string) =>
    sessionMutation(`${orders(tenant)}/${segment(id)}`, z.void(), "PUT", { revision, order }, key),
  change: (tenant: string, id: string, revision: number, change: Change, key: string) =>
    sessionMutation(`${orders(tenant)}/${segment(id)}/state`, z.void(), "PATCH", { revision, change }, key),
  reopen: (tenant: string, id: string, revision: number, key: string) =>
    sessionMutation(`${orders(tenant)}/${segment(id)}/reopen`, z.void(), "POST", { revision }, key),
  duplicate: (tenant: string, id: string, merchantNumber: string, key: string) =>
    sessionMutation(`${orders(tenant)}/${segment(id)}/duplicate`, created, "POST", { merchantNumber }, key),
  bulk: (tenant: string, ordersList: { id: string; revision: number }[], change: Change, key: string) =>
    sessionMutation(`${orders(tenant)}/bulk`, z.void(), "PATCH", { orders: ordersList, change }, key),
  export: (tenant: string, filters: Record<string, string>) => api.download(`${orders(tenant)}/export${queryString(filters)}`, xlsxType),
  importConfig: (tenant: string, signal: AbortSignal) => api.request(`${imports(tenant)}/config`, importConfig, { signal }),
  template: (tenant: string) => api.download(`${imports(tenant)}/template`, xlsxType),
  imports: (tenant: string, signal: AbortSignal, cursor?: string) => page(imports(tenant), imported, signal, { cursor }),
  upload: (tenant: string, file: File, mapping: Record<string, number>) => sessionUpload(`${imports(tenant)}/preview${queryString({
    filename: file.name, mapping: Object.keys(mapping).length ? JSON.stringify(mapping) : undefined,
  })}`, imported, file, xlsxType),
  import: (tenant: string, id: string, signal: AbortSignal) => api.request(`${imports(tenant)}/${segment(id)}`, imported, { signal }),
  rows: (tenant: string, id: string, signal: AbortSignal, after?: string) => page(`${imports(tenant)}/${segment(id)}/rows`, importRow, signal, { after }),
  confirm: (tenant: string, id: string) => sessionMutation(`${imports(tenant)}/${segment(id)}/confirm`, imported, "POST"),
  failed: (tenant: string, id: string) => api.download(`${imports(tenant)}/${segment(id)}/failed`, xlsxType),
  jobs: (signal: AbortSignal, cursor?: string) => page("/platform/order-imports/jobs", job, signal, { cursor }),
};
