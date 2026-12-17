import { z } from "zod";
import { api } from "./browser-api";
import { sessionMutation } from "./auth-api";

const summary = z.object({ events: z.number(), deliveries: z.record(z.string(), z.number()) });
const delivery = z.object({ id: z.uuid(), tenantId: z.uuid().nullable(), recipient: z.string(), templateKey: z.string(),
  templateVersion: z.number(), state: z.string(), attempts: z.number(), lastError: z.string().nullable(), providerMessageId: z.string().nullable(),
  createdAt: z.string(), sentAt: z.string().nullable(), deliveredAt: z.string().nullable(), tenant: z.object({ name: z.string() }).nullable() });
const page = z.object({ items: z.array(delivery), nextCursor: z.string().nullable() });

export type PlatformDelivery = z.infer<typeof delivery>;

export const platformNotificationsApi = {
  summary: (signal: AbortSignal) => api.request("/platform/communications/summary", summary, { signal }),
  deliveries: (signal: AbortSignal, cursor?: string) => {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return api.request(`/platform/communications${query}`, page, { signal });
  },
  retry: (id: string) => sessionMutation(`/platform/communications/${encodeURIComponent(id)}/retry`, z.object({ id: z.uuid(), state: z.literal("QUEUED") }), "POST"),
};
