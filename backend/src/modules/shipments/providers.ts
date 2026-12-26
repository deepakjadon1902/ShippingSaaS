import { z } from "zod";
import { CourierCapabilityKind, type CourierEnvironment } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import type { TrackingStatus } from "../../generated/prisma/enums.js";
import { catalogEvidence, permitsContract } from "./evidence.js";

export const pin = z.string().regex(/^[1-9]\d{5}$/, "Enter a six-digit Indian PIN.");
const physical = (scale: number, max: number) => z.string().regex(new RegExp(`^\\d{1,4}(?:\\.\\d{1,${scale}})?$`))
  .refine((value) => Number(value) > 0 && Number(value) <= max);
const money = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const safe = (max: number) => z.string().trim().min(1).max(max).regex(/^[\p{L}\p{N} ._\-/]+$/u);
export const service = safe(64);
const reference = safe(128);
const awb = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/);
const timestamp = z.iso.datetime();
export const assumptionsSchema = z.object({ pickupPin: pin, destinationPin: pin, weightKg: physical(3, 1000),
  lengthCm: physical(2, 500), widthCm: physical(2, 500), heightCm: physical(2, 500), packageCount: z.number().int().min(1).max(100),
  paymentMode: z.enum(["PREPAID", "COD"]), codAmount: money.nullable(), declaredValue: money, currency: z.literal("INR") });
export type Assumptions = z.infer<typeof assumptionsSchema>;
export const snapshotSchema = z.object({ assumptions: assumptionsSchema, merchantNumber: z.string().min(1).max(64),
  recipientName: z.string().min(1).max(100), recipientPhone: z.string().min(8).max(16), address1: z.string().max(200),
  address2: z.string().max(200).nullable(), landmark: z.string().max(100).nullable(), city: z.string().max(100), region: z.string().max(100),
  addressNotes: z.string().max(300).nullable(), handlingNotes: z.string().max(300).nullable(),
  items: z.array(z.object({ line: z.number().int().positive(), productName: z.string().max(160), sku: z.string().max(80).nullable(),
    quantity: z.number().int().positive(), unitPrice: money, hsn: z.string().max(8).nullable() })).min(1).max(50) });
export type Snapshot = z.infer<typeof snapshotSchema>;
export const availability = z.object({ available: z.boolean(), limitations: z.array(safe(120)).max(8).default([]) });
export const rate = z.object({ amount: money, currency: z.literal("INR"), serviceCode: service, serviceName: safe(96),
  estimated: z.boolean(), providerQuoteRef: reference.optional(), expiresAt: timestamp.optional() });

export const safeFailure = z.enum(["AUTHORIZATION", "REJECTED", "UNAVAILABLE", "RATE_LIMITED", "TIMEOUT", "INVALID_RESPONSE", "OPERATOR_REVIEW",
  "DUPLICATE_AWB", "ACCESS_CHANGED", "QUOTE_EXPIRED", "ORDER_CHANGED", "CREDENTIAL_UNAVAILABLE", "PROVIDER_UNAVAILABLE", "NOT_SUPPORTED"]);
export type FailureCode = z.infer<typeof safeFailure>;
const pending = z.object({ state: z.literal("PENDING"), reference: reference.optional() });
const uncertain = z.object({ state: z.literal("UNCERTAIN"), code: safeFailure });
const failure = z.object({ state: z.literal("FAILED"), code: safeFailure });
export const bookingResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("CONFIRMED"), reference, awb }), pending, uncertain, failure,
]);
export const operationResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("CONFIRMED"), reference }), pending, uncertain, failure,
]);
export const bookingInput = z.object({ snapshot: snapshotSchema, orderRevision: z.number().int(), serviceCode: service,
  providerQuoteRef: reference.nullable() });
export const pickupInput = z.object({ shipmentRef: reference, awb, from: timestamp, to: timestamp });
export const cancellationInput = z.object({ shipmentRef: reference, awb, reason: z.enum(["CUSTOMER_REQUEST", "ORDER_CHANGE", "DUPLICATE_REQUEST", "OTHER"]) });

export const secrets = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), z.string().min(1).max(1000))
  .refine((input) => Object.keys(input).length >= 1 && Object.keys(input).length <= 8);
export type Secrets = z.infer<typeof secrets>;
export type CallContext = { secrets: Secrets; environment: CourierEnvironment; requestId: string; reference: string; signal: AbortSignal;
  /** The database provider code is included so aggregator adapters can select the carrier slug safely. */
  providerCode?: string };
type Lookup = { reference: string; providerReference?: string };
export interface ServiceabilityProvider { serviceability(input: Assumptions, context: CallContext): Promise<z.input<typeof availability>> }
export interface RateProvider { rate(input: Assumptions, context: CallContext): Promise<z.input<typeof rate>> }
export interface BookingProvider {
  book(input: z.infer<typeof bookingInput>, context: CallContext): Promise<z.input<typeof bookingResult>>;
  findBooking?(lookup: Lookup, context: CallContext): Promise<z.input<typeof bookingResult>>;
  requiresQuote?: boolean;
  requiresServiceability?: boolean;
}
export interface PickupProvider {
  pickup(input: z.infer<typeof pickupInput>, context: CallContext): Promise<z.input<typeof operationResult>>;
  findPickup?(lookup: Lookup, context: CallContext): Promise<z.input<typeof operationResult>>;
}
export interface CancellationProvider {
  cancel(input: z.infer<typeof cancellationInput>, context: CallContext): Promise<z.input<typeof operationResult>>;
  findCancellation?(lookup: Lookup, context: CallContext): Promise<z.input<typeof operationResult>>;
}
export interface LabelProvider {
  labelMode: "READ_ONLY" | "MAY_CREATE";
  label(reference: TrackingReference, context: CallContext): Promise<unknown>;
  findLabel?(reference: TrackingReference, context: CallContext): Promise<unknown>;
  labelDownloadHosts?: readonly string[];
}
export type TrackingReference = Readonly<{ awb: string; providerRef: string }>;
export type TrackingFaultCode = "AUTHENTICATION" | "CONFIGURATION" | "RATE_LIMITED" | "TRANSIENT" | "PERMANENT" | "INVALID_RESPONSE";
export class TrackingFault extends Error {
  constructor(readonly code: TrackingFaultCode, readonly retryAfterSeconds?: number) { super(code); }
}
export interface TrackingProvider {
  // Drivers own their HTTPS destinations and bound provider response bytes before parsing.
  tracking(reference: TrackingReference, context: CallContext): Promise<unknown>;
  trackingPollsPerMinute?: number;
}
export interface WebhookProvider {
  // Verify the exact body and provider replay window where the documented protocol supports one.
  verifyWebhook(bytes: Uint8Array, headers: Readonly<Record<string, string | string[] | undefined>>, context: CallContext): Promise<boolean>;
  parseTrackingWebhook(bytes: Uint8Array): unknown;
  trackingWebhookAckStatus?: 200 | 202 | 204;
}
export interface ProviderAdapter extends Partial<ServiceabilityProvider>, Partial<RateProvider>, Partial<BookingProvider>,
  Partial<PickupProvider>, Partial<CancellationProvider>, Partial<LabelProvider>, Partial<TrackingProvider>, Partial<WebhookProvider> {
  code: string;
  version: string;
  environment: CourierEnvironment;
  /** Platform credentials are never read from a tenant request or stored in tenant rows. */
  credentialScope?: "TENANT" | "PLATFORM";
  validateCredentials(input: Secrets): boolean;
  normalizeTrackingStatus?(code: string): TrackingStatus | undefined;
  health?(context: CallContext): Promise<boolean>;
}

export class ProviderRegistry {
  private readonly items = new Map<string, ProviderAdapter>();
  constructor(adapters: readonly ProviderAdapter[] = [], private readonly fixtures = false) {
    for (const adapter of adapters) {
      const key = `${adapter.code}:${adapter.environment}`;
      if (this.items.has(key) || !/^[A-Za-z0-9_.-]{1,32}$/.test(adapter.version)) throw new Error("Invalid courier adapter registry.");
      this.items.set(key, adapter);
    }
  }
  static forFixtures(adapters: readonly ProviderAdapter[]) { return new ProviderRegistry(adapters, true); }

  get(code: string, environment: CourierEnvironment) {
    const adapter = this.items.get(`${code}:${environment}`);
    if (adapter && Object.values(CourierCapabilityKind).some((kind) => this.allows(adapter, kind))) return adapter;
  }

  allows(adapter: ProviderAdapter, kind: CourierCapabilityKind) {
    if (this.items.get(`${adapter.code}:${adapter.environment}`) !== adapter || !adapter[capabilityMethods[kind]]) return false;
    if (kind === "TRACKING" && !adapter.normalizeTrackingStatus) return false;
    if (kind === "WEBHOOKS" && (!adapter.parseTrackingWebhook || !adapter.normalizeTrackingStatus)) return false;
    if (adapter.code === "trackcourier" && kind !== "TRACKING") return false;
    if (this.fixtures && adapter.environment === "SANDBOX" && !catalogEvidence(adapter.code)) return true;
    return permitsContract(adapter.code, kind, adapter.version, adapter.environment);
  }

  trackingCodes(environment: CourierEnvironment) {
    return [...this.items.values()].filter((adapter) => adapter.environment === environment && this.allows(adapter, "TRACKING"))
      .map(({ code }) => code);
  }
}

// Register only provider contracts verified for the corresponding environment.
export const verifiedAdapters = new ProviderRegistry();
export const capabilityMethods = {
  SERVICEABILITY: "serviceability", RATES: "rate", SHIPMENT_BOOKING: "book", PICKUP: "pickup", CANCELLATION: "cancel",
  LABEL_RETRIEVAL: "label", TRACKING: "tracking", WEBHOOKS: "verifyWebhook",
} as const;

export class ProviderFault extends Error {
  constructor(readonly code: FailureCode, readonly retryAfterSeconds?: number) { super(code); }
}
export function providerCode(error: unknown): FailureCode {
  if (error instanceof ProviderFault) return safeFailure.safeParse(error.code).data ?? "UNAVAILABLE";
  if (error instanceof z.ZodError) return "INVALID_RESPONSE";
  return "UNAVAILABLE";
}
export function readProviderError(error: unknown) {
  const code = providerCode(error);
  const delay = error instanceof ProviderFault ? error.retryAfterSeconds : undefined;
  const retry = code === "RATE_LIMITED" && delay && Number.isSafeInteger(delay) && delay > 0 ? Math.min(delay, 3600) : undefined;
  return new ApiError(code === "TIMEOUT" ? 504 : code === "RATE_LIMITED" ? 429 : code === "REJECTED" || code === "NOT_SUPPORTED" ? 422 : 502,
    `COURIER_${code}`, code === "REJECTED" ? "The courier declined this request. Review the route or choose another service." :
      code === "NOT_SUPPORTED" ? "This courier capability does not cover the selected shipment." :
        "The courier could not return a verified result. Try again or choose another assigned service.", retry ? { retryAfter: retry } : undefined);
}

export async function callProvider<T>(call: (signal: AbortSignal) => Promise<T>, timeout: number) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new ProviderFault("TIMEOUT")); controller.abort(); }, timeout);
    });
    return await Promise.race([deadline, Promise.resolve().then(() => call(controller.signal))]);
  } finally { clearTimeout(timer); }
}
