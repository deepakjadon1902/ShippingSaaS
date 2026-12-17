import assert from "node:assert/strict";
import { test } from "node:test";
import { shipmentStage, shipmentWorkflow } from "../src/modules/shipments/lifecycle.js";

test("cancelled booking overrides tracking while a pickup request only fills missing booked progress", () => {
  assert.equal(shipmentStage("CANCELLED", "DELIVERED", true), "CANCELLED");
  assert.equal(shipmentStage("BOOKED", null), "BOOKED");
  assert.equal(shipmentStage("BOOKED", null, true), "PICKUP_SCHEDULED");
  assert.equal(shipmentStage("BOOKED", "IN_TRANSIT", true), "IN_TRANSIT");
});

test("pickup and cancellation gates are pre-movement and distinguish confirmation from collection", () => {
  assert.deepEqual(shipmentWorkflow({ state: "BOOKED", tracking: null, operations: [{ state: "CONFIRMED" }] }),
    { status: "PICKUP_SCHEDULED", beforePickup: true, pickupConfirmed: true });
  for (const status of ["PICKED_UP", "DELIVERY_ATTEMPTED", "EXCEPTION", "DELIVERED", "RTO_DELIVERED", "UNKNOWN"] as const) {
    assert.equal(shipmentWorkflow({ state: "BOOKED", tracking: { status }, operations: [] }).beforePickup, false);
  }
});
