import { strict as assert } from "node:assert";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { test } from "node:test";
import pino from "pino";
import { parseShadowfaxForwardBooking, shadowfaxForward } from "../src/modules/shipments/adapters/shadowfax.js";
import { normalizeTrackCourierStatus, queryTrackCourier, readTrackCourierCallback } from "../src/modules/shipments/adapters/trackcourier.js";
import { blueDartTrackingRequest, delhiveryTrackingRequest } from "../src/modules/shipments/adapters/tracking-requests.js";
import { CredentialVault, verifyCapability, type CourierRuntime } from "../src/modules/shipments/credentials.js";
import { capabilityEvidence, evidenceKinds } from "../src/modules/shipments/evidence.js";
import { callProvider, providerCode, ProviderRegistry, readProviderError, TrackingFault, type Assumptions, type CallContext } from "../src/modules/shipments/providers.js";
import { courierCall } from "../src/modules/shipments/telemetry.js";
import { prepareEvents } from "../src/modules/tracking/events.js";

const token = "phase15-synthetic-token";
const id = randomUUID();
const context: CallContext = { secrets: { token }, environment: "SANDBOX", signal: new AbortController().signal, requestId: id, reference: id };
const sample: Assumptions = { pickupPin: "110001", destinationPin: "560001", weightKg: "1.250", lengthCm: "10", widthCm: "10", heightCm: "10",
  packageCount: 1, paymentMode: "PREPAID", codAmount: null, declaredValue: "100.00", currency: "INR" };
const reference = { awb: "SFSYNTHETIC01", providerRef: "SYNTHETIC-ORDER" };
const parcel = { courier: "dtdc", trackingNumber: "SYNTHETIC-15" };
const noNetwork: typeof fetch = async () => { assert.fail("This test must not contact a courier"); };

test("the eight catalog providers expose independent evidence with live access disabled", () => {
  const codes = ["delhivery", "dtdc", "shree-maruti", "ekart", "shadowfax", "blue-dart", "india-post", "trackcourier"];
  for (const code of codes) {
    const matrix = capabilityEvidence(code);
    assert.equal(matrix.length, evidenceKinds.length);
    assert.ok(matrix.every((entry) => !entry.liveEnabled && !entry.liveAccountVerified));
    for (const entry of matrix.filter((item) => item.documented)) assert.equal(new URL(entry.source!).protocol, "https:");
  }
  assert.equal(capabilityEvidence("shadowfax").find((entry) => entry.kind === "TRACKING")?.reason, "SANDBOX_REQUIRED");
  assert.equal(capabilityEvidence("trackcourier").find((entry) => entry.kind === "TRACKING")?.implementation, "ADAPTER");
  assert.equal(capabilityEvidence("trackcourier").find((entry) => entry.kind === "TRACKING")?.sandboxVerified, true);
  assert.deepEqual(capabilityEvidence("toString"), []);
});

test("fixture registration and database flags cannot authorize catalog or live operations", () => {
  const draft = shadowfaxForward("SANDBOX", noNetwork);
  const live = { ...draft, code: "fixture-only", environment: "LIVE" as const };
  const fixture = { ...draft, code: "fixture-only" };
  const registry = ProviderRegistry.forFixtures([draft, live, fixture]);
  const runtime: CourierRuntime = { registry, environment: "SANDBOX", timeoutMs: 100 };
  const proof = { kind: "TRACKING" as const, enabled: true, reference: "simulated", verifiedAt: new Date(0) };
  assert.equal(verifyCapability(runtime, "shadowfax", [proof], "TRACKING"), undefined);
  assert.deepEqual(registry.trackingCodes("LIVE"), []);
  assert.equal(registry.get(live.code, "LIVE"), undefined);
  assert.equal(new ProviderRegistry([fixture]).get(fixture.code, "SANDBOX"), undefined);
  assert.equal(verifyCapability(runtime, fixture.code, [proof], "TRACKING"), fixture);
  assert.equal(verifyCapability(runtime, fixture.code, [proof], "RATES"), undefined);
  assert.equal(verifyCapability(runtime, fixture.code, [{ ...proof, verifiedAt: new Date(Date.now() + 60_000) }], "TRACKING"), undefined);
});

test("Delhivery's documented tracking request uses the correct environment and token authentication", () => {
  const sandbox = delhiveryTrackingRequest("SANDBOX", "PARCEL-15", token, context.signal);
  const live = delhiveryTrackingRequest("LIVE", "PARCEL-15", token, context.signal);
  assert.equal(new URL(sandbox.url).origin, "https://staging-express.delhivery.com");
  assert.equal(new URL(live.url).origin, "https://track.delhivery.com");
  assert.equal(new URL(sandbox.url).pathname, "/api/v1/packages/json/");
  assert.equal(new URL(sandbox.url).searchParams.get("waybill"), "PARCEL-15");
  assert.equal(sandbox.headers.get("authorization"), `Token ${token}`);
  assert.equal(sandbox.redirect, "error");
  assert.ok(!sandbox.url.includes(token));
  assert.throws(() => delhiveryTrackingRequest("LIVE", "PARCEL-15", "", context.signal), /AUTHENTICATION/);
  assert.throws(() => delhiveryTrackingRequest("LIVE", "bad/path", token, context.signal), /CONFIGURATION/);
});

test("Blue Dart's documented tracking request uses the JWT gateway and encodes its license parameter", () => {
  const credentials = { loginId: "synthetic-account", licenseKey: "synthetic&quality=0", jwt: token };
  const request = blueDartTrackingRequest("PARCEL-15", credentials, context.signal);
  const url = new URL(request.url);
  assert.equal(`${url.origin}${url.pathname}`, "https://apigateway.bluedart.com/in/transportation/tracking/v1");
  assert.equal(request.headers.get("JWTToken"), token);
  assert.equal(request.redirect, "error");
  assert.deepEqual(Object.fromEntries(url.searchParams), { handler: "tnt", action: "custawbquery", loginid: credentials.loginId,
    awb: "awb", numbers: "PARCEL-15", format: "xml", lickey: credentials.licenseKey, verno: "1", scan: "1" });
  assert.throws(() => blueDartTrackingRequest("PARCEL-15", { ...credentials, jwt: "\r\nInvalid" }, context.signal), /AUTHENTICATION/);
  assert.throws(() => blueDartTrackingRequest("PARCEL-15", { loginId: credentials.loginId }, context.signal), /AUTHENTICATION/);
});

test("Shadowfax forward rate uses the documented token, payload and tax fields", async () => {
  const adapter = shadowfaxForward("SANDBOX", async (input, init) => {
    assert.equal(String(input), "https://dale.staging.shadowfax.in/api/v1/clients/rate_calculator/");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(init.signal, context.signal);
    assert.equal(new Headers(init.headers).get("authorization"), `Token ${token}`);
    assert.deepEqual(JSON.parse(String(init.body)), { origin_pincode: 110001, destination_pincode: 560001, weight: 1.25, service: "forward" });
    return Response.json({ message: "Success", zone: "A", shipping_rate: "68.39", gst: "12.31", future_field: "ignored" });
  });
  assert.equal(adapter.validateCredentials({ token }), true);
  assert.equal(adapter.validateCredentials({ token: `${token}\n` }), false);
  assert.equal(adapter.validateCredentials({ token, extra: "unexpected" }), false);
  assert.deepEqual(await adapter.rate(sample, context), { amount: "80.70", currency: "INR", serviceCode: "forward", serviceName: "Shadowfax Forward", estimated: true });
  await assert.rejects(shadowfaxForward("SANDBOX", noNetwork).rate({ ...sample, paymentMode: "COD" }, context), /NOT_SUPPORTED/);
  await assert.rejects(shadowfaxForward("SANDBOX", noNetwork).rate(sample, { ...context, secrets: {} }), /AUTHORIZATION/);
});

test("Shadowfax missing rates, malformed amounts, provider errors and retry hints have distinct results", async () => {
  const getRate = (response: Response) => shadowfaxForward("SANDBOX", async () => response).rate(sample, context);
  await assert.rejects(getRate(Response.json({ message: "Rate not available for this origin and destination", zone: null, shipping_rate: null, gst: null })), /REJECTED/);
  await assert.rejects(getRate(Response.json({ message: "Success", zone: "A", shipping_rate: "-2.10", gst: "NaN" })), (error) => providerCode(error) === "INVALID_RESPONSE");
  await assert.rejects(getRate(Response.json({ message: token }, { status: 401 })), /AUTHORIZATION/);
  await assert.rejects(getRate(Response.json({}, { status: 503 })), /UNAVAILABLE/);
  await assert.rejects(getRate(Response.json({}, { status: 429, headers: { "Retry-After": "75" } })), (error) => {
    const mapped = readProviderError(error);
    assert.equal(mapped.status, 429);
    assert.equal(mapped.code, "COURIER_RATE_LIMITED");
    return true;
  });
  await assert.rejects(getRate(new Response(`"${"a".repeat(256 * 1024)}"`, { headers: { "Content-Type": "application/json" } })), /INVALID_RESPONSE/);
});

test("Shadowfax booking contract requires request correlation and holds duplicate and ambiguous failures for review", () => {
  const body = { message: "Success", data: { id: 91, client_order_id: id, awb_number: reference.awb, customer_payload: token } };
  assert.deepEqual(parseShadowfaxForwardBooking(body, id), { state: "CONFIRMED", reference: id, awb: reference.awb });
  assert.throws(() => parseShadowfaxForwardBooking(body, randomUUID()), /INVALID_RESPONSE/);
  assert.throws(() => parseShadowfaxForwardBooking({ message: "Success", data: { ...body.data, awb_number: "" } }, id));
  const duplicate = { message: "Failure", AWB: reference.awb, errors: "Duplicate order" };
  assert.deepEqual(parseShadowfaxForwardBooking(duplicate, id), { state: "UNCERTAIN", code: "OPERATOR_REVIEW" });
  assert.deepEqual(parseShadowfaxForwardBooking({ message: "Failure", errors: token }, id), { state: "UNCERTAIN", code: "OPERATOR_REVIEW" });
});

test("Shadowfax tracking normalizes documented status codes and binds every event to the requested AWB", async () => {
  const events = ["ofd", "picked", "rto_d", "new_provider_state"].map((status_id) => ({ awb_number: reference.awb, status_id,
    created: "2026-07-09T10:30:00+05:30", location: `Hub ${token}`, remarks: "unnecessary private detail" }));
  const adapter = shadowfaxForward("SANDBOX", async (url, request) => {
    assert.equal(String(url), `https://dale.staging.shadowfax.in/api/v4/clients/orders/${reference.awb}/track/`);
    assert.equal(request?.method, "GET");
    assert.equal(new Headers(request?.headers).get("Authorization"), `Token ${token}`);
    return Response.json({ message: "Success", order_details: { awb_number: reference.awb, delivery_details: { name: "unused" } }, tracking_details: events });
  });
  const normalized = prepareEvents(await adapter.tracking(reference, context), adapter, context.secrets);
  assert.deepEqual(normalized.map((event) => event.status), ["OUT_FOR_DELIVERY", "PICKED_UP", "RTO_DELIVERED", "UNKNOWN"]);
  assert.ok(normalized.every((event) => event.location === null && event.description === null));
  assert.equal(normalized[0]?.occurredAt, "2026-07-09T05:00:00.000Z");
  events[0]!.awb_number = "OTHERPARCEL01";
  await assert.rejects(adapter.tracking(reference, context), /INVALID_RESPONSE/);
  await assert.rejects(shadowfaxForward("SANDBOX", noNetwork).tracking({ ...reference, awb: "bad/path" }, context), /CONFIGURATION/);
});

test("tracking transport failures and timeouts are sanitized with no automatic transport replay", async () => {
  let attempts = 0;
  let observed: AbortSignal | undefined;
  const adapter = shadowfaxForward("SANDBOX", async (_url, init) => {
    attempts++;
    observed = init?.signal ?? undefined;
    return new Promise((_resolve, reject) => observed?.addEventListener("abort", () => reject(new Error(token)), { once: true }));
  });
  await assert.rejects(callProvider((signal) => adapter.tracking(reference, { ...context, signal }), 40), /TIMEOUT/);
  assert.equal(attempts, 1);
  assert.equal(observed?.aborted, true);
  await assert.rejects(shadowfaxForward("SANDBOX", async () => { throw new Error(token); }).tracking(reference, context),
    (error) => error instanceof TrackingFault && error.code === "TRANSIENT" && !error.message.includes(token));
});

test("TrackCourier polling applies API-key authentication, validates the response and classifies provider errors", async () => {
  const data = await queryTrackCourier(parcel, token, context.signal, async (url, init) => {
    assert.equal(String(url), "https://api.trackcourier.io/v1/track?courier=dtdc&tracking_number=SYNTHETIC-15");
    assert.equal(new Headers(init?.headers).get("X-API-Key"), token);
    assert.equal(init?.redirect, "error");
    return Response.json({ success: true, data: { ShipmentState: "intransit", Checkpoints: null, ExtraFutureField: true } });
  });
  assert.deepEqual(data, { ShipmentState: "intransit", Checkpoints: null });
  assert.equal(normalizeTrackCourierStatus(data.ShipmentState), "IN_TRANSIT");
  assert.equal(normalizeTrackCourierStatus("returned"), "RTO_DELIVERED");
  assert.equal(normalizeTrackCourierStatus("pending"), "UNKNOWN");
  await assert.rejects(queryTrackCourier(parcel, "", context.signal, noNetwork), /AUTHENTICATION/);
  const response = (status: number, error: string) => queryTrackCourier(parcel, token, context.signal,
    async () => Response.json({ error: { code: error, message: token } }, { status, headers: { "Retry-After": "120" } }));
  await assert.rejects(response(401, "INVALID_API_KEY"), /AUTHENTICATION/);
  await assert.rejects(response(402, "QUOTA_EXCEEDED"), /CONFIGURATION/);
  await assert.rejects(response(404, "SERVICE_ERROR"), /TRANSIENT/);
  await assert.rejects(response(429, "RATE_LIMITED"), { code: "RATE_LIMITED", retryAfterSeconds: 120 });
  await assert.rejects(queryTrackCourier(parcel, token, context.signal, async () => Response.json({ success: true })), /INVALID_RESPONSE/);
});

test("TrackCourier verifies signed v2 bytes before parsing and rejects another carrier or parcel binding", () => {
  const sign = (bytes: Uint8Array) => `sha256=${createHmac("sha256", token).update(bytes).digest("hex")}`;
  const delivery = { event: "tracking.delivered", enqueued_at: "2026-07-09T10:30:00Z",
    data: { courier: parcel.courier, tracking_number: parcel.trackingNumber, status: "delivered", checkpoints: null } };
  const bytes = Buffer.from(JSON.stringify(delivery));
  const signature = sign(bytes);
  assert.deepEqual(readTrackCourierCallback(bytes, signature, token, parcel), delivery);
  assert.deepEqual(readTrackCourierCallback(bytes, signature, token, parcel), delivery);
  assert.throws(() => readTrackCourierCallback(Buffer.concat([bytes, Buffer.from(" ")]), signature, token, parcel), /AUTHENTICATION/);
  assert.throws(() => readTrackCourierCallback(bytes, [signature, signature], token, parcel), /AUTHENTICATION/);
  assert.throws(() => readTrackCourierCallback(bytes, signature, token, { ...parcel, courier: "ekart" }), /INVALID_RESPONSE/);
  const malformed = Buffer.from("{");
  assert.throws(() => readTrackCourierCallback(malformed, sign(malformed), token, parcel), /INVALID_RESPONSE/);
});

test("structured courier telemetry contains outcome, elapsed time and correlation without provider payloads or errors", async () => {
  const lines: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, next) { lines.push(String(chunk)); next(); } }));
  const adapter = shadowfaxForward("SANDBOX", noNetwork);
  const runtime: CourierRuntime = { logger, registry: new ProviderRegistry(), environment: "SANDBOX", timeoutMs: 100 };
  const result = await courierCall(runtime, adapter, "TRACKING", id, async () => ({ privateValue: token }));
  assert.equal(result.privateValue, token);
  await assert.rejects(courierCall(runtime, adapter, "TRACKING", token, async () => { throw new Error(token); }));
  assert.ok(!lines.join("").includes(token));
  const [success, failure] = lines.map((line) => JSON.parse(line));
  assert.equal(success.requestId, id);
  assert.equal(success.outcome, "SUCCESS");
  assert.ok(success.elapsedMs >= 0);
  assert.equal(failure.requestId, undefined);
  assert.equal(failure.code, "UNAVAILABLE");
});

test("the credential vault binds ciphertext to tenant, provider and environment across key rotation", () => {
  const previous = { id: "previous", key: randomBytes(32) };
  const binding = { id, tenantId: randomUUID(), providerId: randomUUID(), environment: "SANDBOX" as const };
  const oldVault = new CredentialVault(previous.id, previous.key);
  const sealed = { ...binding, keyId: previous.id, ciphertext: oldVault.seal(binding, { token }) };
  const current = new CredentialVault("current", randomBytes(32), previous);
  assert.notEqual(oldVault.seal(binding, { token }), sealed.ciphertext);
  assert.deepEqual(current.open(sealed), { token });
  assert.throws(() => current.open({ ...sealed, providerId: randomUUID() }), /unavailable/);
  assert.throws(() => current.open({ ...sealed, environment: "LIVE" }), /unavailable/);
  assert.throws(() => current.open({ ...sealed, tenantId: randomUUID() }), /unavailable/);
  assert.throws(() => new CredentialVault("current", randomBytes(32)).open(sealed), /unavailable/);
});
