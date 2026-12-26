import type { OnboardingState, TenantStatus } from "../../generated/prisma/enums.js";

export const verificationStatuses = [
  "PENDING_VERIFICATION", "VERIFIED", "REJECTED", "ADDITIONAL_INFORMATION_REQUIRED", "SUSPENDED",
] as const;
export type VerificationStatus = typeof verificationStatuses[number];

export function verificationStatus(state: OnboardingState | null | undefined, tenantStatus: TenantStatus): VerificationStatus {
  if (tenantStatus === "SUSPENDED") return "SUSPENDED";
  if (state === "REJECTED") return "REJECTED";
  if (state === "INFORMATION_REQUESTED") return "ADDITIONAL_INFORMATION_REQUIRED";
  if (state === "ADMIN_APPROVED" || state === "PLAN_ASSIGNED" || state === "SERVICES_ASSIGNED" ||
      state === "PAYMENT_PENDING" || state === "ACTIVE") return "VERIFIED";
  return "PENDING_VERIFICATION";
}
