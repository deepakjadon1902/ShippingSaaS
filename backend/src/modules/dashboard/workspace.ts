import { Prisma } from "../../generated/prisma/client.js";
import { awaitingShipment, countAttention, pendingReconciliation, shipmentSnapshot } from "./queries.js";
import type { DashboardPeriod } from "./period.js";

export type AttentionKind = "shipment" | "booking" | "order";
type AttentionRow = { kind: AttentionKind; id: string; reference: string; status: string; at: Date;
  stale: number | bigint; failed: number | bigint; failedLabels: number | bigint };

export function attentionQuery(tenantId: string, range: DashboardPeriod) {
  return Prisma.sql`
    WITH ${shipmentSnapshot(tenantId, range)}
    (SELECT 'shipment' AS kind, snapshot.id, CONCAT(p.name, ' · ', s.awb) AS reference, snapshot.status, snapshot.booked_at AS at,
      snapshot.stale, snapshot.failed, snapshot.failed_labels AS failedLabels
      FROM shipment_snapshot snapshot JOIN shipments s ON s.id = snapshot.id AND s.tenant_id = ${tenantId}
      JOIN courier_providers p ON p.id = s.provider_id
      WHERE ${countAttention}
      ORDER BY (snapshot.status IN ('DELIVERY_ATTEMPTED', 'EXCEPTION', 'RTO_INITIATED', 'RTO_IN_TRANSIT')) DESC,
        snapshot.failed DESC, snapshot.failed_labels DESC, snapshot.booked_at ASC, snapshot.id ASC LIMIT 6)
    UNION ALL
    (SELECT 'booking', c.id, o.merchant_number, c.state, c.created_at, 0, 0, 0
      FROM courier_operations c JOIN merchant_orders o ON o.id = c.order_id AND o.tenant_id = c.tenant_id
      WHERE c.tenant_id = ${tenantId} AND c.created_at >= ${range.start} AND c.created_at < ${range.end} AND ${pendingReconciliation}
      ORDER BY c.created_at, c.id LIMIT 4)
    UNION ALL
    (SELECT 'order', o.id, o.merchant_number, o.state, o.created_at, 0, 0, 0
      FROM merchant_orders o
      WHERE o.tenant_id = ${tenantId} AND o.created_at >= ${range.start} AND o.created_at < ${range.end} AND ${awaitingShipment}
      ORDER BY o.created_at, o.id LIMIT 4)`;
}

export async function dashboardAttention(db: Prisma.TransactionClient, tenantId: string, range: DashboardPeriod) {
  const rows = await db.$queryRaw<AttentionRow[]>(attentionQuery(tenantId, range));
  return rows.map((row) => ({ ...row, stale: Boolean(Number(row.stale)), failed: Boolean(Number(row.failed)), failedLabels: Number(row.failedLabels) }));
}

const activityLimit = 12;
export type ActivityCursor = { at: Date; key: string };
type ActivityRow = { key: string; kind: "order" | "shipment" | "tracking" | "label";
  id: string; reference: string; event: string; at: Date };

function beforeCursor(time: Prisma.Sql, key: Prisma.Sql, cursor: ActivityCursor | undefined) {
  return cursor ? Prisma.sql`AND (${time} < ${cursor.at} OR (${time} = ${cursor.at} AND ${key} < ${cursor.key}))` : Prisma.empty;
}

export function activityQuery(tenantId: string, range: DashboardPeriod, cursor?: ActivityCursor) {
  const take = activityLimit + 1;
  const orderKey = Prisma.sql`CONCAT('order:', e.order_id, ':', e.revision)`;
  const shipmentKey = Prisma.sql`CONCAT('shipment:', s.id)`;
  const trackingKey = Prisma.sql`CONCAT('tracking:', e.id)`;
  const labelKey = Prisma.sql`CONCAT('label:', a.id)`;
  return Prisma.sql`
    (SELECT ${orderKey} AS \`key\`, 'order' AS kind, o.id, o.merchant_number AS reference, e.action AS event, e.created_at AS at
      FROM merchant_order_events e JOIN merchant_orders o ON o.id = e.order_id AND o.tenant_id = e.tenant_id
      WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${range.start} AND e.created_at < ${range.end}
        AND e.action IN ('ORDER_CREATED', 'ORDER_IMPORTED', 'ORDER_DUPLICATED', 'ORDER_CANCELLED')
        ${beforeCursor(Prisma.sql`e.created_at`, orderKey, cursor)} ORDER BY at DESC, \`key\` DESC LIMIT ${take})
    UNION ALL
    (SELECT ${shipmentKey}, 'shipment', s.id, CONCAT(p.name, ' · ', s.awb), 'SHIPMENT_BOOKED', s.booked_at
      FROM shipments s JOIN courier_providers p ON p.id = s.provider_id
      WHERE s.tenant_id = ${tenantId} AND s.booked_at >= ${range.start} AND s.booked_at < ${range.end}
        ${beforeCursor(Prisma.sql`s.booked_at`, shipmentKey, cursor)} ORDER BY s.booked_at DESC, s.id DESC LIMIT ${take})
    UNION ALL
    (SELECT ${trackingKey}, 'tracking', s.id, CONCAT(p.name, ' · ', s.awb), e.status, e.occurred_at
      FROM tracking_events e JOIN shipments s ON s.tenant_id = e.tenant_id AND s.provider_id = e.provider_id AND s.id = e.shipment_id
      JOIN courier_providers p ON p.id = s.provider_id
      WHERE e.tenant_id = ${tenantId} AND e.occurred_at >= ${range.start} AND e.occurred_at < ${range.end}
        AND e.occurred_at <= ${range.now} AND e.status NOT IN ('UNKNOWN', 'BOOKED')
        AND NOT EXISTS (SELECT 1 FROM tracking_events earlier WHERE earlier.shipment_id = e.shipment_id AND earlier.tenant_id = e.tenant_id
          AND earlier.rank = e.rank AND earlier.status = e.status AND earlier.occurred_at = e.occurred_at AND earlier.id < e.id)
        ${beforeCursor(Prisma.sql`e.occurred_at`, trackingKey, cursor)} ORDER BY e.occurred_at DESC, e.id DESC LIMIT ${take})
    UNION ALL
    (SELECT ${labelKey}, 'label', l.shipment_id, CONCAT(p.name, ' · ', s.awb), 'LABEL_GENERATED', a.created_at
      FROM tenant_audit_events a JOIN shipping_labels l ON l.tenant_id = a.tenant_id AND l.id = JSON_UNQUOTE(JSON_EXTRACT(a.detail, '$.labelId'))
      JOIN shipments s ON s.tenant_id = l.tenant_id AND s.provider_id = l.provider_id AND s.id = l.shipment_id
      JOIN courier_providers p ON p.id = s.provider_id
      WHERE a.tenant_id = ${tenantId} AND a.action = 'SHIPPING_LABEL_READY' AND a.created_at >= ${range.start} AND a.created_at < ${range.end}
        ${beforeCursor(Prisma.sql`a.created_at`, labelKey, cursor)} ORDER BY a.created_at DESC, a.id DESC LIMIT ${take})
    ORDER BY at DESC, \`key\` DESC LIMIT ${take}`;
}

export async function dashboardActivity(db: Prisma.TransactionClient, tenantId: string, range: DashboardPeriod, cursor?: ActivityCursor) {
  const rows = await db.$queryRaw<ActivityRow[]>(activityQuery(tenantId, range, cursor));
  const items = rows.slice(0, activityLimit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > activityLimit && last ? `${last.at.toISOString()}|${last.key}` : null };
}
