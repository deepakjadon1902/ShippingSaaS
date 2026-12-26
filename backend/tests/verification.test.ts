import { strict as assert } from "node:assert";
import { test } from "node:test";
import { nextPeriod } from "../src/modules/billing/subscriptions.js";
import { verificationStatus } from "../src/modules/onboarding/verification.js";

test("verification status is normalized from existing onboarding and tenant states", () => {
  assert.equal(verificationStatus("PENDING_APPROVAL", "PENDING"), "PENDING_VERIFICATION");
  assert.equal(verificationStatus("INFORMATION_REQUESTED", "PENDING"), "ADDITIONAL_INFORMATION_REQUIRED");
  assert.equal(verificationStatus("REJECTED", "PENDING"), "REJECTED");
  assert.equal(verificationStatus("ADMIN_APPROVED", "PENDING"), "VERIFIED");
  assert.equal(verificationStatus("ACTIVE", "SUSPENDED"), "SUSPENDED");
});

test("subscription terms use calendar-month expiry and preserve month-end validity", () => {
  const start = new Date("2027-01-31T00:00:00.000Z");
  assert.equal(nextPeriod(start, "MONTHLY").toISOString(), "2027-02-28T00:00:00.000Z");
  assert.equal(nextPeriod(new Date("2027-01-01T00:00:00.000Z"), "THREE_MONTH").toISOString(), "2027-04-01T00:00:00.000Z");
  assert.equal(nextPeriod(new Date("2027-01-01T00:00:00.000Z"), "SIX_MONTH").toISOString(), "2027-07-01T00:00:00.000Z");
});
