import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { hashPassword, tokenHash } from "../src/modules/auth/security.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { createPlatformRouter, provisionPlatformRole } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";

const origin = "http://127.0.0.1:5173";
const password = "Local Phase Three fixture password";

test("MariaDB-backed HTTP authorization enforces tenant, role and session boundaries", async (t) => {
  const app = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL, LOG_LEVEL: "silent" });
  const config = app.database;
  assert.ok(config && ["127.0.0.1", "localhost", "::1"].includes(config.host) && config.database.endsWith("_test"),
    "Use an isolated loopback database ending in _test.");
  const db = createDatabase(config);
  const authConfig = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, app);
  const scope = new TenantScope(db, new Sessions(db, authConfig));
  const session = resolveSession(scope.sessions, false);
  const logger = createLogger(app);
  const server = createApp(app, {
    logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: authConfig, logger }),
    tenants: createTenantRouter(scope, session), platform: createPlatformRouter(scope, session),
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const stamp = randomUUID();
  const emails = new Set<string>();
  const userIds = new Set<string>();
  const tenantIds = new Set<string>();
  const auditIds = new Set<string>();
  t.after(async () => {
    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.platformAuditEvent.deleteMany({ where: { OR: [
        { tenantId: { in: [...tenantIds] } }, { requestId: { in: [...auditIds] } },
        ...[...userIds].map((userId) => ({ detail: { path: "$.userId", equals: userId } })),
      ] } });
      await db.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
      await db.authenticationAuditEvent.deleteMany({ where: { requestId: { in: [...auditIds] } } });
      await db.user.deleteMany({ where: { email: { in: [...emails] } } });
    } finally {
      await db.$disconnect();
    }
  });

  function browser() {
    const cookies = new Map<string, string>();
    return {
      cookies,
      async call(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
        const response = await fetch(base + path, {
          method, body: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
            ...(method === "GET" ? {} : { Origin: origin, "Content-Type": "application/json" }), ...headers,
          },
        });
        const requestId = response.headers.get("X-Request-ID");
        if (requestId) auditIds.add(requestId);
        for (const cookie of response.headers.getSetCookie()) {
          const pair = cookie.split(";")[0] ?? "";
          const index = pair.indexOf("=");
          if (pair.slice(index + 1)) cookies.set(pair.slice(0, index), pair.slice(index + 1));
          else cookies.delete(pair.slice(0, index));
        }
        return response;
      },
      async mutate(path: string, method: "POST" | "PATCH" | "DELETE", body: unknown = {}) {
        const csrf = await this.call("/auth/csrf");
        assert.equal(csrf.status, 200);
        const { data } = await csrf.json();
        return this.call(path, method, body, { "X-CSRF-Token": data.csrfToken });
      },
    };
  }

  type Browser = ReturnType<typeof browser>;
  async function result(response: Response, status: number) {
    const payload = response.status === 204 ? undefined : await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload?.data;
  }
  const hash = await hashPassword(password);
  async function user(name: string, verified = true) {
    const email = `${name.toLowerCase()}-${stamp}@example.test`;
    emails.add(email);
    const account = await db.user.create({ data: { name, email, passwordHash: hash, emailVerifiedAt: verified ? new Date() : null } });
    userIds.add(account.id);
    return account;
  }
  async function login(email: string) {
    const userBrowser = browser();
    await result(await userBrowser.mutate("/auth/login", "POST", { email, password }), 204);
    return userBrowser;
  }
  async function create(client: Browser, name: string) {
    const data = await result(await client.mutate("/tenants", "POST", { name, contactEmail: `${name.toLowerCase()}@example.test` }), 201);
    tenantIds.add(data.id);
    assert.equal(data.status, "PENDING");
    return data.id as string;
  }
  const select = (client: Browser, tenantId: string) => client.mutate("/tenants/select", "POST", { tenantId });
  const tenantPath = (id: string) => `/tenants/${id}`;
  const memberPath = (tenant: string, person: string) => `${tenantPath(tenant)}/members/${person}`;
  const invitationPath = (tenant: string) => `${tenantPath(tenant)}/invitations`;
  const statusPath = (tenant: string) => `/platform/tenants/${tenant}/status`;

  assert.equal(await checkSchemaBaseline(db)(), true);
  const alice = await user("Alice");
  const bob = await user("Bob");
  const manager = await user("Manager");
  const operator = await user("Operator");
  const viewer = await user("Viewer");
  const support = await user("Support");
  const superAdmin = await user("Super");
  const unverified = await user("Unverified", false);
  await provisionPlatformRole(db, support.id, "SUPPORT_ADMIN");
  await provisionPlatformRole(db, superAdmin.id, "SUPER_ADMIN");
  const a = await login(alice.email);
  const b = await login(bob.email);
  const m = await login(manager.email);
  const o = await login(operator.email);
  const v = await login(viewer.email);
  const supportBrowser = await login(support.email);
  const platform = await login(superAdmin.email);
  const x = await login(unverified.email);
  const alpha = await create(a, "Alpha");
  const beta = await create(b, "Beta");
  const gamma = await create(a, "Gamma");

  await t.test("creation is pending, ownership is local, and public registration cannot grant platform roles", async () => {
    await result(await x.mutate("/tenants", "POST", { name: "Unauthenticated Business" }), 403);
    await result(await a.mutate("/tenants", "POST", { name: "Invalid tenant", status: "ACTIVE" }), 422);
    assert.equal((await result(await a.call("/tenants/active"), 200)), null);
    const owner = await result(await select(a, alpha), 200);
    assert.equal(owner.role, "OWNER");
    assert.ok(owner.permissions.includes("tenant.update"));
    assert.equal(owner.permissions.includes("orders.create"), false);
    const anon = browser();
    await result(await anon.call("/platform/tenants"), 401);
    await result(await anon.call("/platform/me"), 401);
    await result(await anon.call("/tenants"), 401);
    await result(await a.call("/platform/tenants"), 403);
    await result(await a.call("/platform/me"), 403);
    const newEmail = `signup-${stamp}@example.test`;
    emails.add(newEmail);
    const registration = { name: "Local owner", businessName: "Local business", phone: "+919876543210",
      email: newEmail, password, passwordConfirmation: password };
    await result(await anon.mutate("/auth/register", "POST", { ...registration, role: "SUPER_ADMIN" }), 422);
    await result(await anon.mutate("/auth/register", "POST", registration), 201);
    const registered = await db.user.findUniqueOrThrow({ where: { email: newEmail } });
    assert.equal(await db.platformRoleGrant.count({ where: { userId: registered.id } }), 0);
    assert.equal(await db.tenantMembership.count({ where: { userId: registered.id } }), 0);
  });

  await t.test("scoped reads, writes and archives reject other tenant IDs and alternate selectors", async () => {
    await result(await select(b, beta), 200);
    await result(await select(a, beta), 404);
    await result(await a.call(tenantPath(beta)), 404);
    await result(await a.mutate(tenantPath(beta), "PATCH", { name: "Wrong business" }), 404);
    await result(await a.mutate(tenantPath(beta), "DELETE"), 404);
    await result(await a.call(`${tenantPath(alpha)}/members?tenantId=${beta}`), 422);
    await result(await a.call(tenantPath(alpha), "GET", undefined, { "X-Tenant-ID": beta }), 422);
    await result(await a.mutate(tenantPath(alpha), "PATCH", { tenantId: beta, name: "Wrong selector" }), 422);
    await result(await a.mutate(memberPath(alpha, bob.id), "PATCH", { role: "VIEWER" }), 404);
    await result(await a.mutate(memberPath(alpha, bob.id), "DELETE"), 404);
    await result(await a.call(tenantPath(alpha), "PATCH", { name: "Missing CSRF" }), 403);
    assert.equal((await result(await b.call(tenantPath(beta)), 200)).tenant.name, "Beta");
    assert.equal((await result(await b.call(`${tenantPath(beta)}/members`), 200)).items.length, 1);
    await result(await a.mutate(tenantPath(alpha), "PATCH", { name: "Alpha Updated" }), 200);
    const list = await result(await a.call("/tenants"), 200);
    assert.deepEqual(list.items.map((item: { tenant: { id: string } }) => item.tenant.id).sort(), [alpha, gamma].sort());
  });

  await t.test("invitation acceptance binds the verified email and handles revocation, expiry and reuse", async () => {
    const invite = async (email: string, role: string) => result(
      await a.mutate(invitationPath(alpha), "POST", { email, role }), 201);
    const { invitation, token } = await invite(manager.email, "MANAGER");
    const record = await db.tenantInvitation.findUniqueOrThrow({ where: { id: invitation.id } });
    assert.equal(record.tokenHash, tokenHash(token));
    await assert.rejects(db.tenantInvitation.create({
      data: { tenantId: alpha, invitedByUserId: bob.id, email: `foreign-${stamp}@example.test`,
        role: "VIEWER", tokenHash: tokenHash(randomUUID()), expiresAt: new Date(Date.now() + 60000) },
    }), { code: "P2003" });
    await result(await b.mutate("/tenants/invitations/accept", "POST", { token }), 400);
    await result(await b.mutate(`${invitationPath(beta)}/${invitation.id}`, "DELETE"), 404);
    const accepted = await Promise.all([
      m.mutate("/tenants/invitations/accept", "POST", { token }),
      m.mutate("/tenants/invitations/accept", "POST", { token }),
    ]);
    assert.deepEqual(accepted.map((row) => row.status).sort(), [200, 200]);
    assert.equal(await db.tenantMembership.count({ where: { tenantId: alpha, userId: manager.id, status: "ACTIVE" } }), 1);
    const previous = await invite(operator.email, "OPERATOR");
    await result(await a.mutate(`${invitationPath(alpha)}/${previous.invitation.id}`, "DELETE"), 204);
    await result(await o.mutate("/tenants/invitations/accept", "POST", { token: previous.token }), 400);
    const operatorToken = await invite(operator.email, "OPERATOR");
    await result(await o.mutate("/tenants/invitations/accept", "POST", { token: operatorToken.token }), 200);
    const expired = await invite(viewer.email, "VIEWER");
    await db.tenantInvitation.update({ where: { id: expired.invitation.id }, data: { expiresAt: new Date(0) } });
    await result(await v.mutate("/tenants/invitations/accept", "POST", { token: expired.token }), 400);
    const viewerToken = await invite(viewer.email, "VIEWER");
    await result(await v.mutate("/tenants/invitations/accept", "POST", { token: viewerToken.token }), 200);
    const unverifiedToken = await invite(unverified.email, "VIEWER");
    await result(await x.mutate("/tenants/invitations/accept", "POST", { token: unverifiedToken.token }), 403);
    const list = await result(await a.call(invitationPath(alpha)), 200);
    assert.equal(list.items.some((item: Record<string, unknown>) => "token" in item || "tokenHash" in item), false);
  });

  await t.test("tenant roles enforce both route permissions and member-role ceilings", async () => {
    await result(await select(m, alpha), 200);
    await result(await select(o, alpha), 200);
    await result(await select(v, alpha), 200);
    await result(await v.call(`${tenantPath(alpha)}/members`), 200);
    await result(await v.mutate(tenantPath(alpha), "PATCH", { name: "Viewer change" }), 403);
    await result(await o.mutate(memberPath(alpha, alice.id), "PATCH", { role: "VIEWER" }), 403);
    await result(await m.mutate(tenantPath(alpha), "PATCH", { name: "Alpha Managed" }), 200);
    await result(await m.mutate(tenantPath(alpha), "DELETE"), 403);
    await result(await m.mutate(memberPath(alpha, alice.id), "PATCH", { role: "VIEWER" }), 403);
    await result(await m.mutate(memberPath(alpha, viewer.id), "PATCH", { role: "OWNER" }), 403);
    await result(await m.mutate(invitationPath(alpha), "POST", { email: randomUUID() + "@example.test", role: "MANAGER" }), 403);
    await result(await m.mutate(memberPath(alpha, viewer.id), "PATCH", { role: "OPERATOR" }), 200);
    assert.equal((await result(await v.call("/tenants/active"), 200)).role, "OPERATOR");
    await result(await a.mutate(memberPath(alpha, alice.id), "DELETE"), 409);
    await result(await a.mutate(memberPath(alpha, alice.id), "PATCH", { status: "SUSPENDED", reason: "owner self-change" }), 409);
    await result(await a.mutate(memberPath(alpha, alice.id), "PATCH", { role: "MANAGER", reason: "owner self-change" }), 409);
    await result(await a.mutate(memberPath(alpha, alice.id), "PATCH", { role: "MANAGER" }), 409);
    await result(await a.mutate(memberPath(alpha, manager.id), "PATCH", { role: "OWNER" }), 200);
    const ownerChanges = await Promise.all([
      a.mutate(memberPath(alpha, alice.id), "PATCH", { role: "MANAGER" }),
      m.mutate(memberPath(alpha, manager.id), "PATCH", { role: "MANAGER" }),
    ]);
    assert.deepEqual(ownerChanges.map((response) => response.status).sort(), [409, 409]);
    await result(await a.mutate(memberPath(alpha, manager.id), "PATCH", { role: "MANAGER", reason: "ownership handoff" }), 200);
    const activeOwner = await db.tenantMembership.findFirstOrThrow({ where: { tenantId: alpha, role: "OWNER", status: "ACTIVE" } });
    assert.equal(await db.tenantMembership.count({ where: { tenantId: alpha, role: "OWNER", status: "ACTIVE" } }), 1);
    if (activeOwner.userId === manager.id) {
      await result(await m.mutate(memberPath(alpha, alice.id), "PATCH", { role: "OWNER" }), 200);
      await result(await a.mutate(memberPath(alpha, manager.id), "PATCH", { role: "MANAGER" }), 200);
    } else {
      await result(await a.mutate(memberPath(alpha, manager.id), "PATCH", { role: "MANAGER" }), 200);
    }
  });

  await t.test("tenant switches and membership changes invalidate stale authorization", async () => {
    await result(await select(a, gamma), 200);
    assert.equal((await result(await a.call("/tenants/active"), 200)).tenant.id, gamma);
    await result(await a.call(tenantPath(alpha)), 404);
    await result(await a.mutate(tenantPath(alpha), "PATCH", { name: "Stale scope" }), 404);
    await result(await select(a, alpha), 200);
    await result(await a.mutate(memberPath(alpha, operator.id), "PATCH", { status: "SUSPENDED" }), 200);
    assert.equal(await result(await o.call("/tenants/active"), 200), null);
    await result(await o.call(tenantPath(alpha)), 404);
    await result(await select(o, alpha), 404);
    await result(await a.mutate(memberPath(alpha, operator.id), "PATCH", { status: "ACTIVE" }), 200);
    await result(await select(o, alpha), 200);
    await result(await a.mutate(memberPath(alpha, operator.id), "DELETE"), 204);
    await result(await o.call(tenantPath(alpha)), 404);
    assert.equal((await result(await o.call("/tenants"), 200)).items.length, 0);
  });

  await t.test("separate platform grants authorize and audit explicit lifecycle operations", async () => {
    const access = await result(await supportBrowser.call("/platform/me"), 200);
    assert.deepEqual(access, {
      role: "SUPPORT_ADMIN",
      permissions: [
        "platform.clients.read",
        "platform.settings.read",
        "platform.financial.read",
        "platform.communications.read",
        "platform.support.read",
        "platform.support.reply",
        "platform.support.assign",
        "platform.support.manage",
        "platform.support.internal_note",
        "platform.support.export",
        "operations.jobs.read",
      ],
    });
    assert.equal((await result(await platform.call("/platform/me"), 200)).role, "SUPER_ADMIN");
    const supportList = await result(await supportBrowser.call("/platform/tenants"), 200);
    assert.ok(supportList.items.some((item: { id: string }) => item.id === alpha));
    assert.ok(supportList.items.every((item: Record<string, unknown>) => !("contactEmail" in item)));
    await result(await supportBrowser.mutate(statusPath(alpha), "PATCH", { status: "ACTIVE" }), 403);
    await result(await supportBrowser.call("/platform/audit"), 403);
    await result(await a.mutate(statusPath(alpha), "PATCH", { status: "ACTIVE" }), 403);
    await result(await platform.call(tenantPath(alpha)), 404);
    await result(await platform.mutate(statusPath(alpha), "PATCH", { status: "SUSPENDED" }), 409);
    await result(await platform.mutate(statusPath(alpha), "PATCH", { status: "ACTIVE" }), 409);
    // Simulate the already-active data retained from the Phase 3 deployment.
    await db.$transaction(async (tx) => {
      await tx.businessApplication.delete({ where: { tenantId: alpha } });
      await tx.tenant.update({ where: { id: alpha }, data: { status: "ACTIVE" } });
    });
    assert.ok((await result(await a.call("/tenants/active"), 200)).permissions.includes("orders.create"));
    await result(await platform.mutate(statusPath(alpha), "PATCH", { status: "SUSPENDED" }), 200);
    assert.equal(await result(await a.call("/tenants/active"), 200), null);
    await result(await a.mutate(tenantPath(alpha), "PATCH", { name: "Suspended" }), 404);
    await result(await select(a, alpha), 403);
    await result(await platform.mutate(statusPath(alpha), "PATCH", { status: "ACTIVE" }), 200);
    await result(await select(a, alpha), 200);
    await result(await platform.call("/platform/audit"), 200);
    const users = await result(await platform.call("/platform/users"), 200);
    assert.ok(users.items.some((item: { id: string; platformRole: { role: string } | null }) => item.id === support.id && item.platformRole?.role === "SUPPORT_ADMIN"));
    assert.equal((await result(await platform.call(`/platform/users/${support.id}/memberships`), 200)).user.email, support.email);
    assert.ok((await result(await platform.call("/platform/invitations"), 200)).items.length >= 1);
    assert.ok((await result(await platform.call("/platform/access-audit"), 200)).items.length >= 1);
    await result(await supportBrowser.call("/platform/users"), 200);
    await result(await supportBrowser.mutate(`/platform/users/${support.id}/platform-role`, "PATCH", { role: "SUPPORT_ADMIN" }), 403);
    await result(await platform.mutate(`/platform/users/${superAdmin.id}/platform-role`, "PATCH", { role: null }), 409);
    assert.equal(await db.platformAuditEvent.count({ where: { tenantId: alpha, action: "PLATFORM_TENANT_STATUS_CHANGED" } }), 2);
    await result(await select(a, gamma), 200);
    await result(await a.mutate(tenantPath(gamma), "DELETE"), 204);
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: gamma } })).status, "ARCHIVED");
    await result(await select(a, gamma), 403);
    await provisionPlatformRole(db, support.id, null);
    await result(await supportBrowser.call("/platform/tenants"), 403);
  });

  await t.test("expired and revoked sessions cannot select or read businesses", async () => {
    const key = b.cookies.get("brajmart_session");
    assert.ok(key);
    await db.userSession.update({ where: { tokenHash: tokenHash(key) }, data: { expiresAt: new Date(0) } });
    await result(await b.call(tenantPath(beta)), 401);
    const signedIn = await login(bob.email);
    const newer = signedIn.cookies.get("brajmart_session");
    assert.ok(newer);
    await result(await signedIn.mutate("/auth/logout", "POST"), 204);
    signedIn.cookies.set("brajmart_session", newer);
    await result(await signedIn.call("/tenants"), 401);
    await result(await b.mutate("/tenants/select", "POST", { tenantId: beta }), 401);
  });
});
