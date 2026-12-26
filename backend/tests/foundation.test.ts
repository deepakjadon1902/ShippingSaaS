import { strict as assert } from "node:assert";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import express from "express";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseCashfreeEnv } from "../src/modules/billing/cashfree.js";
import { createLogger } from "../src/config/logger.js";
import { requireSessionCsrf, sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { errorHandler } from "../src/middleware/errors.js";
import { dailyLoginLimit } from "../src/modules/auth/persistence.js";

const frontendOrigin = "https://shipping.example.test";
const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: frontendOrigin, LOG_LEVEL: "silent" });

test("validates hosted environment configuration and parses an encoded database password", () => {
  const databaseUrl = "mysql://app:synthetic%40pw@127.0.0.1:3307/shipping";
  const hosted = parseEnv({
    APP_ENV: "staging",
    DATABASE_URL: databaseUrl,
    ALLOWED_ORIGINS: frontendOrigin,
    PORT: "8081",
  });
  assert.equal(hosted.database?.password, "synthetic@pw");
  assert.equal(hosted.database?.port, 3307);
  assert.equal(hosted.secureCookies, true);
  assert.equal(hosted.port, 8081);
  assert.equal(parseEnv({ APP_ENV: "staging", DATABASE_URL: databaseUrl, ALLOWED_ORIGINS: frontendOrigin }).port, 3000);
  const local = parseEnv({});
  assert.equal(local.port, 5000);
  assert.deepEqual([...local.allowedOrigins], ["http://localhost:8080", "http://127.0.0.1:8080"]);
  const localDatabase = parseEnv({ APP_ENV: "test", DATABASE_URL: "mysql://app:placeholder@127.0.0.1:3307/shipping_test" }).database;
  assert.equal(localDatabase?.connectionLimit, 4, "Keep enough database connections for concurrent page queries.");
  assert.equal(parseAuthEnv({}, local).frontendOrigin, "http://127.0.0.1:8080");
  assert.throws(() => parseEnv({ NODE_ENV: "production" }), /require ALLOWED_ORIGINS and DATABASE_URL/);
  assert.throws(() => parseEnv({ PORT: "0" }), /Invalid environment variables: PORT/);
  assert.throws(() => parseEnv({ ALLOWED_ORIGINS: "*" }), /exact HTTP origins/);
  assert.throws(() => parseEnv({ NODE_ENV: "production", APP_ENV: "test" }), /requires APP_ENV/);
  assert.throws(() => parseEnv({ APP_ENV: "staging", DATABASE_URL: databaseUrl, ALLOWED_ORIGINS: "http://example.test" }),
    /HTTPS when hosted/);
  assert.throws(() => parseEnv({ APP_ENV: "production", DATABASE_URL: databaseUrl, ALLOWED_ORIGINS: "https://127.0.0.2" }),
    /cannot be loopback/);
  assert.throws(
    () => parseEnv({ DATABASE_URL: "mysql://app:synthetic-secret@127.0.0.1:3307/" }),
    (error: Error) => /DATABASE_URL/.test(error.message) && !error.message.includes("synthetic-secret"),
  );
});

test("successful sign-in budget is ten per account per UTC day", () => {
  assert.equal(dailyLoginLimit, 10);
});

test("hosted auth rejects absent or invalid secrets and live payment activation is explicit", () => {
  const production = parseEnv({ APP_ENV: "production", DATABASE_URL: "mysql://app:placeholder@127.0.0.1:3307/shipping",
    ALLOWED_ORIGINS: frontendOrigin });
  assert.throws(() => parseAuthEnv({}, production), /requires AUTH_SECRET/);
  assert.throws(() => parseAuthEnv({ AUTH_SECRET: "synthetic-invalid" }, production), /AUTH_SECRET/);
  assert.equal(parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, production).secureCookies, true);
  const live = { CASHFREE_MODE: "production", CASHFREE_CLIENT_ID: "cashfree_fixture", CASHFREE_CLIENT_SECRET: "synthetic-payment-test",
    CASHFREE_WEBHOOK_SECRET: "synthetic-webhook-test" };
  assert.equal(parseCashfreeEnv(live, "production"), undefined);
  assert.throws(() => parseCashfreeEnv(live, "staging"), /incompatible/);
  assert.throws(() => parseCashfreeEnv({ CASHFREE_LIVE_ENABLED: "true" }, "production"), /explicitly configured/);
  assert.throws(() => parseCashfreeEnv({ ...live, CASHFREE_LIVE_ENABLED: "true" }, "staging"), /explicitly configured/);
});

test("readiness distinguishes schema and workers without exposing diagnostics", async (t) => {
  let ready = false;
  const server = createApp(config, { logger: createLogger(config),
    checkReadiness: async () => ready ? "ready" : "schema",
    checkWorker: async (queue) => queue === "GENERAL",
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1/health`;
  assert.equal((await fetch(base + "/live")).status, 200);
  const schema = await fetch(base + "/ready");
  assert.equal(schema.status, 503);
  assert.equal((await schema.json()).error.code, "SCHEMA_NOT_READY");
  ready = true;
  assert.equal((await fetch(base + "/ready")).status, 200);
  assert.equal((await fetch(base + "/worker")).status, 200);
  const tracking = await fetch(base + "/worker?queue=tracking");
  assert.equal(tracking.status, 503);
  assert.equal((await tracking.json()).error.code, "WORKER_UNAVAILABLE");
  assert.equal((await fetch(base + "/worker?queue=other")).status, 422);
});

test("database pool failures return a safe retryable API error", async (t) => {
  const app = express();
  app.get("/database", () => {
    throw Object.assign(new Error("connector diagnostic must stay private"), { code: "P2039" });
  });
  app.use(errorHandler(createLogger(config)));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/database`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.error.code, "DATABASE_UNAVAILABLE");
  assert.equal(payload.error.message, "The database is temporarily unavailable. Please try again.");
  assert.equal(payload.error.requestId, undefined);
});

test("prepares a host-only production session cookie and a local HTTP policy", () => {
  const hosted = sessionCookieSettings(true);
  assert.equal(hosted.name, "__Host-brajmart_session");
  assert.deepEqual(hosted.options, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  assert.equal(sessionCookieSettings(false).options.secure, false);
});

test("prepared CSRF middleware requires the token from a trusted session", async (t) => {
  const app = express();
  app.post("/fixture", (_req, res, next) => {
    res.locals.verifiedSession = { userId: "test-user", csrfToken: "test-csrf-value" };
    next();
  }, requireSessionCsrf, (_req, res) => {
    res.sendStatus(204);
  });
  app.use(errorHandler(createLogger(config)));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/fixture`;
  for (const token of ["", "test-csrf-xxxxx"]) {
    const headers = token ? { "X-CSRF-Token": token } : undefined;
    const response = await fetch(url, { method: "POST", headers });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "CSRF_INVALID");
  }
  const verified = await fetch(url, { method: "POST", headers: { "X-CSRF-Token": "test-csrf-value" } });
  assert.equal(verified.status, 204);
});

test("Express protects and serves versioned endpoints over an actual listener", async (t) => {
  let databaseReady = true;
  const server = createApp(config, { logger: createLogger(config), checkReadiness: async () => {
    if (!databaseReady) throw new Error("database diagnostic must stay private");
    return true;
  } }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const browserHeaders = { Origin: frontendOrigin };

  await t.test("liveness uses an independent correlation ID and sends safe headers", async () => {
    const response = await fetch(`${base}/health/live`, { headers: {
      ...browserHeaders,
      "X-Request-ID": "untrusted",
    } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: { status: "ok" } });
    assert.match(response.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/i);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.has("x-powered-by"), false);
    assert.equal(response.headers.get("access-control-allow-origin"), frontendOrigin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  });

  await t.test("strict CORS validates preflight and rejects foreign, lookalike and null origins", async () => {
    const preflight = await fetch(`${base}/auth/session`, { method: "OPTIONS", headers: {
      ...browserHeaders,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,x-csrf-token",
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), frontendOrigin);
    assert.match(preflight.headers.get("vary") ?? "", /Origin/i);
    for (const origin of ["https://outside.example.test", `${frontendOrigin}.invalid`, "null"]) {
      const response = await fetch(`${base}/health/live`, { headers: { Origin: origin } });
      assert.equal(response.status, 403);
      assert.equal(response.headers.has("access-control-allow-origin"), false);
      assert.equal((await response.json()).error.code, "ORIGIN_FORBIDDEN");
    }
  });

  await t.test("allowlisted and forged session information do not grant protected access", async () => {
    const response = await fetch(`${base}/auth/session`, { headers: {
      ...browserHeaders,
      Cookie: "brajmart_session=arbitrary",
      "X-User-ID": "other-user",
    } });
    assert.equal(response.status, 401);
    const payload = await response.json();
    assert.equal(payload.error.code, "AUTH_REQUIRED");
    assert.equal(payload.error.requestId, response.headers.get("x-request-id"));
    assert.equal(response.headers.has("set-cookie"), false);
  });

  await t.test("browser mutation origin and request size are checked before routing", async () => {
    const denied = await fetch(`${base}/not-an-endpoint`, { method: "POST" });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "ORIGIN_REQUIRED");

    const headers = { ...browserHeaders, "Content-Type": "application/json" };
    const malformed = await fetch(`${base}/not-an-endpoint`, { method: "POST", headers, body: "{" });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "MALFORMED_JSON");
    const oversized = await fetch(`${base}/not-an-endpoint`, {
      method: "POST", headers, body: JSON.stringify({ sample: "x".repeat(70 * 1024) }),
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, "PAYLOAD_TOO_LARGE");
  });

  await t.test("validates endpoint input and returns a uniform not-found error", async () => {
    const invalid = await fetch(`${base}/health/live?unknown=1`);
    assert.equal(invalid.status, 422);
    assert.equal((await invalid.json()).error.code, "VALIDATION_FAILED");
    const missing = await fetch(`${base}/unknown`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, "NOT_FOUND");
  });

  await t.test("readiness handles connection failures without leaking diagnostic messages", async () => {
    const ready = await fetch(`${base}/health/ready`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { data: { status: "ready" } });
    databaseReady = false;
    const unavailable = await fetch(`${base}/health/ready`);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: {
      code: "DATABASE_UNAVAILABLE",
      message: "The database or required schema is unavailable.",
      requestId: unavailable.headers.get("x-request-id"),
    } });
    assert.equal((await fetch(`${base}/health/live`)).status, 200);
  });
});
