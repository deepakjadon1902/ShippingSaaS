import { z } from "zod";
import { api } from "./browser-api";

const access = z.object({ role: z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"]), permissions: z.array(z.string()) });
const business = z.object({ id: z.uuid(), name: z.string(), status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "ARCHIVED"]),
  createdAt: z.string(), verificationStatus: z.enum(["PENDING_VERIFICATION", "VERIFIED", "REJECTED", "ADDITIONAL_INFORMATION_REQUIRED", "SUSPENDED"]),
  owner: z.object({ id: z.uuid(), name: z.string(), email: z.string(), phone: z.string().nullable() }).nullable(),
  registrationMethod: z.enum(["MANUAL", "GOOGLE"]), subscriptionStatus: z.enum(["PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "EXPIRED", "CANCELLED", "SUSPENDED"]).nullable() });
const pendingRegistration = z.object({ id: z.uuid(), name: z.string(), email: z.string(), phone: z.string().nullable(), businessName: z.string().nullable(),
  emailVerifiedAt: z.string().nullable(), createdAt: z.string(), registrationMethod: z.enum(["MANUAL", "GOOGLE"]), state: z.enum(["EMAIL_UNVERIFIED", "BUSINESS_SETUP_PENDING"]) });
const event = z.object({ id: z.uuid(), action: z.string(), tenantId: z.uuid().nullable(), createdAt: z.string() });
function list<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, values: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return api.request(`${path}?${query}`,
    z.object({ items: z.array(schema), nextCursor: z.string().nullable() }), { signal });
}

export const platformApi = {
  access: (signal: AbortSignal) => api.request("/platform/me", access, { signal }),
  businesses: (signal: AbortSignal, cursor?: string, filters?: { q?: string; status?: string }) =>
    list("/platform/tenants", business, signal, { cursor, ...filters }),
  pendingRegistrations: (signal: AbortSignal, cursor?: string, q?: string) =>
    list("/platform/registrations", pendingRegistration, signal, { cursor, q }),
  audit: (signal: AbortSignal, cursor?: string) => list("/platform/audit", event, signal, { cursor }),
};
