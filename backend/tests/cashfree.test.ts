import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { createCashfree, parseCashfreeEnv } from "../src/modules/billing/cashfree.js";

test("Cashfree configuration stays disabled until credentials are complete and live mode is explicit", () => {
  assert.equal(parseCashfreeEnv({ CASHFREE_MODE: "sandbox" }, "test"), undefined);
  const sandbox = parseCashfreeEnv({ CASHFREE_MODE: "sandbox", CASHFREE_CLIENT_ID: "app_fixture",
    CASHFREE_CLIENT_SECRET: "secret_fixture_123", CASHFREE_WEBHOOK_SECRET: "webhook_fixture_123" }, "test");
  assert.equal(sandbox?.mode, "sandbox");
  const standardCashfree = parseCashfreeEnv({ CASHFREE_ENVIRONMENT: "test", CASHFREE_CLIENT_ID: "app_fixture",
    CASHFREE_CLIENT_SECRET: "secret_fixture_123", CASHFREE_WEBHOOK_SECRET: "secret_fixture_123" }, "test");
  assert.equal(standardCashfree?.webhook, "secret_fixture_123");
  assert.equal(parseCashfreeEnv({ CASHFREE_MODE: "production", CASHFREE_CLIENT_ID: "app_fixture",
    CASHFREE_CLIENT_SECRET: "secret_fixture_123", CASHFREE_WEBHOOK_SECRET: "webhook_fixture_123" }, "production"), undefined);
});

test("Cashfree order and webhook contracts use server credentials and raw-body signatures", async () => {
  const config = parseCashfreeEnv({ CASHFREE_MODE: "sandbox", CASHFREE_CLIENT_ID: "app_fixture",
    CASHFREE_CLIENT_SECRET: "secret_fixture_123", CASHFREE_WEBHOOK_SECRET: "webhook_fixture_123" }, "test");
  assert.ok(config);
  const calls: RequestInit[] = [];
  const gateway = createCashfree(config, async (_url, options) => {
    calls.push(options || {});
    if (options?.method === "POST") return Response.json({ order_id: "bm_fixture", order_amount: 12.34, order_currency: "INR",
      order_status: "ACTIVE", payment_session_id: "session_fixture" });
    return Response.json({ order_id: "bm_fixture", order_amount: 12.34, order_currency: "INR", order_status: "PAID",
      payment_session_id: "session_fixture" });
  });
  assert.ok(gateway);
  const order = await gateway.createOrder({ receipt: "bm_fixture", amount: 1234, currency: "INR", customer: { id: "tenant_fixture", phone: "9999999999" } });
  assert.deepEqual(order, { id: "bm_fixture", amount: 1234, currency: "INR", receipt: "bm_fixture", status: "created", paymentSessionId: "session_fixture" });
  assert.equal(new Headers(calls[0]?.headers).get("x-client-id"), "app_fixture");
  const body = Buffer.from('{"type":"PAYMENT_SUCCESS_WEBHOOK"}');
  const timestamp = "1735000000000";
  const signature = createHmac("sha256", "webhook_fixture_123").update(timestamp).update(body).digest("base64");
  assert.equal(gateway.verifyWebhook(body, timestamp, signature), true);
  assert.equal(gateway.verifyWebhook(Buffer.from(body.toString() + "x"), timestamp, signature), false);
});
