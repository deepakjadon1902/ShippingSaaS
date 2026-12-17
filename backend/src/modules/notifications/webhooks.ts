import express, { Router } from "express";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { applyDeliveryEvent, verifyWebhookSignature } from "./service.js";
import { z } from "zod";

const delivery = z.strictObject({
  providerEventId: z.string().min(1).max(180),
  providerMessageId: z.string().min(1).max(180),
  state: z.enum(["QUEUED", "PROCESSING", "SENT", "DELIVERED", "BOUNCED", "FAILED", "SUPPRESSED", "UNKNOWN"]),
  occurredAt: z.string().datetime().optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Provider adapters should normalize their callback to this small, signed
 * contract. The raw body is verified before JSON parsing so delivery events
 * cannot be forged or replayed into a different payload.
 */
export function createNotificationWebhookRouter(db: PrismaClient, secret: string | undefined) {
  const router = Router();
  router.post("/notifications/delivery", express.raw({ type: "application/json", limit: "64kb", inflate: false }), async (req, res) => {
    if (!secret) throw new ApiError(503, "NOTIFICATION_WEBHOOK_UNCONFIGURED", "Notification delivery webhooks are not configured.");
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
    const signature = req.header("X-Notification-Signature") ?? "";
    if (!verifyWebhookSignature(raw, signature, secret)) throw new ApiError(401, "NOTIFICATION_WEBHOOK_INVALID", "The notification webhook signature is invalid.");
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new ApiError(422, "NOTIFICATION_WEBHOOK_INVALID", "The notification webhook payload is invalid JSON."); }
    const input = delivery.parse(parsed);
    const event = await applyDeliveryEvent(db, {
      ...input,
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : undefined,
      detail: input.detail as Prisma.InputJsonObject | undefined,
    });
    res.json({ data: { accepted: true, duplicate: event === null } });
  });
  return router;
}
