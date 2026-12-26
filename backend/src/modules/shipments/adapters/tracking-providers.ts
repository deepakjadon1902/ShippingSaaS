import { z } from "zod";
import type { CourierEnvironment, TrackingStatus } from "../../../generated/prisma/enums.js";
import { TrackingFault, type ProviderAdapter } from "../providers.js";
import { courierJson, retryAfter } from "./http.js";
import { delhiveryTrackingRequest } from "./tracking-requests.js";
import { queryTrackCourier } from "./trackcourier.js";

const token = z.string().min(1).max(1000).regex(/^[\x21-\x7e]+$/);
const trackCourierSecrets = z.strictObject({ apiKey: token });
const delhiverySecrets = z.strictObject({ token });
const awb = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/);

const normal = (value: string) => value.trim().toLowerCase().replace(/[_.-]+/g, " ").replace(/\s+/g, " ");
const statuses: Readonly<Record<string, TrackingStatus>> = {
  delivered: "DELIVERED", "rto delivered": "RTO_DELIVERED", "rto completed": "RTO_DELIVERED",
  "out for delivery": "OUT_FOR_DELIVERY", "delivery attempted": "DELIVERY_ATTEMPTED", "attempted": "DELIVERY_ATTEMPTED",
  "in transit": "IN_TRANSIT", "in transit shipment": "IN_TRANSIT", picked: "PICKED_UP", "picked up": "PICKED_UP",
  manifested: "BOOKED", booked: "BOOKED", "ready to pick": "BOOKED", "return initiated": "RTO_INITIATED",
  "return in transit": "RTO_IN_TRANSIT", "rto in transit": "RTO_IN_TRANSIT", cancelled: "EXCEPTION", exception: "EXCEPTION",
  lost: "EXCEPTION", damaged: "EXCEPTION",
};

function normalize(value: string): TrackingStatus {
  const key = normal(value);
  return Object.entries(statuses).find(([candidate]) => key.includes(candidate))?.[1] ?? "UNKNOWN";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(record: Record<string, unknown> | undefined, ...keys: string[]) {
  for (const key of keys) if (typeof record?.[key] === "string" && record[key].trim()) return record[key] as string;
  return undefined;
}

function iso(value: string | undefined) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
}

function requestFailure(status: number, headers: Headers): TrackingFault {
  if (status === 401 || status === 403) return new TrackingFault("AUTHENTICATION");
  if (status === 429) return new TrackingFault("RATE_LIMITED", retryAfter(headers.get("retry-after")));
  return new TrackingFault(status >= 500 ? "TRANSIENT" : "PERMANENT");
}

/** TrackCourier is a platform-side normalized tracking source. The carrier slug is fixed by the adapter, never supplied by a tenant request. */
export function trackCourierTrackingAdapter(environment: CourierEnvironment,
  code: "trackcourier" | "india-post" | "shree-maruti" | "dtdc" | "blue-dart", courierSlug: string,
  transport: typeof fetch = fetch): ProviderAdapter {
  return {
    code, version: "trackcourier-v1", environment, credentialScope: "PLATFORM",
    validateCredentials: (value) => trackCourierSecrets.safeParse(value).success,
    normalizeTrackingStatus: normalize,
    async tracking(reference, context) {
      const credentials = trackCourierSecrets.safeParse(context.secrets);
      if (!credentials.success || context.providerCode !== code) throw new TrackingFault("AUTHENTICATION");
      const result = await queryTrackCourier({ courier: courierSlug, trackingNumber: reference.awb }, credentials.data.apiKey,
        context.signal, transport);
      const events: Array<Record<string, string>> = [];
      for (const checkpoint of result.Checkpoints ?? []) {
        const occurredAt = iso([checkpoint.Date, checkpoint.Time].filter(Boolean).join(" "));
        events.push({ code: checkpoint.CheckpointState ?? checkpoint.Activity ?? result.ShipmentState,
          ...(checkpoint.Activity && { description: checkpoint.Activity }), ...(checkpoint.Location && { location: checkpoint.Location }),
          ...(occurredAt && { occurredAt }) });
      }
      if (!events.length) events.push({ code: result.ShipmentState });
      return events;
    },
  };
}

const delhiveryEnvelope = z.object({ ShipmentData: z.array(z.object({ Shipment: z.record(z.string(), z.unknown()) })).max(5) });

/** Parses the account-scoped Delhivery B2C response and rejects a response for a different AWB. */
export function parseDelhiveryTracking(value: unknown, expectedAwb: string) {
  if (!awb.safeParse(expectedAwb).success) throw new TrackingFault("CONFIGURATION");
  const parsed = delhiveryEnvelope.safeParse(value);
  if (!parsed.success || !parsed.data.ShipmentData.length) throw new TrackingFault("INVALID_RESPONSE");
  const shipmentRow = parsed.data.ShipmentData[0];
  if (!shipmentRow) throw new TrackingFault("INVALID_RESPONSE");
  const shipment = shipmentRow.Shipment;
  const returnedAwb = text(shipment, "AWB", "awb", "Waybill", "waybill");
  if (!returnedAwb || returnedAwb !== expectedAwb) throw new TrackingFault("INVALID_RESPONSE");
  const events: Array<Record<string, string>> = [];
  const scans = Array.isArray(shipment.Scans) ? shipment.Scans : [];
  for (const scan of scans) {
    const detail = asRecord(scan)?.ScanDetail ? asRecord(asRecord(scan)?.ScanDetail) : asRecord(scan);
    const code = text(detail, "Scan", "Status", "Instructions");
    if (!code) continue;
    const occurredAt = iso(text(detail, "ScanDateTime", "StatusDateTime", "DateTime"));
    events.push({ code, ...(text(detail, "Instructions") && { description: text(detail, "Instructions") }),
      ...(text(detail, "ScannedLocation", "Location") && { location: text(detail, "ScannedLocation", "Location") }), ...(occurredAt && { occurredAt }) });
  }
  const current = asRecord(shipment.Status);
  const currentCode = text(current, "Status", "status", "Instructions") ?? text(shipment, "Status");
  if (currentCode && !events.some((event) => event.code === currentCode)) {
    const occurredAt = iso(text(current, "StatusDateTime", "DateTime"));
    events.push({ code: currentCode, ...(text(current, "Instructions") && { description: text(current, "Instructions") }),
      ...(text(current, "StatusLocation", "Location") && { location: text(current, "StatusLocation", "Location") }), ...(occurredAt && { occurredAt }) });
  }
  return events;
}

export function delhiveryTrackingAdapter(environment: CourierEnvironment, transport: typeof fetch = fetch): ProviderAdapter {
  return {
    code: "delhivery", version: "b2c-track-v1", environment,
    validateCredentials: (value) => delhiverySecrets.safeParse(value).success,
    normalizeTrackingStatus: normalize,
    async tracking(reference, context) {
      const credentials = delhiverySecrets.safeParse(context.secrets);
      if (!credentials.success || context.environment !== environment) throw new TrackingFault("AUTHENTICATION");
      let response: Response;
      try { response = await transport(delhiveryTrackingRequest(environment, reference.awb, credentials.data.token, context.signal)); }
      catch (error) { if (error instanceof TrackingFault) throw error; throw new TrackingFault("TRANSIENT"); }
      if (!response.ok) { await response.body?.cancel().catch(() => {}); throw requestFailure(response.status, response.headers); }
      const body = await courierJson(response).catch(() => { throw new TrackingFault("INVALID_RESPONSE"); });
      return parseDelhiveryTracking(body, reference.awb);
    },
  };
}
