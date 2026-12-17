import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, TrackingSync } from "../../generated/prisma/client.js";
import type { TrackingSource, TrackingStatus } from "../../generated/prisma/enums.js";
import type { ProviderAdapter, Secrets } from "../shipments/providers.js";
import { terminalTracking } from "../shipments/lifecycle.js";

export const eventLimit = 100;
export const webhookLimit = 32 * 1024;
const providerEvent = z.object({
  code: z.string().trim().min(1).max(64),
  description: z.string().max(240).optional(),
  location: z.string().max(120).optional(),
  occurredAt: z.iso.datetime({ offset: true }).max(40).optional(),
  providerDate: z.iso.date().optional(),
  providerEventId: z.string().trim().min(1).max(128).optional(),
}).refine((event) => !event.occurredAt || !event.providerDate);
export const eventBatch = z.array(providerEvent).max(eventLimit);
export const webhookEnvelope = z.object({
  awb: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,95}$/),
  providerRef: z.string().trim().min(1).max(128).optional(),
  deliveryId: z.string().trim().min(1).max(128).optional(),
  events: eventBatch,
});

const ranks = {
  UNKNOWN: 0, EXCEPTION: 0, BOOKED: 1, PICKUP_SCHEDULED: 2, PICKED_UP: 3, IN_TRANSIT: 4,
  OUT_FOR_DELIVERY: 5, DELIVERY_ATTEMPTED: 5, RTO_INITIATED: 6, RTO_IN_TRANSIT: 7,
  DELIVERED: 8, RTO_DELIVERED: 8,
} satisfies Record<TrackingStatus, number>;
export const terminal = terminalTracking;
export const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

function safeText(value: string | undefined, secrets: Secrets, maskNumbers = true) {
  if (!value || Object.values(secrets).some((secret) => value.toLowerCase().includes(secret.toLowerCase()))) return null;
  const redacted = value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/<[^>]*>/g, "").replace(/[<>]/g, "")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "[redacted]")
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, "[redacted]");
  return (maskNumbers ? redacted.replace(/(?:\+?\d[ ().-]*){8,}/g, "[redacted]") : redacted).trim() || null;
}

const storedEvent = z.strictObject({
  code: z.string().min(1).max(64), status: z.enum(Object.keys(ranks) as [TrackingStatus, ...TrackingStatus[]]),
  description: z.string().max(240).nullable(), location: z.string().max(120).nullable(),
  occurredAt: z.iso.datetime().nullable(), providerDate: z.iso.date().nullable(),
  providerTimestamp: z.iso.datetime({ offset: true }).max(40).nullable(),
  providerEventId: z.string().max(128).nullable(), eventKey: z.string().length(64).nullable(),
});
export const storedBatch = z.array(storedEvent).max(eventLimit);
type StoredEvent = z.infer<typeof storedEvent>;

export function prepareEvents(data: unknown, adapter: ProviderAdapter, secrets: Secrets): StoredEvent[] {
  return storedBatch.parse(eventBatch.parse(data).map((event) => {
    const code = safeText(event.code, secrets, false);
    const status = code ? adapter.normalizeTrackingStatus?.(event.code) : undefined;
    return {
      code: code?.slice(0, 64) ?? "[redacted]", status: status && Object.hasOwn(ranks, status) ? status : "UNKNOWN",
      description: safeText(event.description, secrets)?.slice(0, 240) ?? null,
      location: safeText(event.location, secrets)?.slice(0, 120) ?? null,
      occurredAt: event.occurredAt ? new Date(event.occurredAt).toISOString() : null,
      providerTimestamp: event.occurredAt ?? null, providerDate: event.providerDate ?? null,
      providerEventId: safeText(event.providerEventId, secrets, false)?.slice(0, 128) ?? null,
      eventKey: event.providerEventId ? sha(event.providerEventId) : null,
    };
  }));
}

type Binding = Pick<TrackingSync, "tenantId" | "providerId" | "shipmentId">;
export function trackBinding(row: { tenantId: string; providerId: string; id: string }): Binding {
  return { tenantId: row.tenantId, providerId: row.providerId, shipmentId: row.id };
}

export async function ensureSync(tx: Prisma.TransactionClient, binding: Binding) {
  return tx.trackingSync.upsert({ where: { tenantId_providerId_shipmentId: binding }, create: binding, update: {} });
}

export async function reconcile(tx: Prisma.TransactionClient, binding: Binding, source: TrackingSource, events: StoredEvent[]) {
  const records = events.map(({ eventKey, providerTimestamp, status, occurredAt, ...payload }) => ({
    ...binding, source, ...payload, status, occurredAt: occurredAt ? new Date(occurredAt) : null,
    rank: ranks[status], payload: { ...payload, occurredAt: providerTimestamp }, eventKey,
    fingerprint: sha(JSON.stringify([payload.code, occurredAt, payload.providerDate, payload.description, payload.location])),
  }));
  const { count } = records.length ? await tx.trackingEvent.createMany({ data: records, skipDuplicates: true }) : { count: 0 };
  const scope = { ...binding, occurredAt: { lte: new Date() } };
  const order = [{ occurredAt: "desc" }, { fingerprint: "asc" }] as const;
  const milestone = await tx.trackingEvent.findFirst({ where: { ...scope, rank: { gt: 0 } },
    orderBy: [{ rank: "desc" }, ...order], select: { status: true, occurredAt: true, rank: true } });
  const exception = !milestone || milestone.rank < ranks.RTO_INITIATED
    ? await tx.trackingEvent.findFirst({ where: { ...scope, status: "EXCEPTION" },
      orderBy: [...order], select: { status: true, occurredAt: true } })
    : null;
  const current = exception?.occurredAt && (!milestone?.occurredAt || exception.occurredAt > milestone.occurredAt)
    ? exception : milestone;
  return { count, status: current?.status ?? "BOOKED" as const, statusAt: current?.occurredAt ?? null };
}
