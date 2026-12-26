import { Router, raw } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { uniqueConflict } from "../auth/persistence.js";
import { validate } from "../auth/validation.js";
import { type CourierRuntime, unlock, verifyCapability } from "../shipments/credentials.js";
import { courierCall } from "../shipments/telemetry.js";
import { empty, id } from "../tenancy/http.js";
import { lockTenant } from "../tenancy/scope.js";
import { ensureSync, prepareEvents, sha, trackBinding, webhookEnvelope, webhookLimit } from "./events.js";
import { authorizeTracking, findShipment, recordInvalidWebhook } from "./sync.js";

const unavailable = () => new ApiError(404, "TRACKING_WEBHOOK_UNAVAILABLE", "This tracking webhook is unavailable.");
const invalidPayload = () => new ApiError(422, "INVALID_TRACKING_PAYLOAD", "The tracking webhook payload could not be accepted.");

export function createTrackingWebhooks(db: PrismaClient, runtime: CourierRuntime) {
  const router = Router();
  router.post("/:credentialId", raw({ type: () => true, limit: webhookLimit, inflate: false }), async (req, res) => {
    const credentialId = validate(id, req.params.credentialId);
    validate(empty, req.query);
    const credential = await db.courierCredential.findUnique({ where: { id: credentialId },
      include: { assignment: { include: { provider: { include: { capabilities: { where: { kind: "WEBHOOKS" } } } } } } } });
    const provider = credential?.assignment.provider;
    const adapter = provider && verifyCapability(runtime, provider.code, provider.capabilities, "WEBHOOKS");
    if (!credential?.activeSlot || credential.environment !== runtime.environment || !credential.assignment.active || !provider?.enabled ||
      !adapter?.verifyWebhook || !adapter.parseTrackingWebhook || !runtime.vault) throw unavailable();
    const secrets = unlock(runtime, adapter, credential);
    const bytes: unknown = req.body;
    let signed = false;
    if (Buffer.isBuffer(bytes) && bytes.length > 0) {
      try {
        const requestId = String(res.getHeader("X-Request-ID"));
        signed = await courierCall(runtime, adapter, "WEBHOOKS", requestId, (signal) => adapter.verifyWebhook!(bytes, req.headers, {
          secrets, signal, environment: runtime.environment, requestId, reference: credential.id,
        }), (verified) => ({ outcome: verified === true ? "SUCCESS" : "INVALID_SIGNATURE" })) === true;
      } catch { /* All verifier failures produce the same response. */ }
    }
    if (!signed || !Buffer.isBuffer(bytes)) {
      await recordInvalidWebhook(db, credential.providerId, credential.environment);
      throw new ApiError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed.");
    }

    let envelope;
    let events;
    try {
      envelope = webhookEnvelope.parse(adapter.parseTrackingWebhook(bytes));
      events = prepareEvents(envelope.events, adapter, secrets);
      if (Buffer.byteLength(JSON.stringify(events)) > webhookLimit) throw invalidPayload();
    } catch { throw invalidPayload(); }
    const digest = sha(bytes);
    const deliveryKey = envelope.deliveryId ? sha(envelope.deliveryId) : digest;
    try {
      await db.$transaction(async (tx) => {
        await lockTenant(tx, credential.tenantId);
        const match = await tx.shipment.findFirst({ where: {
          tenantId: credential.tenantId, providerId: credential.providerId, environment: runtime.environment,
          awbKey: envelope.awb.toUpperCase(),
        }, select: { id: true } });
        const shipment = match && await findShipment(tx, match.id, credential.tenantId);
        const access = shipment && await authorizeTracking(tx, runtime, shipment, "WEBHOOK");
        if (!shipment || access?.credential?.id !== credentialId ||
          (envelope.providerRef && envelope.providerRef !== shipment.providerRef)) throw unavailable();
        const binding = trackBinding(shipment);
        await ensureSync(tx, binding);
        const delivery = await tx.trackingDelivery.create({ data: { ...binding, credentialId, digest, deliveryKey, payload: events } });
        await tx.billingJob.create({ data: { kind: "TRACKING_WEBHOOK", subjectId: delivery.id,
          dedupeKey: `tracking-webhook:${delivery.id}`, runAt: new Date() } });
      }, { isolationLevel: "ReadCommitted" });
    } catch (error) {
      if (!uniqueConflict(error)) throw error;
      const duplicate = await db.trackingDelivery.findFirst({ where: { credentialId, OR: [{ digest }, { deliveryKey }] },
        select: { digest: true } });
      if (duplicate?.digest !== digest) throw new ApiError(409, "TRACKING_WEBHOOK_CONFLICT", "The webhook delivery identifier was already received.");
    }
    const status = adapter.trackingWebhookAckStatus;
    res.status(status === 200 || status === 204 ? status : 202).end();
  });
  return router;
}
