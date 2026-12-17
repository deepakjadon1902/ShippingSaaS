import { z } from "zod";
import type { CourierEnvironment } from "../../../generated/prisma/enums.js";
import { TrackingFault } from "../providers.js";

const headerValue = z.string().max(1000).regex(/^[\x21-\x7e]+$/);
const waybill = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/);
const delhiveryHosts = { SANDBOX: "https://staging-express.delhivery.com", LIVE: "https://track.delhivery.com" };
const blueDartCredentials = z.strictObject({ loginId: headerValue, licenseKey: headerValue, jwt: headerValue });

// These contracts stop at request construction until the account-specific responses are available.
export function delhiveryTrackingRequest(environment: CourierEnvironment, awb: string, token: string, signal: AbortSignal) {
  if (!headerValue.safeParse(token).success) throw new TrackingFault("AUTHENTICATION");
  if (!waybill.safeParse(awb).success) throw new TrackingFault("CONFIGURATION");
  const url = new URL("/api/v1/packages/json/", delhiveryHosts[environment]);
  url.search = new URLSearchParams({ waybill: awb, ref_ids: "" }).toString();
  return new Request(url, { method: "GET", redirect: "error", signal, headers: { Authorization: `Token ${token}`,
    Accept: "application/json", "Content-Type": "application/json" } });
}

export function blueDartTrackingRequest(awb: string, secrets: unknown, signal: AbortSignal) {
  const result = blueDartCredentials.safeParse(secrets);
  if (!result.success) throw new TrackingFault("AUTHENTICATION");
  if (!waybill.safeParse(awb).success) throw new TrackingFault("CONFIGURATION");
  const { loginId, licenseKey, jwt } = result.data;
  const url = new URL("https://apigateway.bluedart.com/in/transportation/tracking/v1");
  url.search = new URLSearchParams({ handler: "tnt", action: "custawbquery", loginid: loginId, awb: "awb", numbers: awb,
    format: "xml", lickey: licenseKey, verno: "1", scan: "1" }).toString();
  return new Request(url, { method: "GET", redirect: "error", signal, headers: { JWTToken: jwt, Accept: "application/xml" } });
}
