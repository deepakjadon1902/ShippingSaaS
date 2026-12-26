import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ConfigurationError, type AppConfig } from "../../config/env.js";
import { ApiError } from "../../middleware/errors.js";

/** Cashfree order IDs accept only letters, numbers, hyphens and underscores. */
export const orderId = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
/** Cashfree payment IDs are numeric in production, but the wider shape keeps local fixtures deterministic. */
export const paymentId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const amount = z.number().int().min(0).max(2_147_483_647);
const currency = z.string().regex(/^[A-Z]{3}$/);
const orderSchema = z.object({
  id: orderId,
  amount,
  currency,
  receipt: z.string().max(40),
  status: z.enum(["created", "attempted", "paid"]),
  paymentSessionId: z.string().min(1).max(2048).optional(),
});
export const gatewayPayment = z.object({
  id: paymentId,
  order_id: orderId.nullable(),
  amount,
  currency,
  status: z.enum(["created", "authorized", "captured", "refunded", "failed"]),
  captured: z.boolean(),
  amount_refunded: amount,
});
export type GatewayPayment = z.infer<typeof gatewayPayment>;
export type GatewayOrder = z.infer<typeof orderSchema>;
export type GatewayCustomer = { id: string; name?: string; email?: string; phone?: string };

export function providerUnavailable() {
  return new ApiError(503, "BILLING_PROVIDER_UNAVAILABLE", "Payment confirmation is temporarily unavailable. Try again shortly.");
}

export interface Gateway {
  accountId: string;
  mode: "test" | "live";
  verifyWebhook(raw: Buffer, timestamp: string, signature: string): boolean;
  findOrder(receipt: string): Promise<GatewayOrder | undefined>;
  createOrder(input: { receipt: string; amount: number; currency: string; customer?: GatewayCustomer }): Promise<GatewayOrder>;
  getOrder(id: string): Promise<GatewayOrder>;
  getPayment(id: string, orderId?: string): Promise<GatewayPayment>;
  getPayments(id: string): Promise<GatewayPayment[]>;
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Cashfree signs the exact timestamp concatenated with the exact raw body. */
export function verifyCashfreeWebhook(secret: string, raw: Buffer, timestamp: string, signature: string) {
  if (!/^\d{10,16}$/.test(timestamp) || !signature) return false;
  const expected = createHmac("sha256", secret).update(timestamp).update(raw).digest("base64");
  return safeEqual(expected, signature);
}

const moneyToMinor = (value: unknown) => {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 21_474_836.47) throw providerUnavailable();
  return Math.round(number * 100);
};

const apiOrder = z.object({
  order_id: orderId,
  order_amount: z.union([z.number(), z.string()]),
  order_currency: currency,
  order_status: z.string(),
  payment_session_id: z.string().min(1).max(2048).optional(),
});
const apiPayment = z.object({
  cf_payment_id: z.union([z.number(), z.string()]),
  order_id: orderId,
  payment_amount: z.union([z.number(), z.string()]).optional(),
  payment_currency: currency.optional(),
  payment_status: z.string(),
  refund_amount: z.union([z.number(), z.string()]).optional(),
});
const apiPayments = z.array(apiPayment).max(1000);

class CashfreeResponseError extends Error {
  constructor(readonly status: number) { super(`Cashfree returned HTTP ${status}`); }
}

export function parseCashfreeEnv(source: NodeJS.ProcessEnv, environment: AppConfig["environment"]) {
  const rawMode = (source.CASHFREE_MODE || source.CASHFREE_ENVIRONMENT || "").trim().toLowerCase();
  const mode = rawMode === "live" ? "production" : rawMode === "test" ? "sandbox" : rawMode;
  const liveEnabled = (source.CASHFREE_LIVE_ENABLED || "false").trim().toLowerCase();
  if (!["true", "false"].includes(liveEnabled) || (liveEnabled === "true" && (environment !== "production" || mode !== "production"))) {
    throw new ConfigurationError("CASHFREE_LIVE_ENABLED requires an explicitly configured production Cashfree gateway.");
  }
  const schema = z.strictObject({
    mode: z.enum(["sandbox", "production"]),
    clientId: z.string().min(4).max(256),
    clientSecret: z.string().min(8).max(256),
    webhook: z.string().min(8).max(256),
    previousWebhook: z.string().min(8).max(256).optional(),
    apiVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    returnUrl: z.string().url().max(2048).optional(),
  });
  const values = {
    mode,
    clientId: source.CASHFREE_CLIENT_ID || source.CASHFREE_APP_ID,
    clientSecret: source.CASHFREE_CLIENT_SECRET || source.CASHFREE_SECRET_KEY,
    webhook: source.CASHFREE_WEBHOOK_SECRET || source.CASHFREE_CLIENT_SECRET || source.CASHFREE_SECRET_KEY,
    previousWebhook: source.CASHFREE_PREVIOUS_WEBHOOK_SECRET,
    apiVersion: source.CASHFREE_API_VERSION || "2026-01-01",
    returnUrl: source.CASHFREE_RETURN_URL,
  };
  if (![values.clientId, values.clientSecret, source.CASHFREE_WEBHOOK_SECRET, values.returnUrl].some(Boolean)) return undefined;
  const result = schema.safeParse(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value || undefined])));
  const rejectConfiguration = () => {
    if (liveEnabled === "true") throw new ConfigurationError("The Cashfree environment is incomplete or incompatible with this application environment.");
    return undefined;
  };
  if (!result.success) return rejectConfiguration();
  if ((result.data.mode === "production") !== (environment === "production")) return rejectConfiguration();
  return result.data.mode === "production" && liveEnabled !== "true" ? undefined : result.data;
}

export function createCashfree(config: ReturnType<typeof parseCashfreeEnv>, transport = globalThis.fetch): Gateway | undefined {
  if (!config) return undefined;
  const settings = config;
  const base = settings.mode === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
  const segment = encodeURIComponent;
  async function request<T>(path: string, schema: z.ZodType<T>, data?: unknown, idempotencyKey?: string) {
    try {
      const response = await transport(`${base}${path}`, {
        method: data ? "POST" : "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000),
        headers: {
          "Content-Type": "application/json", Accept: "application/json", "x-api-version": settings.apiVersion,
          "x-client-id": settings.clientId, "x-client-secret": settings.clientSecret, "x-request-id": randomUUID(),
          ...(data ? { "x-idempotency-key": idempotencyKey || randomUUID() } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      });
      if (!response.ok) throw new CashfreeResponseError(response.status);
      return schema.parse(await response.json());
    } catch (error) {
      if (error instanceof CashfreeResponseError) throw error;
      throw providerUnavailable();
    }
  }
  const normaliseOrder = (value: z.infer<typeof apiOrder>): GatewayOrder => orderSchema.parse({
    id: value.order_id,
    amount: moneyToMinor(value.order_amount),
    currency: value.order_currency,
    receipt: value.order_id,
    status: value.order_status === "PAID" ? "paid" : value.order_status === "ACTIVE" ? "created" : "attempted",
    paymentSessionId: value.payment_session_id,
  });
  const normalisePayment = (value: z.infer<typeof apiPayment>): GatewayPayment => {
    const status = value.payment_status.toUpperCase();
    const captured = status === "SUCCESS";
    const refunded = status.includes("REFUND");
    const failed = ["FAILED", "USER_DROPPED", "CANCELLED", "CANCELED"].includes(status);
    const paymentAmount = moneyToMinor(value.payment_amount ?? 0);
    return gatewayPayment.parse({
      id: String(value.cf_payment_id), order_id: value.order_id, amount: paymentAmount,
      currency: value.payment_currency || "INR", status: refunded ? "refunded" : captured ? "captured" : failed ? "failed" : "created",
      captured, amount_refunded: refunded ? moneyToMinor(value.refund_amount ?? value.payment_amount ?? 0) : 0,
    });
  };
  return {
    accountId: settings.clientId,
    mode: settings.mode === "production" ? "live" : "test",
    verifyWebhook: (raw, timestamp, signature) => verifyCashfreeWebhook(settings.webhook, raw, timestamp, signature) ||
      Boolean(settings.previousWebhook && verifyCashfreeWebhook(settings.previousWebhook, raw, timestamp, signature)),
    async findOrder(receipt) {
      try { return await this.getOrder(receipt); }
      catch (error) { if (error instanceof CashfreeResponseError && error.status === 404) return undefined; throw providerUnavailable(); }
    },
    createOrder: async (input) => {
      if (input.amount < 100) throw providerUnavailable();
      const customer = input.customer;
      const response = await request("/orders", apiOrder, {
        order_id: input.receipt,
        order_amount: Number((input.amount / 100).toFixed(2)),
        order_currency: input.currency,
        customer_details: {
          customer_id: customer?.id || `bm_${input.receipt}`.slice(0, 45),
          customer_phone: customer?.phone || "9999999999",
          ...(customer?.name ? { customer_name: customer.name } : {}),
          ...(customer?.email ? { customer_email: customer.email } : {}),
        },
        ...(settings.returnUrl ? { order_meta: { return_url: settings.returnUrl.replace("{order_id}", encodeURIComponent(input.receipt)) } } : {}),
        order_note: "BrajMart Shipping subscription",
      }, input.receipt);
      return normaliseOrder(response);
    },
    async getOrder(id) { return normaliseOrder(await request(`/orders/${segment(id)}`, apiOrder)); },
    async getPayment(id, providerOrderId) {
      if (!providerOrderId) throw providerUnavailable();
      return normalisePayment(await request(`/orders/${segment(providerOrderId)}/payments/${segment(id)}`, apiPayment));
    },
    async getPayments(id) { return (await request(`/orders/${segment(id)}/payments`, apiPayments)).map(normalisePayment); },
  };
}
