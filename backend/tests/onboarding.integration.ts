import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { Writable } from "node:stream";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { hashPassword } from "../src/modules/auth/security.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { createPlatformRouter, provisionPlatformRole } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";

const origin = "http://127.0.0.1:5173";
const fixturePassword = "Synthetic Phase 5 fixture password";
const syntheticSecret = "fixture-only-courier-secret-never-persist";

test("onboarding enforces permission, revision, catalog and payment gates against MariaDB", async (t) => {
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL });
  assert.ok(config.database && ["127.0.0.1", "localhost", "::1"].includes(config.database.host) &&
    config.database.database.endsWith("_test"), "Use an isolated loopback database ending in _test.");
  const db = createDatabase(config.database);
  const logLines: string[] = [];
  const logger = pino(new Writable({ write(chunk, _encoding, callback) { logLines.push(String(chunk)); callback(); } }));
  const auth = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const scope = new TenantScope(db, new Sessions(db, auth));
  const session = resolveSession(scope.sessions, false);
  const server = createApp(config, {
    logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: auth, logger }),
    tenants: createTenantRouter(scope, session), platform: createPlatformRouter(scope, session),
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const api = `http://127.0.0.1:${addr.port}/api/v1`;
  const tag = randomUUID().slice(0, 10);
  const requestIds = new Set<string>();
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  const codes: string[] = [];
  t.after(async () => {
    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.platformAuditEvent.deleteMany({ where: { OR: [
        { tenantId: { in: tenantIds } }, { requestId: { in: [...requestIds] } },
        ...userIds.map((userId) => ({ detail: { path: "$.userId", equals: userId } })),
      ] } });
      await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
      await db.onboardingPlan.deleteMany({ where: { code: { in: codes } } });
      await db.courierProvider.deleteMany({ where: { code: { in: codes } } });
      await db.authenticationAuditEvent.deleteMany({ where: { requestId: { in: [...requestIds] } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await db.$disconnect();
    }
  });

  const hash = await hashPassword(fixturePassword);
  async function account(prefix: string, role?: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const email = `${prefix}-${tag}@example.test`;
    const user = await db.user.create({ data: { name: prefix, email, emailVerifiedAt: new Date(), passwordHash: hash } });
    userIds.push(user.id);
    if (role) await provisionPlatformRole(db, user.id, role);
    const client = browser();
    await check(await client.write("/auth/login", "POST", { email, password: fixturePassword }), 204);
    return { user, client };
  }
  function browser() {
    const cookies = new Map<string, string>();
    async function request(path: string, method = "GET", body?: unknown, csrf?: string, key?: string) {
      const response = await fetch(api + path, {
        method,
        headers: {
          Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
          ...(method !== "GET" ? { Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": csrf ?? "",
            "Idempotency-Key": key ?? randomUUID() } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const requestId = response.headers.get("X-Request-ID");
      if (requestId) requestIds.add(requestId);
      for (const cookie of response.headers.getSetCookie()) {
        const pair = (cookie.split(";")[0] ?? "").split("=");
        if (!pair[0]) continue;
        if (pair[1]) cookies.set(pair[0], pair[1]); else cookies.delete(pair[0]);
      }
      return response;
    }
    return { get: (path: string) => request(path), async write(path: string, method: string, body: unknown, key?: string) {
      const csrf = await check(await request("/auth/csrf"), 200);
      return request(path, method, body, csrf.csrfToken, key);
    } };
  }
  async function check(response: Response, status: number, errorCode?: string) {
    const payload = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    if (errorCode) assert.equal(payload.error.code, errorCode);
    return payload?.data;
  }
  async function create(client: ReturnType<typeof browser>, name: string) {
    const tenant = await check(await client.write("/tenants", "POST", { name }), 201);
    tenantIds.push(tenant.id);
    await check(await client.write("/tenants/select", "POST", { tenantId: tenant.id }), 200);
    return tenant.id as string;
  }
  const { user: reviewer, client: admin } = await account("reviewer", "SUPER_ADMIN");
  const { user: secondReviewer, client: secondAdmin } = await account("second-reviewer", "SUPER_ADMIN");
  const { client: support } = await account("support", "SUPPORT_ADMIN");
  const { user: businessOwner, client: owner } = await account("owner");
  const { client: other } = await account("other");
  const tenantId = await create(owner, `Phase 5 Alpha ${tag}`);
  const otherTenant = await create(other, `Phase 5 Beta ${tag}`);
  await db.tenantDocument.create({ data: {
    tenantId, uploadedBy: businessOwner.id, category: "BUSINESS_REGISTRATION", originalFilename: "registration.pdf",
    extension: "pdf", mimeType: "application/pdf", byteSize: 16, sha256: randomBytes(32).toString("hex"),
    keyId: "test-fixture", ciphertext: Buffer.from("fixture-document"),
  } });
  const ownPath = `/tenants/${tenantId}/onboarding`;
  const appPath = `/platform/applications/${tenantId}`;
  const data = {
    legalName: "Verified fixture business", contactName: "Fixture contact", phone: "+919876543210",
    businessType: "COMPANY", address: "42 Dispatch Road, Local Test City", monthlyVolume: 150,
  };
  let planId: string;
  let savedProviderId: string;

  await t.test("verified identity and business creation remain pending with isolated application access", async () => {
    const draft = await check(await owner.get(ownPath), 200);
    assert.equal(draft.tenant.status, "PENDING");
    assert.equal(draft.application.state, "REGISTERED");
    assert.equal(draft.emailVerified, true);
    await check(await admin.write(`/platform/tenants/${tenantId}/status`, "PATCH", { status: "ACTIVE" }), 409, "PAYMENT_REQUIRED");
    const current = await check(await owner.get("/tenants/active"), 200);
    assert.equal(current.permissions.includes("shipments.book"), false);
    await check(await owner.get(`/tenants/${otherTenant}/onboarding`), 404);
    await check(await other.write(ownPath, "POST", data), 404);
    await check(await other.get(`${ownPath}/history`), 404);
    await check(await owner.write(`${appPath}/assignments`, "POST", { providerId: randomUUID() }), 403);
    await db.user.update({ where: { id: businessOwner.id }, data: { emailVerifiedAt: null } });
    await check(await owner.write(ownPath, "POST", data), 403, "EMAIL_VERIFICATION_REQUIRED");
    await db.user.update({ where: { id: businessOwner.id }, data: { emailVerifiedAt: new Date() } });
    assert.equal((await check(await owner.get(ownPath), 200)).application.state, "REGISTERED");
  });

  await t.test("reviews capture reasons and revisions with authenticated administrator permissions", async () => {
    const key = randomUUID();
    await check(await owner.write(ownPath, "POST", data, key), 204);
    await check(await owner.write(ownPath, "POST", data, key), 204);
    const list = await check(await admin.get(`/platform/applications?q=${tag}&state=PENDING_APPROVAL&limit=1`), 200);
    assert.deepEqual(list.items.map((item: { tenant: { id: string } }) => item.tenant.id), [tenantId]);
    await check(await owner.write(`${appPath}/review`, "POST", { decision: "APPROVE", revision: 1 }), 403);
    await check(await support.get(appPath), 403);
    await check(await support.write(`${appPath}/review`, "POST", { decision: "APPROVE", revision: 1 }), 403);
    await provisionPlatformRole(db, businessOwner.id, "SUPER_ADMIN");
    await check(await owner.write(`${appPath}/review`, "POST", { decision: "APPROVE", revision: 1 }), 403, "SELF_REVIEW_DENIED");
    await provisionPlatformRole(db, businessOwner.id, null);
    await check(await admin.write(`${appPath}/review`, "POST", { decision: "REJECT", revision: 1 }), 422, "VALIDATION_FAILED");
    await check(await admin.write(`${appPath}/review`, "POST", { decision: "REQUEST_INFORMATION", revision: 1,
      reason: "Please confirm your dispatch address." }), 204);
    await check(await owner.write(ownPath, "POST", data), 422, "APPLICATION_RESPONSE_REQUIRED");
    await check(await owner.write(ownPath, "POST", { ...data, response: "Our dispatch address is confirmed." }), 204);
    await check(await admin.write(`${appPath}/review`, "POST", { decision: "APPROVE", revision: 1 }), 409, "APPLICATION_STATE_CONFLICT");
    await check(await admin.write(`${appPath}/review`, "POST", { decision: "REJECT", revision: 2,
      reason: "Please supply the full registered name." }), 204);
    assert.match((await check(await owner.get(ownPath), 200)).application.reviewNote, /registered name/);
    await check(await owner.write(ownPath, "POST", { ...data, legalName: "Verified fixture registered business" }), 204);
    const history = await check(await admin.get(`${appPath}/submissions?limit=2`), 200);
    assert.equal(history.nextCursor, "2");
    assert.equal(history.items[1].reviewNote, "Please supply the full registered name.");
    const oldest = await check(await admin.get(`${appPath}/submissions?before=2`), 200);
    assert.equal(oldest.items[0].reviewNote, "Please confirm your dispatch address.");
  });

  await t.test("concurrent review and replay commit one approved transition and a durable actor audit", async () => {
    const key = randomUUID();
    const secondKey = randomUUID();
    const body = { decision: "APPROVE", revision: 3 };
    const responses = await Promise.all([
      admin.write(`${appPath}/review`, "POST", body, key),
      secondAdmin.write(`${appPath}/review`, "POST", body, secondKey),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [204, 409]);
    const firstWon = responses[0]?.status === 204;
    const audit = await db.platformAuditEvent.findMany({
      where: { tenantId, action: "ONBOARDING_REVIEWED", detail: { path: "$.to", equals: "ADMIN_APPROVED" } },
    });
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actorId, firstWon ? reviewer.id : secondReviewer.id);
    assert.equal(audit[0]?.actorRole, "SUPER_ADMIN");
    assert.ok(audit[0]?.requestId && requestIds.has(audit[0].requestId));
    const winner = firstWon ? admin : secondAdmin;
    const winningKey = firstWon ? key : secondKey;
    await check(await winner.write(`${appPath}/review`, "POST", body, winningKey), 204);
    await check(await winner.write(`${appPath}/review`, "POST", { decision: "REJECT", revision: 3,
      reason: "Conflicting repeat request." }, winningKey), 409, "IDEMPOTENCY_CONFLICT");
    assert.equal((await check(await owner.get(ownPath), 200)).application.state, "ADMIN_APPROVED");
    assert.equal((await check(await owner.get(`${ownPath}/history`), 200)).items.some((item: object) => "actor" in item), false);
  });

  await t.test("configurable plans, catalog checks, and concurrent assignments enforce the configured budget", async () => {
    const code = `local-${tag}-plan`;
    codes.push(code);
    const fields = { name: "Fixture plan", description: "Local test configuration", proposedMonthlyPrice: "200", serviceLimit: 1, enabled: false };
    const plan = await check(await admin.write("/platform/plans", "POST", { ...fields, code }), 201);
    planId = plan.id;
    await check(await admin.write(`${appPath}/plan`, "PUT", { planId }), 422, "PLAN_UNAVAILABLE");
    await check(await admin.write(`/platform/plans/${planId}`, "PUT", { ...fields, enabled: true }), 200);
    await check(await admin.write(`${appPath}/plan`, "PUT", { planId }), 204);
    const catalog = await check(await admin.get("/platform/providers?limit=100"), 200);
    const track = catalog.items.find((row: { code: string }) => row.code === "trackcourier");
    assert.ok(track);
    await check(await admin.write(`/platform/providers/${track.id}/capabilities/SHIPMENT_BOOKING`, "PATCH", { enabled: true }), 422,
      "CAPABILITY_UNVERIFIED");
    await check(await admin.write(`${appPath}/assignments`, "POST", { providerId: track.id }), 422, "PROVIDER_UNAVAILABLE");
    await check(await admin.write("/platform/providers", "POST", { code: `local-${tag}-secret`, name: "Invalid fixture",
      enabled: true, credentials: syntheticSecret }), 422);
    const createProvider = async (prefix: string) => {
      const code = `local-${tag}-${prefix}`;
      codes.push(code);
      return check(await admin.write("/platform/providers", "POST", { code, name: `Fixture ${prefix}`, enabled: true }), 201);
    };
    const p1 = await createProvider("one");
    const p2 = await createProvider("two");
    await check(await admin.write(`/platform/providers/${p1.id}/capabilities/TRACKING`, "PATCH", { enabled: true }), 422,
      "CAPABILITY_UNVERIFIED");
    const a = (providerId: string) => admin.write(`${appPath}/assignments`, "POST", { providerId });
    const concurrent = await Promise.all([a(p1.id), a(p2.id)]);
    assert.deepEqual(concurrent.map((response) => response.status).sort(), [204, 409]);
    savedProviderId = concurrent[0]?.status === 204 ? p1.id : p2.id;
    await check(await a(savedProviderId), 409, "ASSIGNMENT_EXISTS");
    assert.equal(await db.tenantCourierAssignment.count({ where: { tenantId, active: true } }), 1);
    await check(await admin.write(`${appPath}/assignments/${savedProviderId}`, "PATCH", { active: false }), 204);
    assert.equal((await check(await owner.get(ownPath), 200)).application.state, "PLAN_ASSIGNED");
    await check(await admin.write(`${appPath}/assignments/${savedProviderId}`, "PATCH", { active: true }), 204);
    assert.equal((await check(await owner.get(ownPath), 200)).application.state, "SERVICES_ASSIGNED");
    const growth = await db.onboardingPlan.findUniqueOrThrow({ where: { code: "growth" } });
    await check(await admin.write(`${appPath}/plan`, "PUT", { planId: growth.id }), 204);
    const extraProviderId = savedProviderId === p1.id ? p2.id : p1.id;
    await check(await a(extraProviderId), 204);
    await check(await admin.write(`${appPath}/plan`, "PUT", { planId }), 409, "SERVICE_LIMIT_REACHED");
    await check(await admin.write(`${appPath}/assignments/${extraProviderId}`, "PATCH", { active: false }), 204);
    await check(await admin.write(`${appPath}/plan`, "PUT", { planId }), 204);
  });

  await t.test("payment handoff leaves tenant pending with no admin activation and safe audit records", async () => {
    await check(await admin.write(`${appPath}/payment-pending`, "POST", {}), 204);
    const detail = await check(await owner.get(ownPath), 200);
    assert.equal(detail.tenant.status, "PENDING");
    assert.equal(detail.application.state, "PAYMENT_PENDING");
    assert.equal(detail.application.assignedPlanId, planId);
    assert.equal(detail.assignments[0].provider.id, savedProviderId);
    await check(await admin.write(`/platform/tenants/${tenantId}/status`, "PATCH", { status: "ACTIVE" }), 409, "PAYMENT_REQUIRED");
    await check(await admin.write(`${appPath}/assignments/${savedProviderId}`, "PATCH", { active: false }), 409);
    const audit = await db.platformAuditEvent.findMany({ where: { tenantId }, take: 30 });
    assert.ok(audit.every((row) => row.actorRole === "SUPER_ADMIN" && row.requestId && row.actorId));
    assert.doesNotMatch(JSON.stringify(audit) + logLines.join(" "), new RegExp(syntheticSecret));
    assert.doesNotMatch(logLines.join(" "), /Synthetic Phase 5 fixture password/);
  });
});
