import { Prisma } from "../../generated/prisma/client.js";
import { TrackingStatus } from "../../generated/prisma/enums.js";
import { awaitingShipment, bookingDay, countAttention, deliveryDay, orderDay, pendingReconciliation, shipmentSnapshot, trackingDay } from "./queries.js";
import type { DashboardPeriod } from "./period.js";

const shipmentStatuses = [...Object.values(TrackingStatus), "CANCELLED"] as const;
type ShipmentStatus = (typeof shipmentStatuses)[number];
type Count = number | bigint | Prisma.Decimal;
type DayCount = { day: string; total: Count };
type OrderCounts = DayCount & { confirmed: Count; cancelled: Count; awaiting: Count };
type ShipmentCounts = { providerId: string; name: string; status: ShipmentStatus; total: Count;
  stale: Count; failed: Count; attention: Count; failedLabels: Count };
type TrackingCounts = DayCount & { status: "DELIVERY_ATTEMPTED" | "EXCEPTION" | "RTO_INITIATED" };
type TatAverage = { averageSeconds: Count | null };
const maximumCouriers = 25;

export function orderAnalyticsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`SELECT ${orderDay} AS day, COUNT(*) AS total,
      SUM(o.state = 'CONFIRMED') AS confirmed, SUM(o.state = 'CANCELLED') AS cancelled,
      SUM(${awaitingShipment}) AS awaiting
    FROM merchant_orders o FORCE INDEX (merchant_orders_tenant_id_created_at_id_idx)
    WHERE o.tenant_id = ${tenantId} AND o.created_at >= ${range.start} AND o.created_at < ${range.end}
    GROUP BY day`;
}

export function shipmentAnalyticsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`WITH ${shipmentSnapshot(tenantId, range)}
    SELECT s.provider_id AS providerId, p.name, s.status, COUNT(*) AS total, SUM(s.stale) AS stale, SUM(s.failed) AS failed,
      SUM(${countAttention}) AS attention, SUM(s.failed_labels) AS failedLabels
    FROM shipment_snapshot s STRAIGHT_JOIN courier_providers p ON p.id = s.provider_id
    GROUP BY s.provider_id, p.name, s.status`;
}

export function trackingAnalyticsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`SELECT ${trackingDay} AS day, e.status, COUNT(DISTINCT e.shipment_id) AS total
    FROM tracking_events e STRAIGHT_JOIN shipments s ON s.tenant_id = e.tenant_id AND s.id = e.shipment_id
    WHERE e.tenant_id = ${tenantId} AND e.occurred_at >= ${range.start} AND e.occurred_at < ${range.end}
      AND e.occurred_at <= ${range.now} AND s.state <> 'CANCELLED'
      AND e.status IN ('DELIVERY_ATTEMPTED', 'EXCEPTION', 'RTO_INITIATED')
    GROUP BY day, e.status`;
}

export function deliveryAnalyticsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`SELECT ${deliveryDay} AS day, COUNT(*) AS total
    FROM tracking_syncs t STRAIGHT_JOIN shipments s ON s.tenant_id = t.tenant_id AND s.id = t.shipment_id
    WHERE t.tenant_id = ${tenantId} AND t.status = 'DELIVERED' AND t.status_at >= ${range.start} AND t.status_at < ${range.end}
      AND t.status_at <= ${range.now} AND s.state <> 'CANCELLED'
    GROUP BY day`;
}

export function tatAnalyticsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`SELECT AVG(TIMESTAMPDIFF(SECOND, s.booked_at, t.status_at)) AS averageSeconds
    FROM tracking_syncs t STRAIGHT_JOIN shipments s ON s.tenant_id = t.tenant_id AND s.provider_id = t.provider_id AND s.id = t.shipment_id
    WHERE t.tenant_id = ${tenantId} AND t.status = 'DELIVERED' AND t.status_at IS NOT NULL
      AND t.status_at >= s.booked_at AND s.booked_at >= ${range.start} AND s.booked_at < ${range.end}
      AND t.status_at <= ${range.now} AND s.state <> 'CANCELLED'`;
}

function operationsQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`WITH scoped_shipments AS (
    SELECT s.id, s.provider_id FROM shipments s WHERE s.tenant_id = ${tenantId} AND s.state <> 'CANCELLED'
      AND s.booked_at >= ${range.start} AND s.booked_at < ${range.end}
  ), scoped_imports AS (
    SELECT i.id, i.invalid_rows, i.duplicate_rows FROM order_imports i
    WHERE i.tenant_id = ${tenantId} AND i.created_at >= ${range.start} AND i.created_at < ${range.end} AND i.state <> 'EXPIRED'
  ), scoped_operations AS (
    SELECT c.id, c.kind, c.state FROM courier_operations c
    WHERE c.tenant_id = ${tenantId} AND c.created_at >= ${range.start} AND c.created_at < ${range.end}
  )
  SELECT (SELECT COUNT(*) FROM scoped_operations c WHERE ${pendingReconciliation}) AS reconciliation,
    (SELECT COALESCE(SUM(i.invalid_rows + i.duplicate_rows), 0) FROM scoped_imports i) AS importRows,
    (
      (SELECT COUNT(*) FROM scoped_operations c JOIN billing_jobs j ON j.kind = 'COURIER_OPERATION' AND j.subject_id = c.id
        WHERE j.state IN ('QUEUED', 'RUNNING'))
      + (SELECT COUNT(*) FROM scoped_shipments s JOIN billing_jobs j ON j.kind = 'TRACKING_POLL' AND j.subject_id = s.id
        WHERE j.state IN ('QUEUED', 'RUNNING'))
      + (SELECT COUNT(*) FROM scoped_shipments s JOIN tracking_deliveries d ON d.tenant_id = ${tenantId} AND d.provider_id = s.provider_id AND d.shipment_id = s.id
        JOIN billing_jobs j ON j.kind = 'TRACKING_WEBHOOK' AND j.subject_id = d.id WHERE j.state IN ('QUEUED', 'RUNNING'))
      + (SELECT COUNT(*) FROM scoped_shipments s JOIN shipping_labels l ON l.tenant_id = ${tenantId} AND l.provider_id = s.provider_id AND l.shipment_id = s.id
        JOIN billing_jobs j ON j.kind = 'LABEL_GENERATE' AND j.subject_id = l.id WHERE j.state IN ('QUEUED', 'RUNNING'))
      + (SELECT COUNT(*) FROM scoped_imports i JOIN billing_jobs j ON j.kind = 'ORDER_IMPORT' AND j.dedupe_key = CONCAT('order-import:', i.id)
        WHERE j.state IN ('QUEUED', 'RUNNING'))
    ) AS pendingJobs`;
}

export async function dashboardAnalytics(db: Prisma.TransactionClient, tenantId: string, range: DashboardPeriod) {
  const orders = await db.$queryRaw<OrderCounts[]>(orderAnalyticsQuery(tenantId, range));
  const shipments = await db.$queryRaw<ShipmentCounts[]>(shipmentAnalyticsQuery(tenantId, range));
  const bookings = await db.$queryRaw<DayCount[]>`SELECT ${bookingDay} AS day, COUNT(*) AS total FROM shipments s
    WHERE s.tenant_id = ${tenantId} AND s.booked_at >= ${range.start} AND s.booked_at < ${range.end} GROUP BY day`;
  const deliveries = await db.$queryRaw<DayCount[]>(deliveryAnalyticsQuery(tenantId, range));
  const [tat] = await db.$queryRaw<TatAverage[]>(tatAnalyticsQuery(tenantId, range));
  const tracking = await db.$queryRaw<TrackingCounts[]>(trackingAnalyticsQuery(tenantId, range));
  const [operations] = await db.$queryRaw<{ reconciliation: Count; importRows: Count; pendingJobs: Count }[]>(operationsQuery(tenantId, range));
  const assignments = await db.tenantCourierAssignment.findMany({ where: { tenantId, active: true }, take: maximumCouriers + 1,
    orderBy: { providerId: "asc" }, select: { providerId: true, provider: { select: { name: true } } } });

  const byStatus = Object.fromEntries(shipmentStatuses.map((status) => [status, 0])) as Record<ShipmentStatus, number>;
  const couriers = new Map(assignments.map(({ providerId, provider }) => [providerId,
    { id: providerId, name: provider.name, assigned: true, volume: 0, delivered: 0, exceptions: 0, rtoDelivered: 0 }]));
  const shipmentTotals = { total: 0, attention: 0, stale: 0, failedTracking: 0, failedLabels: 0 };
  for (const row of shipments) {
    const total = Number(row.total);
    byStatus[row.status] += total;
    shipmentTotals.total += total;
    shipmentTotals.attention += Number(row.attention);
    shipmentTotals.stale += Number(row.stale);
    shipmentTotals.failedTracking += Number(row.failed);
    shipmentTotals.failedLabels += Number(row.failedLabels);
    const courier = couriers.get(row.providerId) ?? { id: row.providerId, name: row.name, assigned: false,
      volume: 0, delivered: 0, exceptions: 0, rtoDelivered: 0 };
    courier.volume += total;
    if (row.status === "DELIVERED") courier.delivered += total;
    if (row.status === "EXCEPTION" || row.status === "DELIVERY_ATTEMPTED") courier.exceptions += total;
    if (row.status === "RTO_DELIVERED") courier.rtoDelivered += total;
    couriers.set(row.providerId, courier);
  }
  const orderDays = new Map(orders.map((row) => [row.day, Number(row.total)]));
  const bookedDays = new Map(bookings.map((row) => [row.day, Number(row.total)]));
  const deliveryDays = new Map(deliveries.map((row) => [row.day, Number(row.total)]));
  const trackingDays = new Map(tracking.map((row) => [`${row.day}:${row.status}`, Number(row.total)]));
  const orderTotals = orders.reduce((sum, row) => ({ total: sum.total + Number(row.total), awaiting: sum.awaiting + Number(row.awaiting),
    cancelled: sum.cancelled + Number(row.cancelled), confirmed: sum.confirmed + Number(row.confirmed) }),
  { total: 0, awaiting: 0, cancelled: 0, confirmed: 0 });

  return {
    window: { from: range.from, to: range.to, timeZone: range.timeZone, today: range.today, asOf: range.now },
    orders: { ...orderTotals, today: range.days.includes(range.today) ? orderDays.get(range.today) ?? 0 : null,
      importRows: Number(operations?.importRows ?? 0) },
    shipments: { ...shipmentTotals, byStatus },
    averageTatHours: tat?.averageSeconds == null ? null : Number(tat.averageSeconds) / 3600,
    operations: { reconciliation: Number(operations?.reconciliation ?? 0), pendingJobs: Number(operations?.pendingJobs ?? 0) },
    couriers: [...couriers.values()].sort((a, b) => b.volume - a.volume || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .slice(0, maximumCouriers).map(({ rtoDelivered, ...row }) => ({ ...row, resolved: row.delivered + rtoDelivered })),
    couriersTruncated: couriers.size > maximumCouriers,
    trends: range.days.map((day) => ({ day, orders: orderDays.get(day) ?? 0, bookings: bookedDays.get(day) ?? 0,
      delivered: deliveryDays.get(day) ?? 0, exceptions: trackingDays.get(`${day}:EXCEPTION`) ?? 0,
      attempts: trackingDays.get(`${day}:DELIVERY_ATTEMPTED`) ?? 0, rto: trackingDays.get(`${day}:RTO_INITIATED`) ?? 0 })),
  };
}
