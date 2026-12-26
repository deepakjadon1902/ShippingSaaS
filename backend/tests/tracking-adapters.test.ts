import assert from "node:assert/strict";
import test from "node:test";
import { delhiveryTrackingAdapter, parseDelhiveryTracking, trackCourierTrackingAdapter } from "../src/modules/shipments/adapters/tracking-providers.js";
import { courierRegistry } from "../src/modules/shipments/registry.js";

const context = (secrets: Record<string, string>, providerCode: string) => ({
  secrets, environment: "SANDBOX" as const, requestId: "request-1", reference: "awb-1", providerCode,
  signal: new AbortController().signal,
});

test("TrackCourier adapter binds the configured carrier slug and normalizes checkpoints", async () => {
  let request: Request | undefined;
  const adapter = trackCourierTrackingAdapter("SANDBOX", "india-post", "india-post", async (input, init) => {
    request = new Request(input, init);
    return new Response(JSON.stringify({ success: true, data: { ShipmentState: "InTransit", Checkpoints: [{
      Activity: "Arrived at hub", CheckpointState: "InTransit", Date: "2026-12-25", Time: "10:15:00", Location: "Agra",
    }] } }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const result = await adapter.tracking!({ awb: "AB12345", providerRef: "ref-1" }, context({ apiKey: "platform-key" }, "india-post")) as Array<Record<string, string>>;
  assert.equal(new URL(request!.url).searchParams.get("courier"), "india-post");
  assert.equal(request!.headers.get("X-API-Key"), "platform-key");
  assert.equal(result[0]?.code, "InTransit");
  assert.equal(result[0]?.location, "Agra");
});

test("Delhivery parser rejects a response for a different waybill", () => {
  assert.throws(() => parseDelhiveryTracking({ ShipmentData: [{ Shipment: { AWB: "OTHER" } }] }, "AB12345"), /INVALID_RESPONSE/);
});

test("Delhivery adapter keeps the token tenant-scoped and parses scans", async () => {
  let request: Request | undefined;
  const adapter = delhiveryTrackingAdapter("SANDBOX", async (input, init) => {
    request = new Request(input, init);
    return new Response(JSON.stringify({ ShipmentData: [{ Shipment: { AWB: "AB12345", Status: {
      Status: "In Transit", StatusDateTime: "2026-12-25T10:15:00+05:30", StatusLocation: "Agra",
    }, Scans: [{ ScanDetail: { Scan: "Picked Up", ScanDateTime: "2026-12-24T10:15:00+05:30", ScannedLocation: "Delhi" } }] } }] }),
      { status: 200, headers: { "content-type": "application/json" } });
  });
  const result = await adapter.tracking!({ awb: "AB12345", providerRef: "ref-1" }, context({ token: "tenant-token" }, "delhivery")) as Array<Record<string, string>>;
  assert.equal(request!.headers.get("Authorization"), "Token tenant-token");
  assert.equal(result.length, 2);
  assert.equal(result[1]?.code, "In Transit");
});

test("production registry does not enable live carrier calls without explicit live evidence", () => {
  const configured = courierRegistry("LIVE", { TRACKCOURIER_API_KEY: "platform-key" });
  assert.equal(configured.registry.get("india-post", "LIVE"), undefined);
  assert.equal(configured.registry.get("delhivery", "LIVE"), undefined);
  const sandbox = courierRegistry("SANDBOX", { TRACKCOURIER_API_KEY: "platform-key" });
  assert.equal(sandbox.registry.get("india-post", "SANDBOX")?.credentialScope, "PLATFORM");
  assert.equal(sandbox.registry.get("dtdc", "SANDBOX")?.credentialScope, "PLATFORM");
  assert.equal(sandbox.platformSecrets.get("india-post")?.apiKey, "platform-key");
});
