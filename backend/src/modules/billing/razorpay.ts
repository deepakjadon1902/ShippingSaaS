import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ConfigurationError, type AppConfig } from "../../config/env.js";
import { ApiError } from "../../middleware/errors.js";

export const orderId = z.string().regex(/^order_[A-Za-z0-9]{1,48}$/);
export const paymentId = z.string().regex(/^pay_[A-Za-z0-9]{1,48}$/);
const amount = z.number().int().min(0).max(2_147_483_647);
const currency = z.string().regex(/^[A-Z]{3}$/);
const order = z.object({ id: orderId, amount, currency, receipt: z.string().max(40),
  status: z.enum(["created", "attempted", "paid"]) });
export const gatewayPayment = z.object({ id: paymentId, order_id: orderId.nullable(), amount, currency,
  status: z.enum(["created", "authorized", "captured", "refunded", "failed"]), captured: z.boolean(), amount_refunded: amount });
export type GatewayPayment = z.infer<typeof gatewayPayment>;
export type GatewayOrder = z.infer<typeof order>;

export function providerUnavailable() {
  return new ApiError(503, "BILLING_PROVIDER_UNAVAILABLE", "Payment confirmation is temporarily unavailable. Try again shortly.");
}

export interface Gateway {
  publicKey: string;
  accountId: string;
  mode: "test" | "live";
  verifyCheckout(order: string, payment: string, signature: string): boolean;
  verifyWebhook(raw: Buffer, signature: string): boolean;
  findOrder(receipt: string): Promise<GatewayOrder | undefined>;
  createOrder(input: { receipt: string; amount: number; currency: string }): Promise<GatewayOrder>;
  getOrder(id: string): Promise<GatewayOrder>;
  getPayment(id: string): Promise<GatewayPayment>;
  getPayments(id: string): Promise<GatewayPayment[]>;
}

export function verifyHmac(secret: string, payload: string | Buffer, signature: string) {
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(createHmac("sha256", secret).update(payload).digest(), Buffer.from(signature, "hex"));
}

export function parseRazorpayEnv(source: NodeJS.ProcessEnv, environment: AppConfig["environment"]) {
  const enabled = source.RAZORPAY_LIVE_ENABLED || "false";
  if (!["true", "false"].includes(enabled) || (enabled === "true" && (environment !== "production" || source.RAZORPAY_MODE !== "live"))) {
    throw new ConfigurationError("RAZORPAY_LIVE_ENABLED requires an explicitly configured production live gateway.");
  }
  const schema = z.strictObject({ mode: z.enum(["test", "live"]), key: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/),
    secret: z.string().min(8).max(256), webhook: z.string().min(12).max(256),
    previousWebhook: z.string().min(12).max(256).optional(), account: z.string().regex(/^acc_[A-Za-z0-9]+$/) });
  const values = { mode: source.RAZORPAY_MODE, key: source.RAZORPAY_KEY_ID, secret: source.RAZORPAY_KEY_SECRET,
    webhook: source.RAZORPAY_WEBHOOK_SECRET, previousWebhook: source.RAZORPAY_PREVIOUS_WEBHOOK_SECRET,
    account: source.RAZORPAY_ACCOUNT_ID };
  if (Object.values(values).every((value) => !value)) return undefined;
  const result = schema.safeParse(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value || undefined])));
  if (!result.success || !result.data.key.startsWith(`rzp_${result.data.mode}_`) ||
    ((result.data.mode === "live") !== (environment === "production")) || result.data.secret === result.data.webhook ||
    result.data.secret === result.data.previousWebhook) {
    throw new ConfigurationError("The Razorpay environment is incomplete or incompatible with this application environment.");
  }
  return result.data.mode === "live" && enabled !== "true" ? undefined : result.data;
}

export function createRazorpay(config: ReturnType<typeof parseRazorpayEnv>, transport = globalThis.fetch): Gateway | undefined {
  if (!config) return undefined;
  const authorization = `Basic ${Buffer.from(`${config.key}:${config.secret}`).toString("base64")}`;
  async function request<T>(path: string, schema: z.ZodType<T>, data?: unknown) {
    try {
      const response = await transport(`https://api.razorpay.com/v1${path}`, {
        method: data ? "POST" : "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000),
        headers: { Authorization: authorization, Accept: "application/json", ...(data ? { "Content-Type": "application/json" } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      });
      if (!response.ok) throw providerUnavailable();
      return schema.parse(await response.json());
    } catch {
      throw providerUnavailable();
    }
  }
  const segment = encodeURIComponent;
  return {
    publicKey: config.key, accountId: config.account, mode: config.mode,
    verifyCheckout: (order, payment, signature) => verifyHmac(config.secret, `${order}|${payment}`, signature),
    verifyWebhook: (raw, signature) => verifyHmac(config.webhook, raw, signature) ||
      Boolean(config.previousWebhook && verifyHmac(config.previousWebhook, raw, signature)),
    async findOrder(receipt) {
      const { items } = await request(`/orders?${new URLSearchParams({ receipt, count: "10" })}`,
        z.object({ items: z.array(order).max(10) }));
      const matches = items.filter((item) => item.receipt === receipt);
      if (matches.length > 1) throw new ApiError(422, "BILLING_ORDER_MISMATCH", "The provider returned multiple orders for this checkout.");
      return matches[0];
    },
    createOrder: (input) => request("/orders", order, { ...input, partial_payment: false }),
    getOrder: (id) => request(`/orders/${segment(id)}`, order),
    getPayment: (id) => request(`/payments/${segment(id)}`, gatewayPayment),
    async getPayments(id) {
      const { items } = await request(`/orders/${segment(id)}/payments`, z.object({ items: z.array(gatewayPayment).max(1000) }));
      return items;
    },
  };
}
