import type { Request, Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing } from "../tenancy/permissions.js";
import { lockTenant, type TenantScope } from "../tenancy/scope.js";
import { applyFreePayment, attachOrder, customerForCheckout, getOrCreateOrder, validatePayment } from "./payments.js";
import { orderId, paymentId, providerUnavailable, type Gateway } from "./cashfree.js";
import { billingSummary, checkoutView, invoiceDownload, invoiceHistory, paymentHistory, subscriptionHistory } from "./records.js";
import { closeSubscriptionAtEnd, reserveCheckout } from "./subscriptions.js";

const create = z.strictObject({ planId: id, interval: z.enum(["MONTHLY", "ANNUAL", "THREE_MONTH", "SIX_MONTH"]), planRevision: z.number().int().nonnegative() });
const confirmation = z.strictObject({ cashfree_order_id: orderId, cf_payment_id: paymentId.optional() });
const business = (req: Request) => validate(id, req.params.tenantId);

export function mountTenantBilling(router: Router, scope: TenantScope, gateway?: Gateway, freeCheckoutsEnabled = false) {
  router.get("/billing", async (req, res) => {
    validate(empty, req.query);
    const tenantId = business(req);
    res.json({ data: await scope.read(actor(res), tenantId, "billing.read", (db) => billingSummary(db, tenantId, gateway, freeCheckoutsEnabled)) });
  });
  router.get("/billing/payments", async (req, res) => {
    const tenantId = business(req);
    const input = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "billing.read", (db) => paymentHistory(db, input, { tenantId })) });
  });
  router.get("/billing/invoices", async (req, res) => {
    const tenantId = business(req);
    const input = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "billing.read", (db) => invoiceHistory(db, tenantId, input)) });
  });
  router.get("/billing/invoices/:invoiceId/download", async (req, res) => {
    validate(empty, req.query);
    const tenantId = business(req);
    const invoiceId = validate(id, req.params.invoiceId);
    const invoice = await scope.read(actor(res), tenantId, "billing.read", (db) => invoiceDownload(db, tenantId, invoiceId));
    res.attachment(`${invoice.number}.html`).type("html").send(invoice.body);
  });
  router.get("/billing/history", async (req, res) => {
    const tenantId = business(req);
    const input = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "billing.read", (db) => subscriptionHistory(db, tenantId, input)) });
  });
  router.post("/billing/checkout", async (req, res) => {
    validate(empty, req.query);
    const tenantId = business(req);
    const input = validate(create, req.body);
    const key = validate(id, req.get("Idempotency-Key"));
    const current = actor(res);
    const reserved = await scope.write(current, tenantId, "billing.manage", (db) => {
      return reserveCheckout(db, current, tenantId, input, key, new Date(), Boolean(gateway), freeCheckoutsEnabled);
    });
    let checkout = reserved.checkout;
    if (reserved.created && checkout.amount === 0 && freeCheckoutsEnabled) {
      checkout = await scope.db.$transaction(async (db) => {
        const currentCheckout = await db.billingCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
        if (currentCheckout.state !== "PAID") await applyFreePayment(db, currentCheckout, current.requestId);
        return db.billingCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
      }, { isolationLevel: "ReadCommitted" });
    } else if (reserved.created && gateway) {
      const checkoutId = checkout.id;
      try {
        const order = await getOrCreateOrder(gateway, checkout, await customerForCheckout(scope.db, checkout));
        checkout = await scope.db.$transaction(async (db) => {
          await lockTenant(db, tenantId);
          return attachOrder(db, checkoutId, order);
        }, { isolationLevel: "ReadCommitted" });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 503) throw error;
        // The committed reconciliation job will retrieve the order by its unique receipt.
      }
    }
    res.status(checkout.orderId ? 200 : 202).json({ data: checkoutView(checkout, gateway) });
  });
  router.post("/billing/checkout/:checkoutId/confirm", async (req, res) => {
    validate(empty, req.query);
    const tenantId = business(req);
    const checkoutId = validate(id, req.params.checkoutId);
    const input = validate(confirmation, req.body);
    const current = actor(res);
    const checkout = await scope.read(current, tenantId, "billing.manage", async (db) => {
      const entry = await db.billingCheckout.findFirst({ where: { id: checkoutId, tenantId } });
      if (!entry) throw missing();
      return entry;
    });
    if (!gateway) throw providerUnavailable();
    if (!checkout.orderId || input.cashfree_order_id !== checkout.orderId) {
      throw new ApiError(422, "BILLING_ORDER_MISMATCH", "The checkout order could not be verified.");
    }
    if (checkout.openTenantId) {
      const [order, payments] = await Promise.all([gateway.getOrder(checkout.orderId), gateway.getPayments(checkout.orderId)]);
      const payment = input.cf_payment_id ? payments.find((entry) => entry.id === input.cf_payment_id) ||
        await gateway.getPayment(input.cf_payment_id, checkout.orderId) : payments.sort((a, b) => Number(b.captured) - Number(a.captured))[0];
      if (!payment) throw providerUnavailable();
      validatePayment(checkout, order, payment);
      await scope.write(current, tenantId, "billing.manage", async (db) => {
        await db.billingCheckout.updateMany({ where: { id: checkoutId, openTenantId: tenantId, state: { in: ["OPEN", "FAILED"] } },
          data: { state: payment.status === "failed" ? "FAILED" : "CONFIRMING" } });
        await db.billingJob.updateMany({ where: { dedupeKey: `checkout:${checkoutId}`, state: "QUEUED", runAt: { gt: new Date() } },
          data: { runAt: new Date() } });
      });
    }
    res.status(202).json({ data: null });
  });
  router.post("/billing/cancel", async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    const tenantId = business(req);
    const current = actor(res);
    await scope.write(current, tenantId, "billing.manage", (db) => closeSubscriptionAtEnd(db, current, tenantId));
    res.status(204).end();
  });
}
