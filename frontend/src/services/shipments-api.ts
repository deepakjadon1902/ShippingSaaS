import { z } from "zod";
import { exceptionStatuses, shipmentStatuses } from "@/domain/shipment-status";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

const environment = z.enum(["SANDBOX", "LIVE"]);
export const operationKind = z.enum(["BOOKING", "PICKUP", "CANCELLATION"]);
export const operationState = z.enum(["QUEUED", "DISPATCHING", "UNCERTAIN", "PENDING", "CONFIRMED", "FAILED"]);
export const cancellationReason = z.enum(["CUSTOMER_REQUEST", "ORDER_CHANGE", "DUPLICATE_REQUEST", "OTHER"]);
const provider = z.object({ id: z.uuid(), name: z.string(), capabilities: z.array(z.string()), requiresQuote: z.boolean(), availability: z.string(),
  unavailableReason: z.enum(["PROVIDER_DISABLED", "UNVERIFIED_CONTRACT", "CREDENTIAL_UNAVAILABLE", "NO_VERIFIED_CAPABILITIES"]).nullable(),
  verificationNote: z.string().nullable() });
const ready = z.object({ id: z.uuid(), merchantNumber: z.string(), state: z.enum(["CONFIRMED", "READY_TO_SHIP"]), postalCode: z.string(),
  country: z.string(), weightKg: z.string().nullable(), lengthCm: z.string().nullable(), widthCm: z.string().nullable(), heightCm: z.string().nullable(),
  paymentMode: z.enum(["COD", "PREPAID"]) });
const availability = z.object({ providerId: z.uuid(), providerName: z.string(), available: z.boolean(), limitations: z.array(z.string()), checkedAt: z.string() });
const quote = z.object({ id: z.uuid(), amount: z.string(), currency: z.string(), serviceCode: z.string(), serviceName: z.string(), estimated: z.boolean(),
  createdAt: z.string(), expiresAt: z.string(), sourceExpiry: z.boolean(), provider: z.object({ id: z.uuid(), name: z.string() }) });
const operation = z.object({ id: z.uuid(), orderId: z.uuid(), providerId: z.uuid(), shipmentId: z.uuid().nullable(), kind: operationKind, state: operationState,
  code: z.string().nullable(), providerRef: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
  credential: z.object({ environment, assignment: z.object({ provider: z.object({ name: z.string() }) }) }),
  events: z.array(z.object({ state: operationState, code: z.string().nullable(), createdAt: z.string() })).optional() });
const shipment = z.object({ id: z.uuid(), orderId: z.uuid(), providerId: z.uuid(), awb: z.string(), state: z.enum(["BOOKED", "CANCELLED"]), serviceCode: z.string(),
  status: shipmentStatuses, beforePickup: z.boolean(), pickupConfirmed: z.boolean(),
  weightKg: z.string(), lengthCm: z.string(), widthCm: z.string(), heightCm: z.string(), declaredValue: z.string(), currency: z.string(),
  environment, bookedAt: z.string(), cancelledAt: z.string().nullable(), order: z.object({ merchantNumber: z.string() }), provider: z.object({ name: z.string() }) });
const detail = shipment.extend({ activeOperation: z.object({ id: z.uuid(), kind: operationKind, state: operationState }).nullable(),
  items: z.array(z.object({ line: z.number(), sku: z.string().nullable(),
  productName: z.string(), quantity: z.number(), unitPrice: z.string() })) });
const evidence = z.object({ kind: z.string(), documented: z.boolean(), source: z.url().nullable(),
  implementation: z.enum(["ADAPTER", "CONTRACT_COMPONENT"]).nullable(), contractTest: z.enum(["SIMULATED_PASS", "FAIL"]).nullable(),
  sandboxVerified: z.boolean(), liveAccountVerified: z.boolean(), liveEnabled: z.boolean(), reason: z.string().nullable() });
const adminProvider = z.object({ id: z.uuid(), name: z.string(), code: z.string(), enabled: z.boolean(), documentation: z.url().nullable(),
  authentication: z.string().nullable(), blocker: z.string().nullable(), evidence: z.array(evidence),
  adapterVersion: z.string().nullable(), capabilities: z.array(z.object({ kind: z.string(), enabled: z.boolean(), verifiedAt: z.string() })),
  activity: z.object({ confirmed: z.number(), failed: z.number(), pending: z.number(), uncertain: z.number() }) });
const credential = z.object({ id: z.uuid(), name: z.string(), enabled: z.boolean(), assigned: z.boolean(), adapterVersion: z.string().nullable(),
  credential: z.object({ id: z.uuid(), pickupPin: z.string(), healthCode: z.string().nullable(), checkedAt: z.string().nullable(), createdAt: z.string() }).nullable() });
const exception = z.object({ id: z.uuid(), status: z.enum(exceptionStatuses), statusAt: z.string().nullable(), state: z.string(),
  shipment: z.object({ awb: z.string(), bookedAt: z.string(), provider: z.object({ name: z.string() }), tenant: z.object({ name: z.string() }) }) });
export type Quote = z.infer<typeof quote>;
export type Provider = z.infer<typeof provider>;
export type Availability = z.infer<typeof availability>;
export type Operation = z.infer<typeof operation>;
export type Shipment = z.infer<typeof detail>;
export type Kind = z.infer<typeof operationKind>;
export type Environment = z.infer<typeof environment>;

const owner = (tenant: string) => `/tenants/${encodeURIComponent(tenant)}`;
const resource = encodeURIComponent;
function params(input: Record<string, string | undefined>) {
  return new URLSearchParams(Object.entries(input).filter((entry): entry is [string, string] => Boolean(entry[1])));
}
function paged<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, cursor?: string, filters?: Record<string, string | undefined>) {
  return api.request(`${path}?${params({ cursor, ...filters })}`, z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}
const credentials = (tenant: string, provider?: string) => `/platform/courier-credentials/${resource(tenant)}${provider ? "/" + resource(provider) : ""}`;

export const shipmentsApi = {
  ready: (tenant: string, signal: AbortSignal, cursor?: string) => paged(owner(tenant) + "/shipping/ready", ready, signal, cursor),
  providers: (tenant: string, signal: AbortSignal, cursor?: string) => paged(owner(tenant) + "/shipping/providers", provider, signal, cursor),
  serviceability: (tenant: string, body: { providerId: string; orderId: string }) =>
    sessionMutation(owner(tenant) + "/shipping/serviceability", availability, "POST", body),
  quote: (tenant: string, body: { providerId: string; orderId: string }) =>
    sessionMutation(owner(tenant) + "/shipping/quotes", quote, "POST", body),
  book: (tenant: string, body: { providerId: string; orderId: string; quoteId?: string; serviceCode?: string }, key: string) =>
    sessionMutation(owner(tenant) + "/shipping/bookings", operation, "POST", body, key),
  list: (tenant: string, signal: AbortSignal, cursor?: string, filters?: Record<string, string | undefined>) =>
    paged(owner(tenant) + "/shipments", shipment, signal, cursor, filters),
  detail: (tenant: string, id: string, signal: AbortSignal) => api.request(`${owner(tenant)}/shipments/${resource(id)}`, detail, { signal }),
  operations: (tenant: string, signal: AbortSignal, cursor?: string, filters?: Record<string, string>) =>
    paged(owner(tenant) + "/shipping/operations", operation, signal, cursor, filters),
  operation: (tenant: string, id: string, signal: AbortSignal) => api.request(`${owner(tenant)}/shipping/operations/${resource(id)}`, operation, { signal }),
  pickup: (tenant: string, id: string, body: { from: string; to: string }, key: string) =>
    sessionMutation(`${owner(tenant)}/shipments/${resource(id)}/pickups`, operation, "POST", body, key),
  cancel: (tenant: string, id: string, reason: z.infer<typeof cancellationReason>, key: string) =>
    sessionMutation(`${owner(tenant)}/shipments/${resource(id)}/cancel`, operation, "POST", { reason }, key),
  adminProviders: (signal: AbortSignal, cursor?: string) => paged("/platform/courier-integrations", adminProvider, signal, cursor),
  adminCredentials: (tenant: string, signal: AbortSignal, cursor?: string) =>
    api.request(`${credentials(tenant)}?${params({ cursor })}`, z.object({ items: z.array(credential), nextCursor: z.string().nullable(),
      environment, vaultAvailable: z.boolean() }), { signal }),
  configure: (tenant: string, id: string, body: { environment: Environment; pickupPin: string; credentials: Record<string, string> }) =>
    sessionMutation(credentials(tenant, id), z.void(), "PUT", body),
  retire: (tenant: string, id: string, environment: Environment) => sessionMutation(`${credentials(tenant, id)}?environment=${environment}`, z.void(), "DELETE"),
  adminOperations: (signal: AbortSignal, cursor?: string, filters?: Record<string, string>) =>
    paged("/platform/courier-operations", operation.extend({ tenantId: z.uuid(), tenant: z.object({ name: z.string() }), requestId: z.uuid(),
      jobState: z.string().nullable(), jobError: z.string().nullable() }), signal, cursor, filters),
  adminExceptions: (signal: AbortSignal, cursor?: string, status?: string) =>
    paged("/platform/courier-exceptions", exception, signal, cursor, { status }),
  reconcile: (id: string) => sessionMutation(`/platform/courier-operations/${resource(id)}/reconcile`, z.void(), "POST"),
};
