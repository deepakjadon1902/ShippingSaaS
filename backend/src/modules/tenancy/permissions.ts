import type { PlatformRole, TenantRole, TenantStatus } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";

const businessRead = ["orders.read", "shipments.read", "tracking.read", "labels.read", "couriers.read", "reports.read"] as const;
const operations = ["orders.create", "orders.update", "shipments.create", "shipments.update",
  "shipments.book", "shipments.cancel", "labels.create", "labels.print"] as const;
const management = ["tenant.update", "tenant.settings.manage", "members.invite", "members.update", "members.remove",
  "orders.delete", "orders.export", "reports.export", "couriers.manage"] as const;
const ownerOnly = ["tenant.delete", "tenant.onboarding.read", "tenant.onboarding.submit", "billing.read", "billing.manage"] as const;
export type TenantPermission = "tenant.read" | "members.read" | (typeof businessRead)[number] |
  (typeof operations)[number] | (typeof management)[number] | (typeof ownerOnly)[number];

const viewer: readonly TenantPermission[] = ["tenant.read", "members.read", ...businessRead];
const operator: readonly TenantPermission[] = [...viewer, ...operations];
const manager: readonly TenantPermission[] = [...operator, ...management];
const tenantPermissions: Record<TenantRole, readonly TenantPermission[]> = {
  OWNER: [...manager, ...ownerOnly], MANAGER: manager, OPERATOR: operator, VIEWER: viewer,
};

const editableRoles: Record<TenantRole, readonly TenantRole[]> = {
  OWNER: ["OWNER", "MANAGER", "OPERATOR", "VIEWER"],
  MANAGER: ["OPERATOR", "VIEWER"],
  OPERATOR: [],
  VIEWER: [],
};

export function canManageRole(actor: TenantRole, role: TenantRole) {
  return editableRoles[actor].includes(role);
}

export function allowedMemberRoles(actor: TenantRole) {
  return editableRoles[actor];
}

export function selectableTenant(status: TenantStatus) {
  return status === "PENDING" || status === "ACTIVE";
}

export function effectivePermissions(role: TenantRole, status: TenantStatus, hasPaidAccess = true): readonly TenantPermission[] {
  if (status === "ACTIVE" && hasPaidAccess) return tenantPermissions[role];
  if (status === "PENDING" || status === "ACTIVE") return tenantPermissions[role].filter((permission) =>
    permission.startsWith("tenant.") || permission.startsWith("members.") || permission.startsWith("billing."));
  return [];
}

export function checkPermission(permissions: readonly TenantPermission[], required: TenantPermission) {
  if (!permissions.includes(required)) throw forbidden();
}

export const forbidden = () => new ApiError(403, "PERMISSION_DENIED", "You do not have permission for this action.");
export const missing = () => new ApiError(404, "TENANT_RESOURCE_NOT_FOUND", "This business resource was not found.");
export const unavailable = () => new ApiError(403, "TENANT_UNAVAILABLE", "This business is unavailable.");

export type PlatformPermission = "platform.clients.read" | "platform.clients.manage" |
  "platform.subscriptions.manage" | "platform.couriers.manage" | "platform.settings.manage" | "platform.audit.read";

export const platformPermissions: Record<PlatformRole, readonly PlatformPermission[]> = {
  SUPER_ADMIN: ["platform.clients.read", "platform.clients.manage", "platform.subscriptions.manage",
    "platform.couriers.manage", "platform.settings.manage", "platform.audit.read"],
  SUPPORT_ADMIN: ["platform.clients.read"],
};
