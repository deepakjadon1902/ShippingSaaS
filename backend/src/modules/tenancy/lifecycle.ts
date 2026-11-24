import type { Prisma } from "../../generated/prisma/client.js";
import type { TenantStatus } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { missing } from "./permissions.js";
import { auditTenant, profileSelect, type TenantActor } from "./scope.js";

const transitions: Record<TenantStatus, readonly TenantStatus[]> = {
  PENDING: ["ARCHIVED"],
  ACTIVE: ["SUSPENDED", "ARCHIVED"],
  SUSPENDED: ["ACTIVE", "ARCHIVED"],
  ARCHIVED: [],
};

// Call inside a transaction that holds the tenant row lock.
export async function changeStatus(db: Prisma.TransactionClient, actor: TenantActor, id: string, status: TenantStatus) {
  const current = await db.tenant.findUnique({ where: { id }, select: profileSelect });
  if (!current) throw missing();
  if (current.status === status) return { updated: current, changed: false, previous: current.status };
  if (current.status === "PENDING" && status === "ACTIVE") {
    throw new ApiError(409, "PAYMENT_REQUIRED", "A pending business requires verified payment before activation.");
  }
  if (!transitions[current.status].includes(status)) {
    throw new ApiError(409, "INVALID_TENANT_TRANSITION", "This business cannot change to the requested status.");
  }
  if (status === "ARCHIVED" && await db.billingCheckout.findUnique({ where: { openTenantId: id }, select: { id: true } })) {
    throw new ApiError(409, "CHECKOUT_EXISTS", "Resolve the open checkout before archiving the business.");
  }
  const updated = await db.tenant.update({ where: { id }, data: { status }, select: profileSelect });
  if (status === "SUSPENDED" || status === "ARCHIVED") {
    await db.userSession.updateMany({ where: { activeTenantId: id }, data: { activeTenantId: null } });
  }
  if (status === "ARCHIVED") {
    await db.tenantInvitation.updateMany({ where: { tenantId: id, status: "PENDING" }, data: { status: "REVOKED" } });
  }
  await auditTenant(db, actor, id, "TENANT_STATUS_CHANGED", { from: current.status, to: status });
  return { updated, changed: true, previous: current.status };
}
