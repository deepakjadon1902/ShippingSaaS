import { createHash } from "node:crypto";
import { Router, raw } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { uniqueConflict } from "../auth/persistence.js";
import { orderId, providerUnavailable, type Gateway } from "./cashfree.js";
import { schedule } from "./subscriptions.js";

const eventId = z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
const webhook = z.object({ type: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/), data: z.unknown() });
const webhookData = z.object({
  order: z.object({ order_id: orderId }).passthrough().optional(),
  payment: z.object({ cf_payment_id: z.union([z.number(), z.string()]), order_id: orderId.optional() }).passthrough().optional(),
  refund: z.object({ cf_payment_id: z.union([z.number(), z.string()]), order_id: orderId.optional() }).passthrough().optional(),
}).passthrough();

export function createWebhookRouter(db: PrismaClient, gateway?: Gateway) {
  const router = Router();
  router.post("/cashfree", raw({ type: "application/json", limit: "128kb", inflate: false }), async (req, res) => {
    if (!gateway) throw providerUnavailable();
    const rawBody = Buffer.isBuffer(req.body) ? req.body : undefined;
    const timestamp = req.get("x-webhook-timestamp") ?? "";
    if (!rawBody || !gateway.verifyWebhook(rawBody, timestamp, req.get("x-webhook-signature") ?? "")) {
      throw new ApiError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed.");
    }
    let payload: unknown;
    try { payload = JSON.parse(rawBody.toString("utf8")); } catch { payload = undefined; }
    const parsed = webhook.safeParse(payload);
    const details = parsed.success ? webhookData.safeParse(parsed.data.data).data : undefined;
    if (!parsed.success || !details) {
      throw new ApiError(422, "INVALID_WEBHOOK_EVENT", "The webhook envelope could not be accepted.");
    }
    const kind = parsed.data.type;
    const providerPaymentId = details.payment?.cf_payment_id !== undefined ? String(details.payment.cf_payment_id) :
      details.refund?.cf_payment_id !== undefined ? String(details.refund.cf_payment_id) : undefined;
    const providerOrderId = details.order?.order_id || details.payment?.order_id || details.refund?.order_id;
    const missingResource = !providerPaymentId || !providerOrderId;
    const digest = createHash("sha256").update(rawBody).digest("hex");
    const identifier = eventId.safeParse(req.get("x-webhook-id") || req.get("x-idempotency-key") || `cashfree_${digest}`);
    if (!identifier.success) throw new ApiError(422, "INVALID_WEBHOOK_EVENT", "The webhook identifier could not be accepted.");
    try {
      await db.$transaction(async (tx) => {
        const row = await tx.billingWebhook.create({ data: { providerEventId: identifier.data, digest, kind, paymentId: providerPaymentId, providerOrderId,
          ...((!providerPaymentId || !providerOrderId) && { processedAt: new Date(), outcome: missingResource ? "INVALID_PAYLOAD" : "IGNORED" }) } });
        if (providerPaymentId && providerOrderId) await schedule(tx, "WEBHOOK", row.id, `webhook:${row.id}`);
      });
    } catch (error) {
      if (!uniqueConflict(error)) throw error;
      const duplicate = await db.billingWebhook.findFirst({ where: { OR: [{ providerEventId: identifier.data }, { digest }] } });
      if (!duplicate || duplicate.digest !== digest) throw new ApiError(409, "WEBHOOK_EVENT_CONFLICT", "The webhook ID was already received.");
    }
    res.status(202).end();
  });
  return router;
}
