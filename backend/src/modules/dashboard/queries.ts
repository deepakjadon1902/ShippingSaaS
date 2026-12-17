import { Prisma } from "../../generated/prisma/client.js";
import { staleAfter } from "../tracking/sync.js";
import { exceptionStages, pickupOperations } from "../shipments/lifecycle.js";
import { businessOffsetMinutes, type DashboardPeriod } from "./period.js";

export const awaitingShipment = Prisma.sql`o.state IN ('CONFIRMED', 'READY_TO_SHIP')
  AND NOT EXISTS (SELECT 1 FROM shipments active WHERE active.tenant_id = o.tenant_id AND active.active_order_id = o.id)
  AND NOT EXISTS (SELECT 1 FROM courier_operations active WHERE active.tenant_id = o.tenant_id AND active.active_key = CONCAT('order:', o.id))`;

export const pendingReconciliation = Prisma.sql`c.kind = 'BOOKING' AND c.state IN ('UNCERTAIN', 'PENDING')`;

export const countAttention = Prisma.sql`status IN (${Prisma.join(exceptionStages)})
  OR stale = 1 OR failed = 1 OR failed_labels > 0`;

export function shipmentSnapshot(tenantId: string, range: DashboardPeriod) {
  const cutoff = new Date(range.now.valueOf() - staleAfter);
  return Prisma.sql`shipment_cohort AS (
    SELECT s.id, s.tenant_id, s.provider_id, s.booked_at, s.state, t.status AS tracking_status,
      t.state AS sync_state, t.status_at
    FROM shipments s FORCE INDEX (shipments_tenant_id_booked_at_id_idx)
    LEFT JOIN tracking_syncs t ON t.shipment_id = s.id AND t.tenant_id = s.tenant_id AND t.provider_id = s.provider_id
    WHERE s.tenant_id = ${tenantId} AND s.booked_at >= ${range.start} AND s.booked_at < ${range.end}
  ), label_failures AS (
    SELECT l.shipment_id, COUNT(*) AS total
    FROM shipment_cohort s JOIN shipping_labels l ON l.tenant_id = s.tenant_id AND l.provider_id = s.provider_id AND l.shipment_id = s.id
    WHERE s.state <> 'CANCELLED' AND COALESCE(s.tracking_status, 'BOOKED') NOT IN ('DELIVERED', 'RTO_DELIVERED') AND l.state = 'FAILED'
      AND NOT EXISTS (
        SELECT 1 FROM shipping_labels replacement
        WHERE replacement.tenant_id = l.tenant_id AND replacement.provider_id = l.provider_id AND replacement.shipment_id = l.shipment_id
          AND replacement.type = l.type AND replacement.format = l.format AND replacement.created_at >= l.created_at
          AND (replacement.state IN ('PENDING', 'PROCESSING') OR (replacement.state = 'READY' AND replacement.expires_at > ${range.now}))
      )
    GROUP BY l.shipment_id
  ), shipment_snapshot AS (
    SELECT s.id, s.provider_id, s.booked_at,
      CASE WHEN s.state = 'CANCELLED' THEN 'CANCELLED'
        WHEN COALESCE(s.tracking_status, 'BOOKED') = 'BOOKED' AND EXISTS (
          SELECT 1 FROM courier_operations c WHERE c.tenant_id = s.tenant_id AND c.shipment_id = s.id
            AND c.kind = ${pickupOperations.kind} AND c.state = ${pickupOperations.state}
        ) THEN 'PICKUP_SCHEDULED'
        ELSE COALESCE(s.tracking_status, 'BOOKED') END AS status,
      CASE WHEN s.state <> 'CANCELLED' AND COALESCE(s.tracking_status, 'BOOKED') NOT IN ('DELIVERED', 'RTO_DELIVERED')
        AND COALESCE(s.status_at, s.booked_at) <= ${cutoff} THEN 1 ELSE 0 END AS stale,
      CASE WHEN s.state <> 'CANCELLED' AND COALESCE(s.tracking_status, 'BOOKED') NOT IN ('DELIVERED', 'RTO_DELIVERED')
        AND s.sync_state = 'FAILED' THEN 1 ELSE 0 END AS failed,
      COALESCE(l.total, 0) AS failed_labels
    FROM shipment_cohort s LEFT JOIN label_failures l ON l.shipment_id = s.id
  )`;
}

export const orderDay = Prisma.sql`DATE_FORMAT(TIMESTAMPADD(MINUTE, ${businessOffsetMinutes}, o.created_at), '%Y-%m-%d')`;
export const bookingDay = Prisma.sql`DATE_FORMAT(TIMESTAMPADD(MINUTE, ${businessOffsetMinutes}, s.booked_at), '%Y-%m-%d')`;
export const trackingDay = Prisma.sql`DATE_FORMAT(TIMESTAMPADD(MINUTE, ${businessOffsetMinutes}, e.occurred_at), '%Y-%m-%d')`;
export const deliveryDay = Prisma.sql`DATE_FORMAT(TIMESTAMPADD(MINUTE, ${businessOffsetMinutes}, t.status_at), '%Y-%m-%d')`;
