import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

const platformRole = z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"]);
const membership = z.object({ role: z.enum(["OWNER", "MANAGER", "OPERATOR", "VIEWER"]), status: z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]), tenant: z.object({ id: z.uuid(), name: z.string(), status: z.string() }) });
const user = z.object({ id: z.uuid(), name: z.string(), email: z.string(), emailVerifiedAt: z.string().nullable(), createdAt: z.string(), platformRole: z.object({ role: platformRole, grantedAt: z.string() }).nullable(), tenantMemberships: z.array(membership) });
const page = z.object({ items: z.array(user), nextCursor: z.string().nullable() });
const invitation = z.object({ id: z.uuid(), email: z.string(), role: z.enum(["MANAGER", "OPERATOR", "VIEWER"]), status: z.string(), expiresAt: z.string(), acceptedAt: z.string().nullable(), createdAt: z.string(), tenant: z.object({ id: z.uuid(), name: z.string(), status: z.string() }), issuer: z.object({ user: z.object({ name: z.string(), email: z.string() }) }) });
const audit = z.object({ id: z.uuid(), tenantId: z.uuid(), action: z.string(), actorId: z.uuid().nullable(), requestId: z.uuid(), detail: z.unknown().nullable(), createdAt: z.string(), tenant: z.object({ id: z.uuid(), name: z.string() }), actor: z.object({ name: z.string(), email: z.string() }).nullable() });

export const platformAccessApi = {
  users: (signal: AbortSignal, cursor?: string, q?: string) => {
    const params = new URLSearchParams(); if (cursor) params.set("cursor", cursor); if (q) params.set("q", q);
    return api.request(`/platform/users?${params}`, page, { signal });
  },
  invitations: (signal: AbortSignal, cursor?: string) => api.request(`/platform/invitations?${cursor ? `cursor=${encodeURIComponent(cursor)}` : ""}`, z.object({ items: z.array(invitation), nextCursor: z.string().nullable() }), { signal }),
  audit: (signal: AbortSignal, cursor?: string) => api.request(`/platform/access-audit?${cursor ? `cursor=${encodeURIComponent(cursor)}` : ""}`, z.object({ items: z.array(audit), nextCursor: z.string().nullable() }), { signal }),
  setRole: (userId: string, role: "SUPER_ADMIN" | "SUPPORT_ADMIN" | null) => sessionMutation(`/platform/users/${encodeURIComponent(userId)}/platform-role`, z.object({ id: z.uuid(), role: platformRole.nullable() }), "PATCH", { role }),
};
