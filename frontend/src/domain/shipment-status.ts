import { z } from "zod";

export const shipmentStatuses = z.enum(["BOOKED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY",
  "DELIVERY_ATTEMPTED", "DELIVERED", "EXCEPTION", "RTO_INITIATED", "RTO_IN_TRANSIT", "RTO_DELIVERED", "UNKNOWN", "CANCELLED"]);
export type ShipmentStatus = z.infer<typeof shipmentStatuses>;

export const statusLabels: Record<ShipmentStatus, string> = {
  BOOKED: "Booked", PICKUP_SCHEDULED: "Pickup scheduled", PICKED_UP: "Picked up", IN_TRANSIT: "In transit",
  OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", DELIVERY_ATTEMPTED: "Delivery attempted", EXCEPTION: "Exception",
  RTO_INITIATED: "RTO initiated", RTO_IN_TRANSIT: "RTO in transit", RTO_DELIVERED: "RTO delivered", UNKNOWN: "Unknown", CANCELLED: "Cancelled",
};

export const exceptionStatuses = ["DELIVERY_ATTEMPTED", "EXCEPTION", "RTO_INITIATED", "RTO_IN_TRANSIT"] as const;
