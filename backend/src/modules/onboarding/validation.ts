import { z } from "zod";
import { id, pagination } from "../tenancy/http.js";
import { CourierCapabilityKind, OnboardingState, TenantStatus } from "../../generated/prisma/enums.js";

const note = z.string().trim().min(5).max(600);
const phone = z.string().trim().regex(/^\+?[0-9]{8,15}$/);
export const applicationInput = z.strictObject({
  legalName: z.string().trim().min(2).max(160),
  contactName: z.string().trim().min(2).max(100),
  phone,
  businessType: z.enum(["SOLE_PROPRIETOR", "PARTNERSHIP", "LLP", "COMPANY", "OTHER"]),
  address: z.string().trim().min(12).max(300),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/).nullable().default(null),
  monthlyVolume: z.number().int().min(0).max(10_000_000),
  requestedPlanId: id.nullable().default(null),
  response: note.nullable().default(null),
});
export const reviewInput = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("APPROVE"), revision: z.number().int().positive() }),
  z.strictObject({ decision: z.literal("REJECT"), revision: z.number().int().positive(), reason: note }),
  z.strictObject({ decision: z.literal("REQUEST_INFORMATION"), revision: z.number().int().positive(), reason: note }),
]);
const search = z.string().trim().max(120).optional();
export const applicationQuery = pagination.extend({ q: search, state: z.enum(OnboardingState).optional() });
export const businessQuery = pagination.extend({ q: search, status: z.enum(TenantStatus).optional() });
export const planInput = z.strictObject({
  name: z.string().trim().min(2).max(80), description: z.string().trim().min(4).max(220),
  proposedMonthlyPrice: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/),
  serviceLimit: z.number().int().min(1).max(25), enabled: z.boolean(),
});
export const code = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,31}$/);
export const providerInput = z.strictObject({ name: z.string().trim().min(2).max(80), enabled: z.boolean() });
export const capabilityKind = z.enum(CourierCapabilityKind);
