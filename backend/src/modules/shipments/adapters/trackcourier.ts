import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { TrackingStatus } from "../../../generated/prisma/enums.js";
import { TrackingFault } from "../providers.js";
import { courierJson, retryAfter } from "./http.js";

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const number = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/);
const key = z.string().max(256).regex(/^[\x21-\x7e]+$/);
const state = z.string().min(1).max(64);
const field = z.string().max(1000).nullish();
const consignment = z.object({ courier: slug, trackingNumber: number });
const poll = z.object({ success: z.literal(true), data: z.object({ ShipmentState: state,
  Checkpoints: z.array(z.object({ Activity: field, CheckpointState: state, Date: field, Time: field, Location: field })).max(100).nullable(),
}) });
const callback = z.object({ event: z.enum(["tracking.updated", "tracking.in_transit", "tracking.out_for_delivery", "tracking.delivered", "tracking.exception"]),
  enqueued_at: z.iso.datetime({ offset: true }), data: z.object({ courier: slug, tracking_number: number, status: state,
    checkpoints: z.array(z.object({ activity: field, checkpoint_state: state, date: field, time: field, location: field })).max(100).nullable(),
  }) });
const documentedError = z.object({ error: z.object({ code: z.string() }) });
type Consignment = z.input<typeof consignment>;

const statuses: Readonly<Record<string, TrackingStatus>> = {
  inforeceived: "BOOKED", info_received: "BOOKED", intransit: "IN_TRANSIT", in_transit: "IN_TRANSIT",
  outfordelivery: "OUT_FOR_DELIVERY", out_for_delivery: "OUT_FOR_DELIVERY", attemptfail: "DELIVERY_ATTEMPTED",
  attempt_failed: "DELIVERY_ATTEMPTED", delivered: "DELIVERED", exception: "EXCEPTION", cancelled: "EXCEPTION", returned: "RTO_DELIVERED",
};

export function normalizeTrackCourierStatus(code: string) {
  return Object.hasOwn(statuses, code) ? statuses[code] : "UNKNOWN";
}

// These components are offline contract building blocks. The tracking source needs a separate authorized shipment binding.
export async function queryTrackCourier(input: Consignment, apiKey: string, signal: AbortSignal, transport: typeof fetch) {
  const reference = consignment.safeParse(input);
  if (!reference.success) throw new TrackingFault("CONFIGURATION");
  if (!key.safeParse(apiKey).success) throw new TrackingFault("AUTHENTICATION");
  const url = new URL("https://api.trackcourier.io/v1/track");
  url.search = new URLSearchParams({ courier: reference.data.courier, tracking_number: reference.data.trackingNumber }).toString();
  let response: Response;
  try { response = await transport(url, { method: "GET", redirect: "error", signal, headers: { "X-API-Key": apiKey, Accept: "application/json" } }); }
  catch { throw new TrackingFault("TRANSIENT"); }
  if (response.status === 429 || response.status === 401) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) throw new TrackingFault("AUTHENTICATION");
    throw new TrackingFault("RATE_LIMITED", retryAfter(response.headers.get("retry-after")));
  }
  const body = await courierJson(response).catch(() => { throw new TrackingFault(response.status >= 500 ? "TRANSIENT" : "INVALID_RESPONSE"); });
  if (!response.ok) {
    const code = documentedError.safeParse(body).data?.error.code;
    if (code === "TIMEOUT" || code === "SERVICE_ERROR" || response.status >= 500) throw new TrackingFault("TRANSIENT");
    if (response.status === 402) throw new TrackingFault("CONFIGURATION");
    throw new TrackingFault("PERMANENT");
  }
  const tracking = poll.safeParse(body);
  if (!tracking.success) throw new TrackingFault("INVALID_RESPONSE");
  return tracking.data.data;
}

export function readTrackCourierCallback(bytes: Uint8Array, signature: unknown, secret: string, expected: Consignment) {
  if (!secret || typeof signature !== "string" || !/^sha256=[0-9a-f]{64}$/.test(signature) || !bytes.length || bytes.length > 32 * 1024) {
    throw new TrackingFault("AUTHENTICATION");
  }
  const mac = createHmac("sha256", secret).update(bytes).digest();
  if (!timingSafeEqual(mac, Buffer.from(signature.slice(7), "hex"))) throw new TrackingFault("AUTHENTICATION");
  const reference = consignment.safeParse(expected);
  if (!reference.success) throw new TrackingFault("CONFIGURATION");
  try {
    const delivery = callback.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (delivery.data.courier !== reference.data.courier || delivery.data.tracking_number !== reference.data.trackingNumber ||
      delivery.data.courier.startsWith("synthetic-test-")) throw new TrackingFault("INVALID_RESPONSE");
    return delivery;
  } catch { throw new TrackingFault("INVALID_RESPONSE"); }
}
