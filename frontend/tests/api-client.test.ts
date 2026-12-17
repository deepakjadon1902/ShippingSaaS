import { strict as assert } from "node:assert";
import { test } from "node:test";
import { z } from "zod";
import { normalizeApiBase } from "../src/config/api-base";
import { ApiError, createApiClient } from "../src/services/api-client";

const live = z.object({ status: z.literal("ok") });

test("normalizes environment-configured API origins and requires HTTPS for hosted builds", () => {
  assert.equal(normalizeApiBase(undefined, false), "");
  assert.throws(() => normalizeApiBase(undefined, true), /Hosted builds require/);
  assert.throws(() => normalizeApiBase("https://127.0.0.1", true), /non-loopback/);
  assert.throws(() => normalizeApiBase("https://sub.localhost", true), /non-loopback/);
  assert.equal(normalizeApiBase("https://api.shipping.example.test/", true), "https://api.shipping.example.test");
  assert.throws(() => normalizeApiBase("http://api.shipping.example.test", true));
  assert.throws(() => normalizeApiBase("https://secret@api.shipping.example.test", true));
  assert.throws(() => normalizeApiBase("https://api.shipping.example.test/api", true));
});

test("sends browser credentials and the AbortSignal through the versioned API", async () => {
  const signal = new AbortController().signal;
  const api = createApiClient({
    baseUrl: "https://api.shipping.example.test",
    fetch: async (url, options) => {
      assert.equal(url, "https://api.shipping.example.test/api/v1/health/live");
      assert.equal(options?.credentials, "include");
      assert.equal(options?.signal, signal);
      return Response.json({ data: { status: "ok" } });
    },
  });
  assert.deepEqual(await api.request("/health/live", live, { signal }), { status: "ok" });
});

test("preserves structured authorization failures and invokes the unauthorized hook", async () => {
  let received: ApiError | undefined;
  const api = createApiClient({
    onUnauthorized: (error) => { received = error; },
    fetch: async () => Response.json({ error: {
      code: "AUTH_REQUIRED", message: "Sign in to access this resource.", requestId: "abc",
    } }, { status: 401 }),
  });
  await assert.rejects(api.request("/auth/session", z.unknown()), (error) => error instanceof ApiError &&
    error.details.code === "AUTH_REQUIRED" && error.details.status === 401 && error.details.requestId === "abc");
  assert.equal(received?.details.status, 401);
});

test("normalizes network and invalid payload errors while keeping cancellation distinct", async () => {
  const network = createApiClient({ fetch: async () => { throw new Error("private diagnostic"); } });
  await assert.rejects(network.request("/health/live", live), (error) => error instanceof ApiError &&
    error.details.code === "NETWORK_ERROR" && !error.message.includes("private diagnostic"));
  const invalid = createApiClient({ fetch: async () => Response.json({ data: { status: "unknown" } }) });
  await assert.rejects(invalid.request("/health/live", live), (error) => error instanceof ApiError &&
    error.details.code === "INVALID_RESPONSE");
  const cancel = new AbortController();
  cancel.abort();
  const aborted = createApiClient({ fetch: async (_url, init) => {
    init?.signal?.throwIfAborted();
    throw new Error("expected abort");
  } });
  await assert.rejects(aborted.request("/health/live", live, { signal: cancel.signal }), { name: "AbortError" });
});

test("validates the versioned path and supports body-free successful responses", async () => {
  const api = createApiClient({ fetch: async () => new Response(null, { status: 204 }) });
  await assert.rejects(api.request("/%2e%2e/other", z.void()), /relative to \/api\/v1/);
  await assert.rejects(api.request("//another.example.test", z.void()), /relative to \/api\/v1/);
  assert.equal(await api.request("/example", z.void()), undefined);
});
