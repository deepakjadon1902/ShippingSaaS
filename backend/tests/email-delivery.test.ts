import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createAuthMailer } from "../src/modules/auth/email-delivery.js";

test("builds a branded HTML authentication email with a safe fallback link", async () => {
  const originalFetch = globalThis.fetch;
  let request: Request | undefined;
  try {
    globalThis.fetch = async (_input, init) => {
      request = new Request("https://api.resend.com/emails", init);
      return new Response(null, { status: 202 });
    };
    const result = await createAuthMailer({ apiKey: "test-key", from: "business@brajmart.com" }).send({
      to: "owner@example.test", purpose: "verification", reference: "reference-1",
      link: "https://shippingsaas.brajmart.com/verify-email#token=abc&next=verify",
    });
    assert.equal(result, "accepted");
    assert.ok(request);
    const body = await request.json() as { subject: string; text: string; html: string };
    assert.equal(body.subject, "Verify your BrajMart Shipping email");
    assert.match(body.html, /BrajMart Shipping/);
    assert.match(body.html, />Verify email address<\/a>/);
    assert.match(body.html, /token=abc&amp;next=verify/);
    assert.match(body.text, /https:\/\/shippingsaas\.brajmart\.com\/verify-email#token=abc&next=verify/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
