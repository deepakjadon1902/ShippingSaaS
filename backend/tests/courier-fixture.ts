import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { CourierCapabilityKind, TrackingStatus } from "../src/generated/prisma/enums.js";
import { createOrder } from "../src/modules/orders/orders.js";
import { orderInput } from "../src/modules/orders/validation.js";
import { CredentialVault, credentialSlot, type CourierRuntime } from "../src/modules/shipments/credentials.js";
import { ProviderFault, ProviderRegistry, type ProviderAdapter } from "../src/modules/shipments/providers.js";
import { orderFixture } from "./order-fixture.js";

export const fixtureSecret = "courier-fixture-not-a-provider-key";
export const browserCodes = ["phase8-browser-courier", "phase8-browser-timeout"] as const;
export const trackingBrowserCodes = ["phase9-browser-tracking", "phase9-browser-unverified"] as const;
export const signTrackingFixture = (body: string | Uint8Array) => createHmac("sha256", fixtureSecret).update(body).digest("hex");
const fixtureStatuses: Record<string, TrackingStatus> = {
  MOVE: "IN_TRANSIT", PICK: "PICKED_UP", OUT: "OUT_FOR_DELIVERY", MISS: "DELIVERY_ATTEMPTED", DONE: "DELIVERED",
  HOLD: "EXCEPTION", RETURN: "RTO_INITIATED", BACK: "RTO_DELIVERED",
};
export function createCourierFixture(codes: readonly string[] = browserCodes, tracked: readonly string[] = []) {
  const counts = { booking: 0, lookup: 0, tracking: 0, pickup: 0, cancellation: 0 };
  const recovery = new Map<string, { awb: string; reference: string }>();
  const tracking = new Map<string, unknown>();
  const vault = new CredentialVault("fixture", createHash("sha256").update("Deterministic loopback vault").digest());
  const adapters = codes.map((code): ProviderAdapter => ({
    code, version: "fixture-v1", environment: "SANDBOX", validateCredentials: (values) => values.token === fixtureSecret,
    requiresQuote: true, requiresServiceability: true,
    async serviceability() { return { available: true, limitations: ["Domestic fixture service"] }; },
    async rate() {
      if (code.includes("broken")) throw new Error(fixtureSecret);
      return { amount: "74.25", currency: "INR", serviceCode: "fixture-standard", serviceName: "Contract fixture", estimated: false,
        providerQuoteRef: "fixture-quote", expiresAt: new Date(Date.now() + 8 * 60_000).toISOString() };
    },
    async book(input, context) {
      counts.booking++;
      if (input.snapshot.merchantNumber.includes("FIXTURE-REJECTED")) return { state: "FAILED", code: "REJECTED" };
      if (input.snapshot.merchantNumber.includes("FIXTURE-AMBIGUOUS")) return { state: "FAILED", code: "TIMEOUT" };
      if (input.snapshot.merchantNumber.includes("FIXTURE-PENDING")) return { state: "PENDING", reference: `fixture-${context.reference}` };
      if (code.includes("timeout") || input.snapshot.merchantNumber.includes("TIMEOUT")) {
        return new Promise((_resolve, reject) => context.signal.addEventListener("abort", () => reject(new ProviderFault("TIMEOUT")), { once: true }));
      }
      const awb = input.snapshot.merchantNumber.includes("DUPAWB") ? "FIXTURE-DUPLICATE" : input.snapshot.merchantNumber.includes("MALFORMED") ? "" :
        `FIXTURE-${context.reference.slice(0, 18)}`;
      return { state: "CONFIRMED", reference: `fixture-${context.reference}`, awb };
    },
    async findBooking(lookup) {
      counts.lookup++;
      const record = recovery.get(lookup.reference);
      return record ? { state: "CONFIRMED", ...record } : { state: "UNCERTAIN", code: "OPERATOR_REVIEW" };
    },
    async pickup() { counts.pickup++; return { state: "CONFIRMED", reference: "fixture-pickup" }; },
    async cancel() { counts.cancellation++; return { state: "CONFIRMED", reference: "fixture-cancellation" }; },
    async health() { return true; },
    ...(tracked.includes(code) && {
      trackingPollsPerMinute: 5,
      async tracking(reference) {
        counts.tracking++;
        const payload = tracking.get(reference.awb);
        if (payload instanceof Error) throw payload;
        return payload ?? [{ code: "MOVE", description: "Scanned at sorting hub <img src=x onerror=globalThis.trackingInjection=1>", location: "Local sorting hub",
          occurredAt: "2026-11-19T08:30:00Z", providerEventId: "fixture-move" }];
      },
      normalizeTrackingStatus: (state) => fixtureStatuses[state],
      async verifyWebhook(bytes, headers) {
        const supplied = headers["x-fixture-signature"];
        return typeof supplied === "string" && /^[\da-f]{64}$/.test(supplied) &&
          timingSafeEqual(Buffer.from(supplied, "hex"), Buffer.from(signTrackingFixture(bytes), "hex"));
      },
      parseTrackingWebhook: (bytes) => JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown,
    }),
  }));
  const runtime: CourierRuntime = { registry: ProviderRegistry.forFixtures(adapters), vault, environment: "SANDBOX", timeoutMs: 80 };
  return { runtime, vault, counts, recovery, tracking };
}

export async function seedCourier(db: PrismaClient, tenantId: string, code: string, name: string,
  options: { active?: boolean; enabled?: boolean; token?: string; tracking?: boolean } = {}) {
  const { vault } = createCourierFixture();
  const kinds: CourierCapabilityKind[] = ["SERVICEABILITY", "RATES", "SHIPMENT_BOOKING", "PICKUP", "CANCELLATION"];
  if (options.tracking) kinds.push("TRACKING", "WEBHOOKS");
  const provider = await db.courierProvider.create({ data: {
    code, name, enabled: options.enabled ?? true, capabilities: { create: kinds.map((kind) => ({
      kind,
      enabled: true, verifiedAt: new Date(0), reference: "Deterministic local fixture evidence",
    })) },
  } });
  if (options.active === false) return provider;
  await db.tenantCourierAssignment.create({ data: { tenantId, providerId: provider.id } });
  const binding = { id: randomUUID(), tenantId, providerId: provider.id, environment: "SANDBOX" as const };
  await db.courierCredential.create({ data: { ...binding, activeSlot: credentialSlot(tenantId, provider.id, binding.environment),
    pickupPin: "110001", keyId: vault.currentId, ciphertext: vault.seal(binding, { token: options.token ?? fixtureSecret }) } });
  return provider;
}

export async function readyOrders(db: PrismaClient, tenant: string, userId: string, codes: string[]) {
  return db.$transaction(async (tx) => {
    const result: string[] = [];
    for (const code of codes) {
      const id = await createOrder(tx, { userId, requestId: randomUUID() }, tenant, orderInput.parse(orderFixture(code)));
      await tx.order.update({ where: { id }, data: { state: "READY_TO_SHIP" } });
      result.push(id);
    }
    return result;
  });
}

export async function cleanupCourier(db: PrismaClient, ids: string[], providerCodes: readonly string[]) {
  const tenantId = { in: ids };
  const labels = await db.shippingLabel.findMany({ where: { tenantId }, select: { id: true } });
  await db.billingJob.deleteMany({ where: { kind: "LABEL_GENERATE", subjectId: { in: labels.map(({ id }) => id) } } });
  await db.labelBatch.deleteMany({ where: { tenantId } });
  await db.shippingLabel.deleteMany({ where: { tenantId } });
  const operations = await db.courierOperation.findMany({ where: { tenantId }, select: { id: true }, take: 100 });
  const quotes = await db.courierQuote.findMany({ where: { tenantId }, select: { id: true }, take: 100 });
  const credentials = await db.courierCredential.findMany({ where: { tenantId }, select: { id: true }, take: 100 });
  const tracked = await db.trackingSync.findMany({ where: { tenantId }, select: { shipmentId: true } });
  const deliveries = await db.trackingDelivery.findMany({ where: { tenantId }, select: { id: true } });
  await db.billingJob.deleteMany({ where: { OR: [{ kind: "TRACKING_POLL", subjectId: { in: tracked.map(({ shipmentId }) => shipmentId) } },
    { kind: "TRACKING_WEBHOOK", subjectId: { in: deliveries.map(({ id }) => id) } }] } });
  await db.trackingSync.deleteMany({ where: { tenantId } });
  const providers = await db.courierProvider.findMany({ where: { code: { in: [...providerCodes] } }, select: { id: true } });
  await db.trackingProviderMeter.deleteMany({ where: { providerId: { in: providers.map(({ id }) => id) } } });
  await db.billingJob.deleteMany({ where: { OR: [{ kind: "COURIER_OPERATION", subjectId: { in: operations.map(({ id }) => id) } },
    { kind: "COURIER_QUOTE", subjectId: { in: quotes.map(({ id }) => id) } }, { kind: "COURIER_HEALTH", subjectId: { in: credentials.map(({ id }) => id) } }] } });
  await db.courierOperationEvent.deleteMany({ where: { tenantId } });
  await db.courierOperation.deleteMany({ where: { tenantId } });
  await db.financialException.deleteMany({ where: { tenantId } });
  await db.financialLedgerEntry.deleteMany({ where: { tenantId, kind: "REVERSAL" } });
  await db.financialLedgerEntry.deleteMany({ where: { tenantId } });
  await db.courierRemittance.deleteMany({ where: { tenantId } });
  await db.settlementImportRow.deleteMany({ where: { tenantId } });
  await db.settlementImport.deleteMany({ where: { tenantId } });
  await db.codSettlement.deleteMany({ where: { tenantId } });
  await db.shipmentItem.deleteMany({ where: { tenantId } });
  await db.shipment.deleteMany({ where: { tenantId } });
  await db.courierQuote.deleteMany({ where: { tenantId } });
  await db.courierCredential.deleteMany({ where: { tenantId } });
  await db.tenantCourierAssignment.deleteMany({ where: { tenantId, provider: { code: { in: [...providerCodes] } } } });
  await db.courierCapability.deleteMany({ where: { provider: { code: { in: [...providerCodes] } } } });
  await db.courierProvider.deleteMany({ where: { code: { in: [...providerCodes] } } });
}
