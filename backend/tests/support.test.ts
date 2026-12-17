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
const password = "Local Phase Nineteen support password";

test("Phase 19 support cases enforce lifecycle, isolation, internal-note privacy and audit", async (t) => {
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL, LOG_LEVEL: "silent" });
  assert.ok(config.database && config.database.host === "127.0.0.1" && config.database.database.endsWith("_test"));
  const db = createDatabase(config.database);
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
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const supportEvents = await db.notificationEvent.findMany({ where: { kind: "SUPPORT_CASE_UPDATE" }, select: { id: true } });
    if (supportEvents.length > 0) {
      const eventIds = supportEvents.map((event) => event.id);
      await db.billingJob.deleteMany({ where: { subjectId: { in: eventIds } } });
      await db.notificationEvent.deleteMany({ where: { id: { in: eventIds } } });
    }
    await db.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
    await db.platformRoleGrant.deleteMany({ where: { user: { email: { in: [...emails] } } } });
    await db.user.deleteMany({ where: { email: { in: [...emails] } } });
    await db.$disconnect();
  });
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
  const merchant = await user("Support merchant"); const other = await user("Other merchant"); const support = await user("Support agent"); await provisionPlatformRole(db, support.id, "SUPPORT_ADMIN");
  const firstTenant = await db.tenant.create({ data: { name: `Support tenant ${stamp}`, status: "ACTIVE", memberships: { create: { userId: merchant.id, role: "OWNER" } } } }); tenantIds.add(firstTenant.id);
  const secondTenant = await db.tenant.create({ data: { name: `Other tenant ${stamp}`, status: "ACTIVE", memberships: { create: { userId: other.id, role: "OWNER" } } } }); tenantIds.add(secondTenant.id);
  const merchantBrowser = await login(merchant.email); const otherBrowser = await login(other.email); const supportBrowser = await login(support.email);
  await data(await merchantBrowser.mutate("/tenants/select", "POST", { tenantId: firstTenant.id }), 200); await data(await otherBrowser.mutate("/tenants/select", "POST", { tenantId: secondTenant.id }), 200);
  const key = `support-${stamp}`;
  const input = { subject: "Shipment needs review", description: "The shipment is not progressing after the pickup scan.", category: "SHIPMENT", priority: "HIGH", severity: "HIGH" };
  const first = await data(await merchantBrowser.mutate(`/tenants/${firstTenant.id}/support`, "POST", input, { "Idempotency-Key": key }), 201);
  const duplicate = await data(await merchantBrowser.mutate(`/tenants/${firstTenant.id}/support`, "POST", input, { "Idempotency-Key": key }), 201);
  assert.equal(first.id, duplicate.id); assert.equal(await db.supportCase.count({ where: { id: first.id } }), 1);
  assert.equal((await merchantBrowser.mutate(`/tenants/${firstTenant.id}/support`, "POST", { ...input, relatedOrderId: randomUUID() }, { "Idempotency-Key": `invalid-${stamp}` })).status, 422);
  assert.equal((await otherBrowser.call(`/tenants/${firstTenant.id}/support`)).status, 404);
  const queue = await data(await supportBrowser.call("/platform/support"), 200); assert.ok(queue.items.some((row: { id: string }) => row.id === first.id));
  const detail = await data(await supportBrowser.call(`/platform/support/${first.id}`), 200); assert.equal(detail.messages.length, 0);
  const note = await data(await supportBrowser.mutate(`/platform/support/${first.id}/internal-notes`, "POST", { body: "Check the provider scan history." }), 201); assert.equal(note.messages.at(-1).visibility, "INTERNAL");
  const merchantDetail = await data(await merchantBrowser.call(`/tenants/${firstTenant.id}/support/${first.id}`), 200); assert.equal(merchantDetail.messages.some((message: { visibility: string }) => message.visibility === "INTERNAL"), false);
  const reply = await data(await supportBrowser.mutate(`/platform/support/${first.id}/replies`, "POST", { body: "We are reviewing the pickup timeline.", expectedRevision: detail.revision }), 201); assert.equal(reply.messages.at(-1).body, "We are reviewing the pickup timeline.");
  const merchantReply = await data(await merchantBrowser.mutate(`/tenants/${firstTenant.id}/support/${first.id}/replies`, "POST", { body: "Thank you for checking.", expectedRevision: reply.revision }), 201); assert.ok(merchantReply.messages.some((message: { body: string }) => message.body === "Thank you for checking."));
  const triaged = await data(await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "TRIAGED", expectedRevision: merchantReply.revision }), 200); const progress = await data(await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "IN_PROGRESS", expectedRevision: triaged.revision }), 200);
  const resolved = await data(await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "RESOLVED", resolutionSummary: "Pickup event reviewed.", expectedRevision: progress.revision }), 200); assert.equal(resolved.status, "RESOLVED");
  const reopened = await data(await merchantBrowser.mutate(`/tenants/${firstTenant.id}/support/${first.id}/reopen`, "POST", { reason: "The shipment is still delayed.", expectedRevision: resolved.revision }), 200); assert.equal(reopened.status, "IN_PROGRESS");
  assert.equal((await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "CLOSED", closureReason: "Closed for test", expectedRevision: resolved.revision })).status, 409);
  const closed = await data(await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "RESOLVED", resolutionSummary: "Resolved after reopen.", expectedRevision: reopened.revision }), 200); assert.equal(closed.status, "RESOLVED");
  const stale = await supportBrowser.mutate(`/platform/support/${first.id}`, "PATCH", { status: "TRIAGED", expectedRevision: 0 }); assert.equal(stale.status, 409);
  const auditCount = await db.supportCaseEvent.count({ where: { caseId: first.id } }); assert.ok(auditCount >= 8);
  const notifications = await db.notificationEvent.findMany({ where: { kind: "SUPPORT_CASE_UPDATE" }, select: { eventKey: true } }); assert.ok(notifications.some((row) => row.eventKey.startsWith("support-case-created:")));
  const csv = await supportBrowser.call("/platform/support/export.csv"); assert.equal(csv.status, 200); assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
});
