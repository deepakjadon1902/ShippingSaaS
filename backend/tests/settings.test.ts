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
import { hashPassword } from "../src/modules/auth/security.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { provisionPlatformRole, createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";

const origin = "http://127.0.0.1:5173";
const password = "Local Phase Twenty settings password";

test("Phase 20 settings persist safely across tenant and platform boundaries", async (t) => {
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL, LOG_LEVEL: "silent" });
  assert.ok(config.database?.database.endsWith("_test"));
  const db = createDatabase(config.database!);
  const authConfig = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const scope = new TenantScope(db, new Sessions(db, authConfig));
  const session = resolveSession(scope.sessions, false);
  const logger = createLogger(config);
  const server = createApp(config, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: authConfig, logger }),
    tenants: createTenantRouter(scope, session), platform: createPlatformRouter(scope, session) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const stamp = randomUUID(); const emails = new Set<string>(); const tenantIds = new Set<string>();
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); await db.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } }); await db.platformRoleGrant.deleteMany({ where: { user: { email: { in: [...emails] } } } }); await db.user.deleteMany({ where: { email: { in: [...emails] } } }); await db.$disconnect(); });
  function browser() {
    const cookies = new Map<string, string>();
    return { async call(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
      const response = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "), ...(method === "GET" ? {} : { Origin: origin, "Content-Type": "application/json" }), ...headers } });
      for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(";")[0] ?? ""; const index = pair.indexOf("="); if (pair.slice(index + 1)) cookies.set(pair.slice(0, index), pair.slice(index + 1)); }
      return response;
    }, async mutate(path: string, method: "POST" | "PATCH", body: unknown = {}, headers: Record<string, string> = {}) {
      const csrf = await this.call("/auth/csrf"); assert.equal(csrf.status, 200); const { data } = await csrf.json() as { data: { csrfToken: string } };
      return this.call(path, method, body, { "X-CSRF-Token": data.csrfToken, ...headers });
    } };
  }
  async function data(response: Response, expected: number) { const payload = response.status === 204 ? undefined : await response.json(); assert.equal(response.status, expected, JSON.stringify(payload)); return payload?.data; }
  const hash = await hashPassword(password);
  async function user(label: string) { const email = `${label.toLowerCase().replaceAll(" ", "-")}-${stamp}@example.test`; emails.add(email); return db.user.create({ data: { email, name: label, passwordHash: hash, emailVerifiedAt: new Date() } }); }
  async function login(email: string) { const client = browser(); await data(await client.mutate("/auth/login", "POST", { email, password }), 204); return client; }
  assert.equal(await checkSchemaBaseline(db)(), true);
  const owner = await user("Settings owner"); const manager = await user("Settings manager"); const support = await user("Settings support"); const superAdmin = await user("Settings super");
  await provisionPlatformRole(db, support.id, "SUPPORT_ADMIN"); await provisionPlatformRole(db, superAdmin.id, "SUPER_ADMIN");
  const tenant = await db.tenant.create({ data: { name: `Settings tenant ${stamp}`, status: "ACTIVE", memberships: { create: [{ userId: owner.id, role: "OWNER" }, { userId: manager.id, role: "MANAGER" }] } } }); tenantIds.add(tenant.id);
  const otherTenant = await db.tenant.create({ data: { name: `Other settings ${stamp}`, status: "ACTIVE", memberships: { create: { userId: (await user("Other owner")).id, role: "OWNER" } } } }); tenantIds.add(otherTenant.id);
  const ownerBrowser = await login(owner.email); const managerBrowser = await login(manager.email); const supportBrowser = await login(support.email); const superBrowser = await login(superAdmin.email);
  await data(await ownerBrowser.mutate("/tenants/select", "POST", { tenantId: tenant.id }), 200); await data(await managerBrowser.mutate("/tenants/select", "POST", { tenantId: tenant.id }), 200);
  const initial = await data(await ownerBrowser.call(`/tenants/${tenant.id}/settings`), 200); assert.equal(initial.settings.timezone, "Asia/Kolkata");
  const profile = await data(await ownerBrowser.mutate(`/tenants/${tenant.id}`, "PATCH", { legalName: "Settings Legal Pvt Ltd", addressLine1: "1 Local Way", city: "Mathura", country: "India", taxId: "GST-LOCAL-20" }), 200); assert.equal(profile.legalName, "Settings Legal Pvt Ltd");
  const preferences = await data(await ownerBrowser.mutate(`/tenants/${tenant.id}/settings`, "PATCH", { timezone: "UTC", dateFormat: "YYYY-MM-DD", currency: "USD", brandDisplayName: "Settings Store", brandPrimaryColor: "#123456", expectedRevision: initial.settings.revision }), 200); assert.equal(preferences.timezone, "UTC");
  const persisted = await data(await managerBrowser.call(`/tenants/${tenant.id}/settings`), 200); assert.equal(persisted.tenant.city, "Mathura"); assert.equal(persisted.settings.brandPrimaryColor, "#123456");
  assert.equal((await managerBrowser.mutate(`/tenants/${tenant.id}`, "PATCH", { legalName: "Unauthorized Legal" })).status, 403);
  assert.equal((await ownerBrowser.mutate(`/tenants/${tenant.id}/settings`, "PATCH", { timezone: "Mars/Colony", expectedRevision: persisted.settings.revision })).status, 422);
  assert.equal((await ownerBrowser.mutate(`/tenants/${tenant.id}/settings`, "PATCH", { brandPrimaryColor: "red", expectedRevision: persisted.settings.revision })).status, 422);
  assert.equal((await ownerBrowser.mutate(`/tenants/${tenant.id}/settings`, "PATCH", { currency: "INR", expectedRevision: 0 })).status, 409);
  assert.equal((await managerBrowser.call(`/tenants/${otherTenant.id}/settings`)).status, 404);
  const supportSettings = await data(await supportBrowser.call("/platform/settings"), 200); assert.equal(supportSettings.canManage, false); assert.equal((await supportBrowser.mutate("/platform/settings", "PATCH", { displayName: "Nope" })).status, 403);
  const before = await data(await superBrowser.call("/platform/settings"), 200); const updated = await data(await superBrowser.mutate("/platform/settings", "PATCH", { displayName: "Local Platform", maxImportRows: 10000, expectedRevision: before.settings.revision }), 200); assert.equal(updated.displayName, "Local Platform");
  assert.ok(await db.tenantAuditEvent.count({ where: { tenantId: tenant.id, action: { in: ["TENANT_PROFILE_UPDATED", "TENANT_SETTINGS_UPDATED"] } } }));
  assert.ok(await db.platformAuditEvent.count({ where: { action: "PLATFORM_SETTINGS_UPDATED" } }));
});
