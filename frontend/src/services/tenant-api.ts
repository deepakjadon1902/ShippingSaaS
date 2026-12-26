import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

export const roles = z.enum(["OWNER", "MANAGER", "OPERATOR", "VIEWER"]);
const tenant = z.object({ id: z.uuid(), name: z.string(), status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "ARCHIVED"]),
  verificationStatus: z.enum(["PENDING_VERIFICATION", "VERIFIED", "REJECTED", "ADDITIONAL_INFORMATION_REQUIRED", "SUSPENDED"]).optional() });
const profile = tenant.extend({
  legalName: z.string().nullable(), contactEmail: z.string().nullable(), contactPhone: z.string().nullable(), addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(), city: z.string().nullable(), region: z.string().nullable(), postalCode: z.string().nullable(),
  country: z.string().nullable(), website: z.string().nullable(), description: z.string().nullable(), taxId: z.string().nullable(),
  createdAt: z.string(), updatedAt: z.string(),
});
const context = z.object({ tenant: profile, userId: z.uuid(), role: roles, permissions: z.array(z.string()), assignableRoles: z.array(roles),
  subscriptionState: z.enum(["PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "EXPIRED", "CANCELLED", "SUSPENDED"]).nullable().optional(), paidAccess: z.boolean().optional() });
const entry = z.object({ tenant, role: roles });
const member = z.object({
  userId: z.uuid(), role: roles, status: z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]),
  user: z.object({ name: z.string(), email: z.string() }),
});
const invitation = z.object({
  id: z.uuid(), email: z.string(), role: roles, expiresAt: z.string(),
  status: z.enum(["PENDING", "EXPIRED", "REVOKED", "ACCEPTED"]),
});
const invited = z.object({ invitation, token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const audit = z.object({ id: z.uuid(), action: z.string(), actorId: z.uuid().nullable(), requestId: z.uuid(), detail: z.unknown().nullable(), createdAt: z.string(), actor: z.object({ name: z.string(), email: z.string() }).nullable() });

export type TenantContext = z.infer<typeof context>;
export type TenantRole = z.infer<typeof roles>;
export type TeamMember = z.infer<typeof member>;
export type BusinessInput = { name?: string; legalName?: string | null; contactEmail?: string | null; contactPhone?: string | null;
  addressLine1?: string | null; addressLine2?: string | null; city?: string | null; region?: string | null; postalCode?: string | null;
  country?: string | null; website?: string | null; description?: string | null; taxId?: string | null };
const businessPath = (id: string) => `/tenants/${encodeURIComponent(id)}`;
const memberPath = (id: string, userId: string) => `${businessPath(id)}/members/${encodeURIComponent(userId)}`;

function listing<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, cursor?: string) {
  return api.request(cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path,
    z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}

export const tenantApi = {
  list: (signal: AbortSignal, cursor?: string) => listing("/tenants", entry, signal, cursor),
  active: (signal: AbortSignal) => api.request("/tenants/active", context.nullable(), { signal }),
  read: (id: string, signal: AbortSignal) => api.request(businessPath(id), context, { signal }),
  create: (data: BusinessInput) => sessionMutation("/tenants", profile, "POST", data),
  select: (tenantId: string) => sessionMutation("/tenants/select", context, "POST", { tenantId }),
  update: (id: string, data: BusinessInput) => sessionMutation(businessPath(id), profile, "PATCH", data),
  archive: (id: string) => sessionMutation(businessPath(id), z.void(), "DELETE"),
  members: (id: string, signal: AbortSignal, cursor?: string) => listing(`${businessPath(id)}/members`, member, signal, cursor),
  changeMember: (id: string, userId: string, data: { role?: TenantRole; status?: "ACTIVE" | "SUSPENDED" }) =>
    sessionMutation(memberPath(id, userId), member, "PATCH", data),
  removeMember: (id: string, userId: string) => sessionMutation(memberPath(id, userId), z.void(), "DELETE"),
  audit: (id: string, signal: AbortSignal, cursor?: string) => listing(`${businessPath(id)}/audit`, audit, signal, cursor),
  invitations: (id: string, signal: AbortSignal, cursor?: string) =>
    listing(`${businessPath(id)}/invitations`, invitation, signal, cursor),
  invite: (id: string, data: { email: string; role: TenantRole }) =>
    sessionMutation(`${businessPath(id)}/invitations`, invited, "POST", data),
  revokeInvitation: (id: string, invitationId: string) =>
    sessionMutation(`${businessPath(id)}/invitations/${encodeURIComponent(invitationId)}`, z.void(), "DELETE"),
  accept: (token: string) => sessionMutation("/tenants/invitations/accept", tenant, "POST", { token }),
};
