import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../src/generated/prisma/client.js";
import type { OrderState, TrackingStatus } from "../src/generated/prisma/enums.js";
import { dashboardPeriod } from "../src/modules/dashboard/period.js";
import { cleanupCourier } from "./courier-fixture.js";
import { cleanupOrders } from "./order-fixture.js";

export const fixtureStates = ["BOOKED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERY_ATTEMPTED",
  "DELIVERED", "EXCEPTION", "RTO_INITIATED", "RTO_IN_TRANSIT", "RTO_DELIVERED", "UNKNOWN", "CANCELLED"] as const;

const order = (tenantId: string, number: string, at: Date, state: OrderState): Prisma.OrderCreateManyInput => ({
  id: randomUUID(), tenantId, merchantNumber: number, merchantKey: number, createdAt: at, state, source: "MANUAL",
  customerName: "Dashboard Private Recipient", customerEmail: "private-recipient@example.test", customerPhone: "+919001234567",
  address1: "12 Dashboard Private Street", city: "Delhi", region: "Delhi", postalCode: "110001", country: "IN",
  paymentMode: "PREPAID", subtotal: 100, shipping: 0, discount: 0, total: 100,
});

function shipment(tenantId: string, providerId: string, orderId: string, at: Date, state: "BOOKED" | "CANCELLED" = "BOOKED") {
  const id = randomUUID();
  const awb = `AUDIT-${id}`;
  return { id, tenantId, providerId, orderId, activeOrderId: state === "BOOKED" ? orderId : null, awb, awbKey: awb,
    providerRef: "Private provider reference fixture", environment: "SANDBOX", state, serviceCode: "STANDARD", weightKg: 1,
    lengthCm: 12, widthCm: 10, heightCm: 7, declaredValue: 100, currency: "INR", snapshot: { recipient: "Dashboard Private Recipient" },
    bookedAt: at, ...(state === "CANCELLED" && { cancelledAt: new Date(at.valueOf() + 5000) }) } satisfies Prisma.ShipmentCreateManyInput;
}

export async function seedDashboard(db: PrismaClient, tenantId: string, userId: string, tag: string) {
  const range = dashboardPeriod({ period: "yesterday" });
  const oldest = new Date(range.start.valueOf() - 1);
  const final = new Date(range.end.valueOf() - 1);
  const at = (seconds: number) => new Date(range.start.valueOf() + seconds * 1000);
  return db.$transaction(async (tx) => {
    const provider = await tx.courierProvider.create({ data: { code: `dash-${tag}`, name: `Dashboard Courier ${tag}` } });
    const idleProvider = await tx.courierProvider.create({ data: { code: `idle-${tag}`, name: `Idle Courier ${tag}` } });
    await tx.tenantCourierAssignment.createMany({ data: [provider, idleProvider].map(({ id: providerId }) => ({ tenantId, providerId })) });
    const awaiting = order(tenantId, `${tag}-AWAITING`, range.start, "CONFIRMED");
    const unresolved = order(tenantId, `${tag}-UNRESOLVED`, at(1), "CONFIRMED");
    const cancelled = order(tenantId, `${tag}-ORDER-CANCELLED`, oldest, "CANCELLED");
    const periodCancelled = order(tenantId, `${tag}-ORDER-CANCELLED-IN-RANGE`, final, "CANCELLED");
    const tomorrow = order(tenantId, `${tag}-BOUNDARY`, range.end, "DRAFT");
    const previous = order(tenantId, `${tag}-PREVIOUS`, oldest, "READY_TO_SHIP");
    const shipmentOrders = fixtureStates.map((status, index) => order(tenantId, `${tag}-${status}`, at(20 + index), "READY_TO_SHIP"));
    await tx.order.createMany({ data: [awaiting, unresolved, periodCancelled, cancelled, tomorrow, previous, ...shipmentOrders] });
    await tx.orderEvent.createMany({ data: [awaiting, unresolved, periodCancelled, ...shipmentOrders].map((item) => ({
      tenantId, orderId: item.id!, revision: 1, action: "ORDER_CREATED", to: item.state!, actorId: userId, createdAt: item.createdAt,
    })).concat([{ tenantId, orderId: cancelled.id!, revision: 2, action: "ORDER_CANCELLED", to: "CANCELLED", actorId: userId, createdAt: at(350) }]) });
    const rows = fixtureStates.map((status, index) => shipment(tenantId, provider.id, shipmentOrders[index]!.id!, at(50 + index),
      status === "CANCELLED" ? "CANCELLED" : "BOOKED"));
    const byStatus = Object.fromEntries(fixtureStates.map((status, index) => [status, rows[index]!])) as Record<(typeof fixtureStates)[number], typeof rows[number]>;
    const olderShipment = shipment(tenantId, provider.id, previous.id!, oldest);
    await tx.shipment.createMany({ data: [...rows, olderShipment] });
    await tx.trackingSync.createMany({ data: fixtureStates.flatMap((status, index) => status === "BOOKED" || status === "PICKUP_SCHEDULED" ? [] : [{
      tenantId, providerId: provider.id, shipmentId: byStatus[status].id, status: status === "CANCELLED" ? "DELIVERED" : status,
      state: status === "EXCEPTION" ? "FAILED" as const : "SUCCESS" as const, statusAt: status === "UNKNOWN" ? null : at(100 + index),
    }]).concat([{ tenantId, providerId: provider.id, shipmentId: olderShipment.id, status: "DELIVERED", state: "SUCCESS", statusAt: at(200) }]) });
    const credential = await tx.courierCredential.create({ data: { tenantId, providerId: provider.id, environment: "SANDBOX",
      keyId: "loopback", ciphertext: "unused-loopback-fixture", pickupPin: "110001" } });
    const operation = { tenantId, providerId: provider.id, credentialId: credential.id, digest: "ab".repeat(32), actorId: userId,
      adapterVersion: "test", requestId: randomUUID(), input: {} };
    const booking = await tx.courierOperation.create({ data: { ...operation, orderId: unresolved.id!, kind: "BOOKING", state: "UNCERTAIN",
      activeKey: `order:${unresolved.id}`, createdAt: at(65), idempotencyKey: randomUUID() } });
    const pickup = byStatus.PICKUP_SCHEDULED;
    await tx.courierOperation.create({ data: { ...operation, orderId: pickup.orderId, shipmentId: pickup.id,
      kind: "PICKUP", state: "CONFIRMED", createdAt: at(66), idempotencyKey: randomUUID() } });
    const addEvent = (row: typeof olderShipment, status: TrackingStatus, index: number, rank: number) => ({ tenantId,
      shipmentId: row.id, providerId: provider.id, fingerprint: randomUUID().replaceAll("-", "").repeat(2), source: "WEBHOOK" as const,
      status, rank, code: status, description: "Dashboard Private Recipient", payload: { private: "Dashboard Private Street" }, occurredAt: at(index) });
    await tx.trackingEvent.createMany({ data: [addEvent(byStatus.EXCEPTION, "EXCEPTION", 301, 0), addEvent(byStatus.EXCEPTION, "EXCEPTION", 301, 0),
      addEvent(byStatus.DELIVERY_ATTEMPTED, "DELIVERY_ATTEMPTED", 302, 5), addEvent(byStatus.DELIVERY_ATTEMPTED, "DELIVERY_ATTEMPTED", 303, 5),
      addEvent(byStatus.RTO_INITIATED, "RTO_INITIATED", 304, 6), addEvent(byStatus.PICKED_UP, "PICKED_UP", 102, 3),
      addEvent(byStatus.DELIVERED, "DELIVERED", 106, 8), addEvent(olderShipment, "DELIVERED", 200, 8),
      addEvent(byStatus.CANCELLED, "EXCEPTION", 306, 0), { ...addEvent(byStatus.UNKNOWN, "EXCEPTION", 307, 0), occurredAt: null, providerDate: range.from },
    ] });
    const label = { tenantId, providerId: provider.id, createdById: userId, type: "MERCHANT_BRANDED" as const,
      format: "A4" as const, filename: "synthetic-label.pdf", options: {} };
    await tx.shippingLabel.createMany({ data: [
      { ...label, shipmentId: byStatus.BOOKED.id, state: "FAILED", createdAt: at(73) },
      { ...label, shipmentId: byStatus.EXCEPTION.id, state: "FAILED", createdAt: at(73) },
    ] });
    const ready = await tx.shippingLabel.create({ data: { ...label, shipmentId: byStatus.EXCEPTION.id, state: "READY",
      createdAt: at(74), expiresAt: new Date(Date.now() + 86_400_000) } });
    await tx.tenantAuditEvent.create({ data: { tenantId, actorId: userId, requestId: randomUUID(), action: "SHIPPING_LABEL_READY",
      detail: { labelId: ready.id }, createdAt: at(370) } });
    await tx.orderImport.create({ data: { tenantId, uploadedBy: userId, filename: "synthetic.xlsx", digest: "af".repeat(32), fileSize: 100,
      rowCount: 3, invalidRows: 2, duplicateRows: 1, validRows: 0, createdAt: at(10), expiresAt: range.end } });
    await tx.billingJob.createMany({ data: [
      { kind: "COURIER_OPERATION", subjectId: booking.id, dedupeKey: `fixture-booking:${booking.id}`, runAt: at(65) },
      { kind: "TRACKING_POLL", subjectId: byStatus.EXCEPTION.id, dedupeKey: `fixture-poll:${byStatus.EXCEPTION.id}`, runAt: at(80) },
    ] });
    return { range: { from: range.from, to: range.to }, tenantId, provider: provider.id, order: awaiting.id!, byStatus,
      olderShipment: olderShipment.id, dayStart: range.start, dayEnd: range.end };
  }, { timeout: 30_000 });
}

export async function seedDashboardVolume(db: PrismaClient, tenantId: string, tag: string, now: Date) {
  const range = dashboardPeriod({ period: "yesterday" }, now);
  const previous = new Date(range.start.valueOf() - 120 * 86_400_000);
  const events = ["EXCEPTION", "DELIVERY_ATTEMPTED", "RTO_INITIATED"] as const;
  await db.$transaction(async (tx) => {
    const provider = await tx.courierProvider.create({ data: { code: `dash-${tag}`, name: "Volume fixture carrier" } });
    for (let page = 0; page < 10; page++) {
      const at = new Date((page < 5 ? range.start.valueOf() - page * 86_400_000 : previous.valueOf()) + page * 1000);
      const orders = Array.from({ length: 200 }, (_, index) => order(tenantId, `${tag}-${page}-${index}`, at, "READY_TO_SHIP"));
      await tx.order.createMany({ data: orders });
      await tx.orderEvent.createMany({ data: orders.map(({ id }) => ({ tenantId, orderId: id!, revision: 1,
        action: "ORDER_CREATED", to: "READY_TO_SHIP", createdAt: at })) });
      const shipments = orders.slice(0, 80).map((entry) => shipment(tenantId, provider.id, entry.id!, at));
      await tx.shipment.createMany({ data: shipments });
      await tx.trackingSync.createMany({ data: shipments.map(({ id }) => ({ tenantId, providerId: provider.id, shipmentId: id,
        status: "DELIVERED", statusAt: at, state: "SUCCESS" })) });
      await tx.trackingEvent.createMany({ data: shipments.flatMap(({ id }) => events.map((status) => ({ tenantId,
        providerId: provider.id, shipmentId: id, occurredAt: at, code: status, status, source: "WEBHOOK" as const,
        fingerprint: randomUUID().replaceAll("-", "").repeat(2), rank: 1, payload: {} }))) });
    }
  }, { timeout: 45_000 });
  return range;
}

export async function cleanupDashboard(db: PrismaClient, tenantIds: string[], tags: string[]) {
  await cleanupCourier(db, tenantIds, tags.flatMap((tag) => [`dash-${tag}`, `idle-${tag}`]));
  await cleanupOrders(db, tenantIds);
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}
