import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import type { AuthEmail } from "../src/modules/auth/email-delivery.js";
import { createGoogleProvider, type GoogleProvider } from "../src/modules/auth/google.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { newToken, tokenHash } from "../src/modules/auth/security.js";

const origin = "https://shipping.example.test";
const password = "A local fixture password";
const nextPassword = "A new fixture password";
const sessionName = "__Host-brajmart_session";
const draft = { name: "Fixture Owner", businessName: "Fixture Business", phone: "+91 98765 43210",
  password, passwordConfirmation: password };
const randomEmail = () => `test-${randomUUID()}@example.test`;

function jar(base: string, requestIds: Set<string>) {
  const values = new Map<string, string>();
  return {
    values,
    async call(path: string, body?: unknown, headers: Record<string, string> = {}) {
      const response = await fetch(`${base}/api/v1/auth${path}`, {
        redirect: "manual",
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(body === undefined ? {} : { Origin: origin, "Content-Type": "application/json" }),
          Cookie: [...values].map(([key, value]) => `${key}=${value}`).join("; "),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const requestId = response.headers.get("X-Request-ID");
      if (requestId) requestIds.add(requestId);
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(";")[0] ?? "";
        const split = pair.indexOf("=");
        const name = pair.slice(0, split);
        const value = pair.slice(split + 1);
        if (value) values.set(name, value);
        else values.delete(name);
      }
      return response;
    },
    async post(path: string, body: unknown) {
      const csrf = await this.call("/csrf");
      assert.equal(csrf.status, 200);
      const { data } = await csrf.json();
      return this.call(path, body, { "X-CSRF-Token": data.csrfToken });
    },
  };
}

function lastToken(messages: AuthEmail[], email: string, purpose: AuthEmail["purpose"]) {
  const message = messages.findLast((candidate) => candidate.to === email && candidate.purpose === purpose);
  assert.ok(message, "Expected an email in the local test mailbox");
  assert.ok(message.link, "Expected the verification email to include a link");
  const url = new URL(message.link);
  assert.equal(url.origin, origin);
  const token = new URLSearchParams(url.hash.slice(1)).get("token");
  assert.ok(token);
  return token;
}

function lastOtp(messages: AuthEmail[], email: string) {
  const message = messages.findLast((candidate) => candidate.to === email && candidate.purpose === "reset");
  assert.ok(message?.otp, "Expected the password reset email to include an OTP");
  return message.otp;
}

test("the real Google library prepares an OpenID Connect S256 authorization URL", () => {
  const provider = createGoogleProvider({ clientId: "local-fixture-client", clientSecret: "local-fixture-secret",
    redirectUri: "https://api.example.test/api/v1/auth/google/callback" });
  const verifier = newToken();
  const state = newToken();
  const nonce = newToken();
  const url = new URL(provider.authorizationUrl({ state, nonce, verifier }));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("state"), state);
  assert.equal(url.searchParams.get("nonce"), nonce);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("scope") ?? "", /openid/);
  assert.ok(!url.href.includes(verifier));
  assert.ok(!url.href.includes("local-fixture-secret"));
});

test("auth routes enforce identity and token rules against MariaDB", async (t) => {
  const development = parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL });
  assert.ok(development.database && ["127.0.0.1", "::1", "localhost"].includes(development.database.host) &&
    development.database.database.endsWith("_test"), "Use TEST_DATABASE_URL for a dedicated local database ending in _test.");
  const config = parseEnv({ APP_ENV: "staging", ALLOWED_ORIGINS: origin, LOG_LEVEL: "silent",
    DATABASE_URL: process.env.TEST_DATABASE_URL });
  const authConfig = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const database = createDatabase(development.database);
  const logger = createLogger(config);
  const messages: AuthEmail[] = [];
  const createdEmails = new Set<string>();
  const requestIds = new Set<string>();
  const owner = randomEmail();
  const incomingGoogle = randomEmail();
  createdEmails.add(owner);
  createdEmails.add(incomingGoogle);
  let exchanges = 0;
  const googleProvider: GoogleProvider = {
    authorizationUrl: ({ state }) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
    async exchange(_challenge, code) {
      exchanges++;
      if (code === "error") throw new Error("sensitive-google-diagnostic");
      return {
        subject: code === "new-account" ? "google-new-fixture" + incomingGoogle : "google-owner-fixture" + owner,
        email: code === "new-account" ? incomingGoogle : owner,
        name: "Google Fixture",
        verifiedEmail: true,
        verifiedOwner: code !== "new-account",
      };
    },
  };
  const auth = createAuthRouter({ database, config: authConfig, logger, googleProvider, publicMailResponseMs: 0,
    mailer: { send: async (email) => { messages.push(email); return "accepted"; } } });
  const server = createApp(config, { logger, auth, checkReadiness: checkSchemaBaseline(database) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await database.authenticationAuditEvent.deleteMany({ where: { requestId: { in: [...requestIds] } } });
      await database.user.deleteMany({ where: { email: { in: [...createdEmails] } } });
    } finally {
      await database.$disconnect();
    }
  });
  assert.equal(await checkSchemaBaseline(database)(), true);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = () => jar(base, requestIds);
  const client = browser();
  const ownerId = async () => (await database.user.findUniqueOrThrow({ where: { email: owner } })).id;

  await t.test("requires true sessions, approved origins, and issued anonymous CSRF tokens", async () => {
    assert.equal((await client.call("/me")).status, 401);
    assert.equal((await client.call("/login", { email: owner, password }, { Origin: "https://unapproved.test" })).status, 403);
    assert.equal((await client.call("/login", { email: owner, password })).status, 403);
    const forged = `${Date.now() + 30_000}.${newToken()}.${newToken()}`;
    assert.equal((await client.call("/login", { email: owner, password }, {
      Cookie: `__Host-brajmart_csrf=${forged}`, "X-CSRF-Token": forged,
    })).status, 403);
    const csrf = await client.call("/csrf");
    const cookie = csrf.headers.getSetCookie()[0] ?? "";
    assert.match(cookie, /^__Host-brajmart_csrf=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=None/);
    assert.doesNotMatch(cookie, /Domain=/i);
  });

  await t.test("validates business registration, prevents duplicates, and stores hashes", async () => {
    const invalid = await client.post("/register", { ...draft, email: owner, passwordConfirmation: "different" });
    assert.equal(invalid.status, 422);
    assert.match(await invalid.text(), /Passwords must match/);
    assert.equal((await client.post("/register", { ...draft, email: owner, role: "SUPER_ADMIN" })).status, 422);
    const registration = await client.post("/register", { ...draft, email: owner.toUpperCase() });
    assert.equal(registration.status, 201);
    assert.deepEqual(await registration.json(), { data: { emailDelivery: "accepted" } });
    assert.equal((await client.post("/register", { ...draft, email: owner })).status, 409);
    const user = await database.user.findUniqueOrThrow({ where: { email: owner } });
    assert.equal(user.businessName, draft.businessName);
    assert.equal(user.emailVerifiedAt, null);
    assert.match(user.passwordHash ?? "", /^\$argon2id\$/);
    const verification = lastToken(messages, owner, "verification");
    assert.ok(await database.emailVerificationToken.findUnique({ where: { tokenHash: tokenHash(verification) } }));
  });

  await t.test("expires verification links and consumes a valid link atomically", async () => {
    const first = lastToken(messages, owner, "verification");
    await database.emailVerificationToken.update({ where: { tokenHash: tokenHash(first) }, data: { expiresAt: new Date(0) } });
    assert.equal((await client.post("/verify-email", { token: first })).status, 400);
    assert.equal((await client.post("/verify-email", { token: newToken() })).status, 400);
    assert.equal((await client.post("/resend-verification", { email: owner })).status, 202);
    const active = lastToken(messages, owner, "verification");
    assert.equal((await client.post("/resend-verification", { email: owner })).status, 202);
    assert.equal((await client.post("/resend-verification", { email: owner })).status, 202);
    assert.equal((await client.post("/resend-verification", { email: owner })).status, 429);
    const [left, right] = await Promise.all([client.post("/verify-email", { token: active }),
      client.post("/verify-email", { token: active })]);
    assert.deepEqual([left.status, right.status].sort(), [204, 400]);
    assert.ok((await database.user.findUniqueOrThrow({ where: { email: owner } })).emailVerifiedAt);
  });

  await t.test("validates credentials, rotates sessions, and revokes them on logout", async () => {
    const wrong = await client.post("/login", { email: owner, password: "wrong" });
    assert.equal(wrong.status, 401);
    const unknown = await client.post("/login", { email: randomEmail(), password: "wrong" });
    assert.equal(unknown.status, 401);
    assert.equal((await wrong.json()).error.message, (await unknown.json()).error.message);
    const login = await client.post("/login", { email: owner, password });
    assert.equal(login.status, 204);
    const first = client.values.get(sessionName);
    assert.ok(first);
    assert.match(login.headers.getSetCookie().join(";"), /__Host-brajmart_session=[A-Za-z0-9_-]{43}; Path=\/; Expires=.*HttpOnly; Secure; SameSite=None/);
    const me = await client.call("/me");
    const { data } = await me.json();
    assert.equal(data.id, await ownerId());
    assert.equal(data.emailVerified, true);
    assert.ok(!("passwordHash" in data));
    assert.equal((await client.call("/logout", {}, { "X-CSRF-Token": newToken() })).status, 403);
    assert.equal((await client.post("/login", { email: owner, password })).status, 204);
    const second = client.values.get(sessionName);
    assert.ok(second && second !== first);
    assert.equal((await client.call("/me", undefined, { Cookie: `${sessionName}=${first}` })).status, 401);
    client.values.set(sessionName, second);
    assert.equal((await client.post("/logout", {})).status, 204);
    assert.equal((await client.call("/me", undefined, { Cookie: `${sessionName}=${second}` })).status, 401);
  });

  await t.test("makes password reset requests generic, rate limits abuse, and revokes all sessions", async () => {
    const one = browser();
    const two = browser();
    assert.equal((await one.post("/login", { email: owner, password })).status, 204);
    assert.equal((await two.post("/login", { email: owner, password })).status, 204);
    const known = await client.post("/forgot-password", { email: owner });
    const unknown = await client.post("/forgot-password", { email: randomEmail() });
    assert.equal(known.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(await known.json(), await unknown.json());
    const otp = lastOtp(messages, owner);
    const fields = { password: nextPassword, passwordConfirmation: nextPassword };
    assert.equal((await client.post("/forgot-password/verify", { email: owner, otp: "000000" })).status, 400);
    const verified = await client.post("/forgot-password/verify", { email: owner, otp });
    assert.equal(verified.status, 200);
    const token = (await verified.json()).data.token;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const limited = await client.post("/forgot-password", { email: owner });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("Retry-After")) > 0);
    assert.equal((await client.post("/reset-password", { token, ...fields })).status, 204);
    assert.equal((await client.post("/reset-password", { token, ...fields })).status, 400);
    assert.equal((await one.call("/me")).status, 401);
    assert.equal((await two.call("/me")).status, 401);
    assert.equal((await client.post("/login", { email: owner, password })).status, 401);
    assert.equal((await client.post("/login", { email: owner, password: nextPassword })).status, 204);
  });

  await t.test("rejects idle and absolute session expiry and rate limits repeated bad passwords", async () => {
    const expiryEmail = randomEmail();
    createdEmails.add(expiryEmail);
    const expiring = browser();
    assert.equal((await expiring.post("/register", { ...draft, email: expiryEmail })).status, 201);
    assert.equal((await expiring.post("/login", { email: expiryEmail, password })).status, 204);
    let current = expiring.values.get(sessionName);
    assert.ok(current);
    await database.userSession.update({ where: { tokenHash: tokenHash(current) }, data: { idleExpiresAt: new Date(0) } });
    assert.equal((await expiring.call("/me")).status, 401);
    assert.equal((await expiring.post("/login", { email: expiryEmail, password })).status, 204);
    current = expiring.values.get(sessionName);
    assert.ok(current);
    await database.userSession.update({ where: { tokenHash: tokenHash(current) }, data: { expiresAt: new Date(0) } });
    assert.equal((await expiring.call("/me")).status, 401);
    const target = randomEmail();
    for (let index = 0; index < 8; index++) {
      assert.equal((await client.post("/login", { email: target, password: "bad" })).status, 401);
    }
    const blocked = await client.post("/login", { email: target, password: "bad" });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("Retry-After")) > 0);
  });

  await t.test("rejects wrong and replayed OAuth state and securely links a verified email account", async () => {
    const attempt = await client.call("/google");
    assert.equal(attempt.status, 302);
    const state = new URL(attempt.headers.get("Location") ?? "").searchParams.get("state");
    assert.ok(state);
    const missingBinding = await browser().call(`/google/callback?state=${state}&code=existing`);
    assert.equal(missingBinding.status, 303);
    assert.equal(missingBinding.headers.get("Location"), `${origin}/login?error=google_failed`);
    const wrongState = await client.call(`/google/callback?state=${newToken()}&code=existing`);
    assert.equal(wrongState.status, 303);
    assert.equal(wrongState.headers.get("Location"), `${origin}/login?error=google_failed`);
    assert.equal(exchanges, 0);
    const collisionAttempt = await client.call("/google");
    const collisionState = new URL(collisionAttempt.headers.get("Location") ?? "").searchParams.get("state");
    const collisionBinding = client.values.get("__Host-brajmart_oauth");
    assert.ok(collisionState && collisionBinding);
    const collision = await client.call(`/google/callback?state=${collisionState}&code=existing`);
    assert.equal(collision.status, 303);
    assert.equal(collision.headers.get("Location"), `${origin}/onboarding/start`);
    assert.equal(await database.oAuthAccount.count({ where: { userId: await ownerId() } }), 1);
    assert.equal((await (await client.call("/me")).json()).data.id, await ownerId());
    const replay = await client.call(`/google/callback?state=${collisionState}&code=existing`, undefined, {
      Cookie: `__Host-brajmart_oauth=${collisionBinding}`,
    });
    assert.equal(replay.status, 303);
    assert.equal(replay.headers.get("Location"), `${origin}/login?error=google_failed`);
    const expired = await client.call("/google");
    const expiredState = new URL(expired.headers.get("Location") ?? "").searchParams.get("state");
    assert.ok(expiredState);
    await database.oAuthState.update({ where: { stateHash: tokenHash(expiredState) }, data: { expiresAt: new Date(0) } });
    const expiredResult = await client.call(`/google/callback?state=${expiredState}&code=existing`);
    assert.equal(expiredResult.status, 303);
    assert.equal(expiredResult.headers.get("Location"), `${origin}/login?error=google_failed`);
    assert.equal(exchanges, 1);
  });

  await t.test("links through reauthentication and uses the provider subject for returning Google users", async () => {
    const linkLogin = await client.post("/login", { email: owner, password: nextPassword });
    assert.equal(linkLogin.status, 204);
    assert.equal((await client.post("/google/link", { password: "wrong" })).status, 403);
    const link = await client.post("/google/link", { password: nextPassword });
    assert.equal(link.status, 200);
    const linkPayload = await link.json();
    const state = new URL(linkPayload.data.authorizationUrl).searchParams.get("state");
    assert.ok(state);
    const linked = await client.call(`/google/callback?state=${state}&code=existing`);
    assert.equal(linked.headers.get("Location"), `${origin}/account`);
    assert.equal((await (await client.call("/me")).json()).data.googleLinked, true);
    assert.equal((await client.post("/logout", {})).status, 204);
    const again = await client.call("/google");
    const state2 = new URL(again.headers.get("Location") ?? "").searchParams.get("state");
    assert.ok(state2);
    assert.equal((await client.call(`/google/callback?state=${state2}&code=existing`)).headers.get("Location"), `${origin}/account`);
    assert.equal((await (await client.call("/me")).json()).data.id, await ownerId());
  });

  await t.test("requires local verification for external Google email and sanitizes exchange errors", async () => {
    const newClient = browser();
    const start = await newClient.call("/google");
    const state = new URL(start.headers.get("Location") ?? "").searchParams.get("state");
    assert.ok(state);
    assert.equal((await newClient.call(`/google/callback?state=${state}&code=new-account`)).headers.get("Location"), `${origin}/account`);
    const me = await (await newClient.call("/me")).json();
    assert.equal(me.data.email, incomingGoogle);
    assert.equal(me.data.emailVerified, false);
    assert.ok(lastToken(messages, incomingGoogle, "verification"));
    const failed = await newClient.call("/google");
    const badState = new URL(failed.headers.get("Location") ?? "").searchParams.get("state");
    assert.ok(badState);
    const result = await newClient.call(`/google/callback?state=${badState}&code=error`);
    assert.equal(result.headers.get("Location"), `${origin}/login?error=google_failed`);
    assert.doesNotMatch(await result.text(), /sensitive-google-diagnostic/);
    assert.ok(await database.authenticationAuditEvent.count({ where: { userId: await ownerId(), action: "GOOGLE_LINK",
      outcome: "SUCCESS" } }));
  });
});
