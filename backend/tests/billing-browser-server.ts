import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { runBillingJob } from "../src/modules/billing/jobs.js";
import { orderId } from "../src/modules/billing/razorpay.js";
import { createWebhookRouter } from "../src/modules/billing/webhooks.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { billingTestDatabase, gatewayFixture, rawEvent, signature, webhookSignature } from "./razorpay-fixture.js";
import { createCourierFixture, browserCodes, trackingBrowserCodes } from "./courier-fixture.js";
import { createTrackingWebhooks } from "../src/modules/tracking/webhooks.js";
import { browserLabelCode, browserLabelVault } from "./label-browser-fixture.js";

const config = parseEnv(process.env);
if (config.environment !== "test" || config.host !== "127.0.0.1" || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
  process.env.BILLING_BROWSER_FIXTURE !== "1") throw new Error("The browser fixture requires isolated loopback test configuration.");
const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
const auth = parseAuthEnv(process.env, config);
const scope = new TenantScope(db, new Sessions(db, auth));
const session = resolveSession(scope.sessions, false);
const logger = createLogger(config);
const fixture = gatewayFixture();
const gateway = fixture.gateway;
const tracking = process.env.TRACKING_BROWSER_FIXTURE === "1";
const labels = process.env.LABEL_BROWSER_FIXTURE === "1";
const courierCodes = [...(process.env.COURIER_BROWSER_FIXTURE === "1" ? browserCodes : []), ...(tracking ? trackingBrowserCodes : []),
  ...(labels ? [browserLabelCode] : [])];
const courier = courierCodes.length ? createCourierFixture(courierCodes, tracking ? [trackingBrowserCodes[0]] : []).runtime : undefined;
const labelStorage = labels ? browserLabelVault() : undefined;
const fixtureApp = express();
const input = z.strictObject({ order: orderId, status: z.enum(["captured", "failed", "authorized"]), deliver: z.boolean() });

fixtureApp.post("/__fixtures/billing/observe", express.json({ limit: "1kb" }), async (req, res) => {
  const payload = input.safeParse(req.body);
  if (!payload.success || !fixture.orders.has(payload.data.order) || req.get("X-Phase6-Fixture") !== "local-checkout-test") {
    res.sendStatus(400); return;
  }
  const { order, status, deliver } = payload.data;
  const checkout = await db.billingCheckout.findUniqueOrThrow({ where: { orderId: order } });
  const payment = [...fixture.payments.values()].find((row) => row.order_id === order && row.status === status) ?? fixture.observe(order, status);
  if (deliver) {
    const body = rawEvent(`payment.${status}`, payment.id);
    const eventId = `browser_${checkout.id}_${randomUUID()}`;
    const response = await fetch(`http://127.0.0.1:${config.port}/api/v1/webhooks/razorpay`, { method: "POST", body,
      headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": eventId, "X-Razorpay-Signature": webhookSignature(body) } });
    if (response.status !== 202) { res.sendStatus(502); return; }
    const event = await db.billingWebhook.findUniqueOrThrow({ where: { providerEventId: eventId } });
    const job = await db.billingJob.update({ where: { dedupeKey: `webhook:${event.id}` }, data: {
      state: "RUNNING", leaseUntil: new Date(Date.now() + 60_000), claimToken: randomUUID(), attempts: 1,
    } });
    if (!(await runBillingJob(db, gateway, job)).ok) { res.sendStatus(502); return; }
  }
  res.json({ razorpay_order_id: order, razorpay_payment_id: payment.id, razorpay_signature: signature(order, payment.id) });
});
fixtureApp.use(createApp(config, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: auth, logger }),
  tenants: createTenantRouter(scope, session, gateway, undefined, courier, labelStorage), platform: createPlatformRouter(scope, session, courier, labelStorage),
  webhooks: createWebhookRouter(db, gateway), trackingWebhooks: tracking && courier ? createTrackingWebhooks(db, courier) : undefined }));
fixtureApp.listen(config.port, "127.0.0.1");
