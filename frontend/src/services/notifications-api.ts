import { z } from "zod";
import { api } from "./browser-api";
import { sessionMutation } from "./auth-api";

const item = z.object({ id: z.uuid(), category: z.string(), title: z.string(), body: z.string(), link: z.string().nullable(), readAt: z.string().nullable(), createdAt: z.string() });
const page = z.object({ items: z.array(item), nextCursor: z.string().nullable() });
const preference = z.object({ category: z.string(), inAppEnabled: z.boolean(), emailEnabled: z.boolean() });

export const notificationsApi = {
  list: (tenant: string, signal: AbortSignal, cursor?: string) => api.request(`/tenants/${tenant}/notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, page, { signal }),
  unread: (tenant: string, signal: AbortSignal) => api.request(`/tenants/${tenant}/notifications/unread-count`, z.object({ count: z.number() }), { signal }),
  read: (tenant: string, id: string) => sessionMutation(`/tenants/${encodeURIComponent(tenant)}/notifications/${encodeURIComponent(id)}/read`, z.object({ updated: z.number() }), "POST"),
  readAll: (tenant: string) => sessionMutation(`/tenants/${encodeURIComponent(tenant)}/notifications/read-all`, z.object({ updated: z.number() }), "POST"),
  preferences: (tenant: string, signal: AbortSignal) => api.request(`/tenants/${tenant}/notification-preferences`, z.array(preference), { signal }),
  setPreference: (tenant: string, value: { category: string; inAppEnabled: boolean; emailEnabled: boolean }) => sessionMutation(`/tenants/${encodeURIComponent(tenant)}/notification-preferences`, preference, "PATCH", value),
};
export type NotificationItem = z.infer<typeof item>;
