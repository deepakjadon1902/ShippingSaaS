import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import type { BillingJob, NotificationEmail, Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { NotificationDeliveryState } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { finishJob, maxJobAttempts } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { mandatoryCategories, renderTemplate, type NotificationCategory } from "./templates.js";

export type NotificationDb = PrismaClient | Prisma.TransactionClient;
export type NotificationEventInput = {
  eventKey: string;
  tenantId?: string;
  category: NotificationCategory;
  kind: string;
  title: string;
  body: string;
  link?: string;
  userIds?: string[];
  email?: { templateKey: string; values: Record<string, string> };
  correlationId?: string;
};

const pageLimit = 50;
const stableKey = (userId: string, tenantId: string | undefined, category: string) => `${userId}:${tenantId ?? "global"}:${category}`;
const eventPayload = (input: NotificationEventInput): Prisma.InputJsonObject => ({
  title: input.title, body: input.body, link: input.link ?? null, userIds: input.userIds ?? null,
  email: input.email ? { templateKey: input.email.templateKey, values: input.email.values } : null,
  correlationId: input.correlationId ?? randomUUID(),
});

export async function emitNotification(db: Prisma.TransactionClient, input: NotificationEventInput) {
  if (input.title.length > 180 || input.body.length > 500) throw new ApiError(422, "NOTIFICATION_TOO_LARGE", "The notification content is too long.");
  const existing = await db.notificationEvent.findUnique({ where: { eventKey: input.eventKey } });
  if (existing) return existing;
  const event = await db.notificationEvent.create({ data: {
    eventKey: input.eventKey, tenantId: input.tenantId, category: input.category, kind: input.kind,
    payload: eventPayload(input),
  } });
  await schedule(db, "NOTIFICATION_DISPATCH", event.id, `notification-event:${event.id}`);
  return event;
}

function payloadOf(value: Prisma.JsonValue) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid notification payload");
  return value as Record<string, unknown>;
}

async function preference(db: Prisma.TransactionClient, userId: string, tenantId: string | undefined, category: NotificationCategory) {
  const row = await db.notificationPreference.findUnique({ where: { scopeKey: stableKey(userId, tenantId, category) } });
  return { inApp: mandatoryCategories.has(category) || row?.inAppEnabled !== false, email: mandatoryCategories.has(category) || row?.emailEnabled !== false };
}

async function createEmail(tx: Prisma.TransactionClient, eventId: string, notificationId: string | undefined, tenantId: string | undefined,
  userId: string, recipient: string, category: NotificationCategory, title: string, body: string, email: { templateKey: string; values: Record<string, string> }, correlationId: string) {
  const rendered = renderTemplate(email.templateKey, { ...email.values, title, body });
  try {
    const row = await tx.notificationEmail.create({ data: {
      eventId, notificationId, tenantId, userId, templateKey: rendered.key, templateVersion: rendered.version,
      recipient, subject: rendered.subject, textBody: rendered.text, htmlBody: rendered.html,
      idempotencyKey: `notification-email:${eventId}:${userId}`, correlationId, nextAttemptAt: new Date(),
    } });
    await schedule(tx, "EMAIL_DELIVERY", row.id, `notification-email:${row.id}`);
  } catch (error) {
    if (!(error instanceof Error) || !/Unique constraint|P2002/i.test(error.message)) throw error;
  }
}

export async function runNotificationDispatch(db: PrismaClient, job: BillingJob) {
  try {
    const event = await db.notificationEvent.findUniqueOrThrow({ where: { id: job.subjectId } });
    const payload = payloadOf(event.payload);
    const result = await finishJob(db, job, event.tenantId ?? undefined, async (tx) => {
      const recipients = Array.isArray(payload.userIds) && payload.userIds.every((id) => typeof id === "string")
        ? await tx.user.findMany({ where: { id: { in: payload.userIds as string[] }, ...(event.tenantId ? {
          tenantMemberships: { some: { tenantId: event.tenantId, status: "ACTIVE" } },
        } : {}) }, select: { id: true, email: true } })
        : event.tenantId ? await tx.user.findMany({ where: { tenantMemberships: { some: { tenantId: event.tenantId, status: "ACTIVE" } } }, select: { id: true, email: true } }) : [];
      const category = event.category as NotificationCategory;
      const emailInput = payload.email && typeof payload.email === "object" && !Array.isArray(payload.email)
        ? payload.email as { templateKey: string; values: Record<string, string> } : undefined;
      const correlationId = typeof payload.correlationId === "string" ? payload.correlationId : randomUUID();
      for (const recipient of recipients) {
        const enabled = await preference(tx, recipient.id, event.tenantId ?? undefined, category);
        let notificationId: string | undefined;
        if (enabled.inApp) {
          try {
            const row = await tx.notification.create({ data: { eventId: event.id, tenantId: event.tenantId, userId: recipient.id, category,
              title: String(payload.title ?? "Notification"), body: String(payload.body ?? ""), link: typeof payload.link === "string" ? payload.link : null } });
            notificationId = row.id;
          } catch (error) { if (!(error instanceof Error) || !/Unique constraint|P2002/i.test(error.message)) throw error; }
        }
        if (enabled.email && emailInput) await createEmail(tx, event.id, notificationId, event.tenantId ?? undefined, recipient.id, recipient.email,
          category, String(payload.title ?? "Notification"), String(payload.body ?? ""), emailInput, correlationId);
      }
      await tx.notificationEvent.update({ where: { id: event.id }, data: { state: "PROCESSED", processedAt: new Date(), lastError: null } });
    });
    return result === false ? { ok: false as const, code: "NOTIFICATION_JOB_LEASE_LOST" } : { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: error instanceof ApiError ? error.code : "NOTIFICATION_DISPATCH_FAILED" };
  }
}

export type EmailSenderResult = { state: "SENT" | "UNKNOWN" | "FAILED"; providerMessageId?: string; retryable?: boolean; error?: string };
export type EmailSender = (email: NotificationEmail) => Promise<EmailSenderResult>;

export function createResendSender(mail: { apiKey: string; from: string } | undefined): EmailSender {
  return async (email) => {
    if (!mail) return { state: "UNKNOWN", error: "EMAIL_PROVIDER_UNCONFIGURED" };
    try {
      const response = await fetch("https://api.resend.com/emails", { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${mail.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": email.idempotencyKey },
        body: JSON.stringify({ from: mail.from, to: [email.recipient], subject: email.subject, text: email.textBody, html: email.htmlBody }) });
      const body = await response.json().catch(() => ({})) as { id?: string };
      if (response.ok) return { state: "SENT", providerMessageId: body.id };
      return { state: "FAILED", retryable: response.status === 408 || response.status === 429 || response.status >= 500, error: `EMAIL_PROVIDER_${response.status}` };
    } catch { return { state: "FAILED", retryable: true, error: "EMAIL_PROVIDER_UNAVAILABLE" }; }
  };
}

export async function runEmailDeliveryJob(db: PrismaClient, job: BillingJob, sender: EmailSender) {
  const row = await db.notificationEmail.findUnique({ where: { id: job.subjectId } });
  if (!row || ["DELIVERED", "BOUNCED", "SUPPRESSED"].includes(row.state)) return { ok: true as const };
  const result = await sender(row);
  const retryAt = new Date(Date.now() + Math.min(3_600_000, 30_000 * 2 ** Math.max(0, job.attempts - 1)));
  const completed = await finishJob(db, job, row.tenantId ?? undefined, async (tx) => {
    if (result.state === "SENT") await tx.notificationEmail.update({ where: { id: row.id }, data: { state: "SENT", sentAt: new Date(), providerMessageId: result.providerMessageId, lastError: null } });
    else if (result.state === "UNKNOWN") await tx.notificationEmail.update({ where: { id: row.id }, data: { state: "UNKNOWN", lastError: result.error ?? "EMAIL_PROVIDER_UNCONFIGURED" } });
    else await tx.notificationEmail.update({ where: { id: row.id }, data: { state: result.retryable && job.attempts < maxJobAttempts ? "QUEUED" : "FAILED", lastError: result.error } });
    return result.state === "FAILED" && result.retryable && job.attempts < maxJobAttempts ? { retryAt, code: result.error ?? "EMAIL_DELIVERY_FAILED", dead: false } : undefined;
  });
  return completed === false ? { ok: false as const, code: "EMAIL_JOB_LEASE_LOST" } : { ok: true as const };
}

const rank: Record<NotificationDeliveryState, number> = { QUEUED: 0, PROCESSING: 1, UNKNOWN: 1, SENT: 2, FAILED: 2, DELIVERED: 3, BOUNCED: 3, SUPPRESSED: 3 };
export async function applyDeliveryEvent(db: PrismaClient, input: { providerEventId: string; providerMessageId: string; state: NotificationDeliveryState; occurredAt?: Date; detail?: Prisma.InputJsonObject }) {
  const email = await db.notificationEmail.findFirst({ where: { providerMessageId: input.providerMessageId } });
  const event = await db.notificationDeliveryEvent.create({ data: { providerEventId: input.providerEventId, emailId: email?.id, state: input.state, occurredAt: input.occurredAt, detail: input.detail } }).catch((error) => {
    if (error instanceof Error && /Unique constraint|P2002/i.test(error.message)) return null;
    throw error;
  });
  if (!event || !email || rank[input.state] < rank[email.state]) return event;
  await db.notificationEmail.update({ where: { id: email.id }, data: { state: input.state, deliveredAt: input.state === "DELIVERED" ? new Date() : undefined } });
  return event;
}

export async function listNotifications(db: NotificationDb, userId: string, tenantId: string, cursor?: string) {
  const rows = await db.notification.findMany({ where: { userId, tenantId, ...(cursor ? { id: { lt: cursor } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageLimit + 1 });
  return { items: rows.slice(0, pageLimit), nextCursor: rows.length > pageLimit ? rows[pageLimit - 1]?.id ?? null : null };
}
export async function unreadCount(db: NotificationDb, userId: string, tenantId: string) { return db.notification.count({ where: { userId, tenantId, readAt: null } }); }
export async function markRead(db: NotificationDb, userId: string, tenantId: string, id: string) { return db.notification.updateMany({ where: { id, userId, tenantId, readAt: null }, data: { readAt: new Date() } }); }
export async function markAllRead(db: NotificationDb, userId: string, tenantId: string) { return db.notification.updateMany({ where: { userId, tenantId, readAt: null }, data: { readAt: new Date() } }); }
export async function preferences(db: NotificationDb, userId: string, tenantId: string) {
  return db.notificationPreference.findMany({ where: { userId, tenantId }, orderBy: { category: "asc" } });
}
export async function setPreference(db: NotificationDb, userId: string, tenantId: string, category: NotificationCategory, inAppEnabled: boolean, emailEnabled: boolean) {
  if (mandatoryCategories.has(category) && (!inAppEnabled || !emailEnabled)) throw new ApiError(422, "NOTIFICATION_MANDATORY", "Security and account notifications cannot be disabled.");
  return db.notificationPreference.upsert({ where: { scopeKey: stableKey(userId, tenantId, category) }, create: { userId, tenantId, scopeKey: stableKey(userId, tenantId, category), category, inAppEnabled, emailEnabled }, update: { inAppEnabled, emailEnabled } });
}
export function verifyWebhookSignature(raw: string, signature: string, secret: string) {
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
