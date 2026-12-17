import { z } from "zod";
import type { CourierEnvironment, TrackingStatus } from "../../../generated/prisma/enums.js";
import { assumptionsSchema, bookingResult, ProviderFault, TrackingFault, type CallContext, type ProviderAdapter } from "../providers.js";
import { courierJson, retryAfter } from "./http.js";

const hosts = { SANDBOX: "https://dale.staging.shadowfax.in", LIVE: "https://dale.shadowfax.in" };
const credentials = z.strictObject({ token: z.string().max(256).regex(/^[\x21-\x7e]+$/) });
const awb = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/);
const amount = z.string().regex(/^(?:0|[1-9]\d{0,8})\.\d{2}$/);
const rateReply = z.object({ message: z.literal("Success"), zone: z.string().min(1), shipping_rate: amount, gst: amount });
const noRate = z.object({ message: z.literal("Rate not available for this origin and destination"), zone: z.null(), shipping_rate: z.null(), gst: z.null() });
const trackReply = z.object({ message: z.literal("Success"), order_details: z.object({ awb_number: awb }), tracking_details: z.array(z.object({
  awb_number: awb, status_id: z.string().min(1).max(64), created: z.iso.datetime({ offset: true }),
  location: z.string().nullish(),
})).max(100) });
const bookingReply = z.discriminatedUnion("message", [
  z.object({ message: z.literal("Success"), data: z.object({ id: z.number().int().positive(), client_order_id: z.string(), awb_number: awb }) }),
  z.object({ message: z.literal("Failure") }),
]);

export function parseShadowfaxForwardBooking(value: unknown, originalReference: string): z.infer<typeof bookingResult> {
  const reply = bookingReply.parse(value);
  // Failure also carries duplicate responses. A string or an AWB in a failure is insufficient confirmation.
  if (reply.message === "Failure") return { state: "UNCERTAIN", code: "OPERATOR_REVIEW" };
  if (reply.data.client_order_id !== originalReference) throw new ProviderFault("INVALID_RESPONSE");
  return bookingResult.parse({ state: "CONFIRMED", reference: originalReference, awb: reply.data.awb_number });
}

const states: Readonly<Record<string, TrackingStatus>> = {
  new: "BOOKED", picked: "PICKED_UP", recd_at_rev_hub: "IN_TRANSIT", recd_at_fwd_hub: "IN_TRANSIT", recd_at_fwd_dc: "IN_TRANSIT",
  ofd: "OUT_FOR_DELIVERY", delivered: "DELIVERED", cid: "EXCEPTION", nc: "EXCEPTION", na: "EXCEPTION", on_hold: "EXCEPTION",
  ewb_on_hold: "EXCEPTION", qc_failed: "EXCEPTION", lost: "EXCEPTION", rts: "RTO_INITIATED", rto: "RTO_INITIATED",
  rts_in_process: "RTO_IN_TRANSIT", rts_d: "RTO_DELIVERED", rto_d: "RTO_DELIVERED", rts_nd: "EXCEPTION", rto_nd: "EXCEPTION",
};

type ForwardAdapter = ProviderAdapter & Required<Pick<ProviderAdapter, "rate" | "tracking" | "normalizeTrackingStatus">>;

export function shadowfaxForward(environment: CourierEnvironment, transport: typeof fetch = fetch): ForwardAdapter {
  function request(path: string, context: CallContext, body?: object) {
    const credential = credentials.safeParse(context.secrets);
    if (!credential.success || context.environment !== environment) throw new ProviderFault("AUTHORIZATION");
    return transport(`${hosts[environment]}${path}`, { method: body ? "POST" : "GET", signal: context.signal, redirect: "error",
      headers: { Authorization: `Token ${credential.data.token}`, Accept: "application/json", ...(body && { "Content-Type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }) });
  }

  return {
    code: "shadowfax", version: "forward-token-v1", environment,
    validateCredentials: (value) => credentials.safeParse(value).success,
    normalizeTrackingStatus: (code) => Object.hasOwn(states, code) ? states[code] : undefined,
    async rate(input, context) {
      const valid = assumptionsSchema.safeParse(input);
      if (!valid.success || input.paymentMode !== "PREPAID") throw new ProviderFault("NOT_SUPPORTED");
      const response = await request("/api/v1/clients/rate_calculator/", context, {
        origin_pincode: Number(input.pickupPin), destination_pincode: Number(input.destinationPin), weight: Number(input.weightKg), service: "forward",
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new ProviderFault("AUTHORIZATION");
        if (response.status === 429) throw new ProviderFault("RATE_LIMITED", retryAfter(response.headers.get("retry-after")));
        throw new ProviderFault(response.status === 400 ? "REJECTED" : "UNAVAILABLE");
      }
      const body = await courierJson(response);
      if (noRate.safeParse(body).success) throw new ProviderFault("REJECTED");
      const quote = rateReply.parse(body);
      const cents = Number(quote.shipping_rate.replace(".", "")) + Number(quote.gst.replace(".", ""));
      return { amount: (cents / 100).toFixed(2), currency: "INR", serviceCode: "forward", serviceName: "Shadowfax Forward", estimated: true };
    },
    async tracking(reference, context) {
      const number = awb.safeParse(reference.awb);
      if (!number.success) throw new TrackingFault("CONFIGURATION");
      let response: Response;
      try { response = await request(`/api/v4/clients/orders/${number.data}/track/`, context); }
      catch (error) { throw new TrackingFault(error instanceof ProviderFault ? "AUTHENTICATION" : "TRANSIENT"); }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new TrackingFault("AUTHENTICATION");
        if (response.status === 429) throw new TrackingFault("RATE_LIMITED", retryAfter(response.headers.get("retry-after")));
        throw new TrackingFault(response.status >= 500 ? "TRANSIENT" : "PERMANENT");
      }
      try {
        const value = trackReply.parse(await courierJson(response));
        if (value.order_details.awb_number !== number.data || value.tracking_details.some((event) => event.awb_number !== number.data)) {
          throw new TrackingFault("INVALID_RESPONSE");
        }
        return value.tracking_details.map((event) => ({ code: event.status_id, occurredAt: event.created,
          ...(event.location && { location: event.location.slice(0, 120) }) }));
      } catch { throw new TrackingFault("INVALID_RESPONSE"); }
    },
  };
}
