import type { PlatformRole, TenantRole, TenantStatus } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";

const businessRead = ["orders.read", "shipments.read", "tracking.read", "labels.read", "couriers.read", "reports.read", "notifications.read"] as const;
const financialRead = ["financial.read"] as const;
const operations = ["orders.create", "orders.update", "shipments.create", "shipments.update",
  "shipments.book", "shipments.cancel", "labels.create", "labels.print"] as const;
const management = ["tenant.update", "tenant.settings.manage", "settings.manage", "settings.business.manage", "settings.branding.manage", "members.invite", "members.update", "members.remove",
  "orders.delete", "orders.export", "reports.export", "couriers.manage", "financial.import", "financial.manage", "financial.export", "audit.read"] as const;
const support = ["support.read", "support.create", "support.reply", "support.reopen"] as const;
const ownerOnly = ["tenant.delete", "tenant.onboarding.read", "tenant.onboarding.submit", "billing.read", "billing.manage"] as const;
export type TenantPermission = "tenant.read" | "members.read" | (typeof businessRead)[number] | (typeof financialRead)[number] |
  "settings.read" | (typeof operations)[number] | (typeof management)[number] | (typeof support)[number] | (typeof ownerOnly)[number];

export const tenantPermissionRegistry: Readonly<Record<TenantPermission, { label: string; description: string; category: "business" | "management" | "billing" }>> = {
  "tenant.read": { label: "Business profile", description: "View the selected business profile and status.", category: "business" },
  "members.read": { label: "Team directory", description: "View members and their current access state.", category: "management" },
  "orders.read": { label: "Orders", description: "View orders and order history.", category: "business" },
  "shipments.read": { label: "Shipments", description: "View shipments and booking activity.", category: "business" },
  "tracking.read": { label: "Tracking", description: "View tracking timelines and delivery state.", category: "business" },
  "labels.read": { label: "Labels", description: "View generated shipping labels.", category: "business" },
  "couriers.read": { label: "Courier setup", description: "View assigned courier services and capabilities.", category: "business" },
  "reports.read": { label: "Reports", description: "View operational dashboard reports.", category: "business" },
  "notifications.read": { label: "Notifications", description: "View and manage personal notification state.", category: "business" },
  "financial.read": { label: "Financial records", description: "View COD settlement and reconciliation records.", category: "business" },
  "orders.create": { label: "Create orders", description: "Create orders and import workbooks.", category: "business" },
  "orders.update": { label: "Update orders", description: "Edit eligible orders and state transitions.", category: "business" },
  "shipments.create": { label: "Prepare shipments", description: "Prepare shipments from eligible orders.", category: "business" },
  "shipments.update": { label: "Update shipments", description: "Update shipment operation state.", category: "business" },
  "shipments.book": { label: "Book shipments", description: "Send an authorized booking request to a configured courier.", category: "business" },
  "shipments.cancel": { label: "Cancel shipments", description: "Request authorized shipment cancellation.", category: "business" },
  "labels.create": { label: "Generate labels", description: "Queue merchant label generation.", category: "business" },
  "labels.print": { label: "Print labels", description: "Download or print authorized labels.", category: "business" },
  "tenant.update": { label: "Business settings", description: "Update business profile settings.", category: "management" },
  "tenant.settings.manage": { label: "Manage settings", description: "Manage approved business settings.", category: "management" },
  "settings.read": { label: "View settings", description: "View approved business and operational settings.", category: "management" },
  "settings.manage": { label: "Manage settings", description: "Update approved operational and display settings.", category: "management" },
  "settings.business.manage": { label: "Manage business details", description: "Update approved business profile and contact details.", category: "management" },
  "settings.branding.manage": { label: "Manage branding", description: "Update approved merchant branding values.", category: "management" },
  "members.invite": { label: "Invite members", description: "Create, resend and revoke eligible invitations.", category: "management" },
  "members.update": { label: "Change member access", description: "Change eligible team roles or status.", category: "management" },
  "members.remove": { label: "Revoke membership", description: "Remove a member while preserving the business owner safeguard.", category: "management" },
  "orders.delete": { label: "Delete orders", description: "Delete only eligible order records.", category: "management" },
  "orders.export": { label: "Export orders", description: "Export bounded order data.", category: "management" },
  "reports.export": { label: "Export reports", description: "Export bounded operational reports.", category: "management" },
  "couriers.manage": { label: "Manage couriers", description: "Manage assigned courier configuration.", category: "management" },
  "financial.import": { label: "Import remittances", description: "Preview and confirm settlement evidence imports.", category: "management" },
  "financial.manage": { label: "Reconcile finance", description: "Verify, resolve and adjust COD reconciliation records.", category: "management" },
  "financial.export": { label: "Export finance", description: "Download bounded financial statements.", category: "management" },
  "audit.read": { label: "Access history", description: "Review security-relevant membership and invitation history.", category: "management" },
  "support.read": { label: "Support requests", description: "View this business's support requests and merchant-visible history.", category: "management" },
  "support.create": { label: "Create support requests", description: "Open a support request for this business.", category: "management" },
  "support.reply": { label: "Reply to support", description: "Add a merchant-visible reply to an active support request.", category: "management" },
  "support.reopen": { label: "Reopen support requests", description: "Reopen a resolved or closed request with a reason.", category: "management" },
  "tenant.delete": { label: "Archive business", description: "Archive the selected business.", category: "management" },
  "tenant.onboarding.read": { label: "View onboarding", description: "View business approval and onboarding state.", category: "management" },
  "tenant.onboarding.submit": { label: "Submit onboarding", description: "Submit or resubmit business onboarding details.", category: "management" },
  "billing.read": { label: "View billing", description: "View subscription and invoice history.", category: "billing" },
  "billing.manage": { label: "Manage billing", description: "Start or manage subscription billing actions.", category: "billing" },
};

const viewer: readonly TenantPermission[] = ["tenant.read", "members.read", "settings.read", ...businessRead, ...support];
const operator: readonly TenantPermission[] = [...viewer, ...operations];
const manager: readonly TenantPermission[] = [...operator, ...management, ...financialRead];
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
    permission.startsWith("tenant.") || permission.startsWith("members.") || permission.startsWith("billing.") || permission.startsWith("settings."));
  return [];
}

export function checkPermission(permissions: readonly TenantPermission[], required: TenantPermission) {
  if (!permissions.includes(required)) throw forbidden();
}

export const forbidden = () => new ApiError(403, "PERMISSION_DENIED", "You do not have permission for this action.");
export const missing = () => new ApiError(404, "TENANT_RESOURCE_NOT_FOUND", "This business resource was not found.");
export const unavailable = () => new ApiError(403, "TENANT_UNAVAILABLE", "This business is unavailable.");

export type PlatformPermission = "platform.clients.read" | "platform.clients.manage" |
  "platform.subscriptions.manage" | "platform.couriers.manage" | "platform.settings.manage" | "platform.audit.read" |
  "platform.settings.read" |
  "platform.financial.read" | "platform.financial.manage" | "platform.communications.read" | "platform.communications.manage" |
  "platform.roles.manage" | "platform.support.read" | "platform.support.reply" | "platform.support.assign" |
  "platform.support.manage" | "platform.support.internal_note" | "platform.support.export" |
  "operations.jobs.read" | "operations.jobs.retry" | "operations.jobs.cancel" | "operations.jobs.requeue" | "operations.schedules.manage";

export const platformPermissions: Record<PlatformRole, readonly PlatformPermission[]> = {
  SUPER_ADMIN: ["platform.clients.read", "platform.clients.manage", "platform.subscriptions.manage",
    "platform.couriers.manage", "platform.settings.read", "platform.settings.manage", "platform.audit.read", "platform.financial.read", "platform.financial.manage",
    "platform.communications.read", "platform.communications.manage", "platform.roles.manage", "platform.support.read",
    "platform.support.reply", "platform.support.assign", "platform.support.manage", "platform.support.internal_note", "platform.support.export",
    "operations.jobs.read", "operations.jobs.retry", "operations.jobs.cancel", "operations.jobs.requeue", "operations.schedules.manage"],
  SUPPORT_ADMIN: ["platform.clients.read", "platform.settings.read", "platform.financial.read", "platform.communications.read", "platform.support.read",
    "platform.support.reply", "platform.support.assign", "platform.support.manage", "platform.support.internal_note", "platform.support.export",
    "operations.jobs.read"],
};
