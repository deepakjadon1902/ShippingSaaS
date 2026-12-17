import type { Prisma } from "../../generated/prisma/client.js";
import { TrackingStatus, type CourierShipmentState } from "../../generated/prisma/enums.js";

export const shipmentStages = [...Object.values(TrackingStatus), "CANCELLED"] as const;
export type ShipmentStage = (typeof shipmentStages)[number];
export const exceptionStages = ["DELIVERY_ATTEMPTED", "EXCEPTION", "RTO_INITIATED", "RTO_IN_TRANSIT"] as const;
export const terminalTracking = (status?: TrackingStatus | null) => status === "DELIVERED" || status === "RTO_DELIVERED";
export const openBooking = { kind: "BOOKING", activeKey: { not: null } } satisfies Prisma.CourierOperationWhereInput;
export const pickupOperations = { kind: "PICKUP", state: "CONFIRMED" } satisfies Prisma.CourierOperationWhereInput;

export const lifecycleSelect = {
  state: true, tracking: { select: { status: true } },
  operations: { where: pickupOperations, take: 1, select: { state: true } },
} satisfies Prisma.ShipmentSelect;

type Lifecycle = Prisma.ShipmentGetPayload<{ select: typeof lifecycleSelect }>;

export function shipmentStage(state: CourierShipmentState, status?: TrackingStatus | null, pickupScheduled = false): ShipmentStage {
  if (state === "CANCELLED") return "CANCELLED";
  if (pickupScheduled && (!status || status === "BOOKED")) return "PICKUP_SCHEDULED";
  return status ?? "BOOKED";
}

export function shipmentWorkflow(row: Lifecycle) {
  const status = shipmentStage(row.state, row.tracking?.status, row.operations.length > 0);
  return { status, beforePickup: status === "BOOKED" || status === "PICKUP_SCHEDULED",
    pickupConfirmed: row.operations.length > 0 };
}

export function shipmentStageFilter(status: ShipmentStage): Prisma.ShipmentWhereInput {
  const bookedTracking: Prisma.ShipmentWhereInput = { OR: [{ tracking: null }, { tracking: { status: "BOOKED" } }] };
  if (status === "CANCELLED") return { state: "CANCELLED" };
  if (status === "BOOKED") return { state: "BOOKED", ...bookedTracking, operations: { none: pickupOperations } };
  if (status === "PICKUP_SCHEDULED") return { state: "BOOKED", OR: [
    { tracking: { status } }, { ...bookedTracking, operations: { some: pickupOperations } },
  ] };
  return { state: "BOOKED", tracking: { status } };
}
