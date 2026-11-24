import { createHash } from "node:crypto";
import { Router, raw } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { uniqueConflict } from "../auth/persistence.js";
import { paymentId, providerUnavailable, type Gateway } from "./razorpay.js";
import { schedule } from "./subscriptions.js";

const eventId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const webhook = z.object({ entity: z.literal("event"), account_id: z.string(),
  event: z.string().regex(/^[a-z_.]{1,64}$/), payload: z.unknown() });
const paymentEvent = z.object({ payment: z.object({ entity: z.object({ id: paymentId }) }) });
const refundEvent = z.object({ refund: z.object({ entity: z.object({ payment_id: paymentId }) }) });
const paymentEvents = new Set(["payment.authorized", "payment.captured", "payment.failed"]);

export function createWebhookRouter(db: PrismaClient, gateway?: Gateway) {
  const router = Router();
  router.post("/razorpay", raw({ type: "application/json", limit: "128kb", inflate: false }), async (req, res) => {
    if (!gateway) throw providerUnavailable();
    if (!Buffer.isBuffer(req.body) || !gateway.verifyWebhook(req.body, req.get("X-Razorpay-Signature") ?? "")) {
      throw new ApiError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed.");
    }
    const identifier = eventId.safeParse(req.get("X-Razorpay-Event-Id"));
    let payload: unknown;
    try { payload = JSON.parse(req.body.toString("utf8")); } catch { payload = undefined; }
    const parsed = webhook.safeParse(payload);
    if (!identifier.success || !parsed.success || parsed.data.account_id !== gateway.accountId) {
      throw new ApiError(422, "INVALID_WEBHOOK_EVENT", "The webhook envelope could not be accepted.");
    }
    const kind = parsed.data.event;
    let providerPaymentId: string | undefined;
    if (paymentEvents.has(kind)) providerPaymentId = paymentEvent.safeParse(parsed.data.payload).data?.payment.entity.id;
    if (kind === "refund.processed") providerPaymentId = refundEvent.safeParse(parsed.data.payload).data?.refund.entity.payment_id;
    const missingResource = !providerPaymentId && (paymentEvents.has(kind) || kind === "refund.processed");
    const digest = createHash("sha256").update(req.body).digest("hex");
    try {
      await db.$transaction(async (tx) => {
        const row = await tx.billingWebhook.create({ data: { providerEventId: identifier.data, digest, kind, paymentId: providerPaymentId,
          ...(!providerPaymentId && { processedAt: new Date(), outcome: missingResource ? "INVALID_PAYLOAD" : "IGNORED" }) } });
        if (providerPaymentId) await schedule(tx, "WEBHOOK", row.id, `webhook:${row.id}`);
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
