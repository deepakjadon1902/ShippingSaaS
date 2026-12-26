import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { parseEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { ApiError } from "../src/middleware/errors.js";
import { createAuthRouter } from "../src/modules/auth/router.js";
import { hashPassword } from "../src/modules/auth/security.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { classifyJobFailure, claimJob, finishJob, failJob, validateJobPayload } from "../src/modules/billing/jobs.js";
import { enqueueDueSchedules, ensureTrackingSchedules, nextDailyOccurrence } from "../src/modules/automation/schedules.js";
import { provisionPlatformRole, createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";

const origin = "http://127.0.0.1:5173";
const password = "Local Phase Twenty One automation password";

test("Phase 21 durable jobs claim once, recover leases, schedule safely and protect operator actions", async (t) => {
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin, DATABASE_URL: process.env.TEST_DATABASE_URL, LOG_LEVEL: "silent" });
  assert.ok(config.database?.database.endsWith("_test"));
  const db = createDatabase(config.database!);
  const authConfig = parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config);
  const scope = new TenantScope(db, new Sessions(db, authConfig));
  const session = resolveSession(scope.sessions, false);
  const logger = createLogger(config);
  const server = createApp(config, { logger, checkReadiness: checkSchemaBaseline(db), auth: createAuthRouter({ database: db, config: authConfig, logger }), platform: createPlatformRouter(scope, session) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const stamp = randomUUID(); const emails = new Set<string>(); const userIds: string[] = []; const jobIds: string[] = []; const scheduleIds: string[] = [];
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const scheduledJobs = await db.billingJob.findMany({ where: { dedupeKey: { startsWith: "schedule:" } }, select: { id: true } });
    const cleanupJobIds = [...new Set([...jobIds, ...scheduledJobs.map((row) => row.id)])];
    await db.billingJobAttempt.deleteMany({ where: { jobId: { in: cleanupJobIds } } });
    await db.billingJob.deleteMany({ where: { id: { in: cleanupJobIds } } });
    await db.automationSchedule.deleteMany({ where: { key: { startsWith: `phase21-${stamp}` } } });
    await db.platformAuditEvent.deleteMany({ where: { actorId: { in: userIds } } });
    await db.platformRoleGrant.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });
  function browser() {
    const cookies = new Map<string, string>();
    return { async call(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
      const response = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "), ...(method === "GET" ? {} : { Origin: origin, "Content-Type": "application/json" }), ...headers } });
      for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(";")[0] ?? ""; const index = pair.indexOf("="); if (pair.slice(index + 1)) cookies.set(pair.slice(0, index), pair.slice(index + 1)); }
      return response;
    }, async mutate(path: string, body: unknown = {}) {
      const csrf = await this.call("/auth/csrf"); assert.equal(csrf.status, 200); const { data } = await csrf.json() as { data: { csrfToken: string } };
      return this.call(path, "POST", body, { "X-CSRF-Token": data.csrfToken });
    } };
  }
  const hash = await hashPassword(password);
  async function user(label: string, role: "SUPER_ADMIN" | "SUPPORT_ADMIN") {
    const email = `${label.toLowerCase().replaceAll(" ", "-")}-${stamp}@example.test`; emails.add(email);
    const row = await db.user.create({ data: { email, name: label, passwordHash: hash, emailVerifiedAt: new Date() } }); userIds.push(row.id); await provisionPlatformRole(db, row.id, role); return row;
  }
  async function login(email: string) { const client = browser(); const csrf = await client.call("/auth/csrf"); const { data } = await csrf.json() as { data: { csrfToken: string } }; assert.equal((await client.call("/auth/login", "POST", { email, password }, { Origin: origin, "Content-Type": "application/json", "X-CSRF-Token": data.csrfToken })).status, 204); return client; }
  async function payload(response: Response) { return response.status === 204 ? undefined : await response.json() as { data?: unknown; error?: unknown }; }
  assert.equal(await checkSchemaBaseline(db)(), true);
  const support = await user("Phase21 support", "SUPPORT_ADMIN");
  const superAdmin = await user("Phase21 super", "SUPER_ADMIN");
  const supportBrowser = await login(support.email); const superBrowser = await login(superAdmin.email);

  const now = new Date("2026-12-04T03:00:00.000Z");
  assert.equal(nextDailyOccurrence(now, "Asia/Kolkata", 9, 0).toISOString(), "2026-12-04T03:30:00.000Z");
  assert.equal(nextDailyOccurrence(new Date("2026-12-04T04:00:00.000Z"), "Asia/Kolkata", 9, 0).toISOString(), "2026-12-05T03:30:00.000Z");
  assert.equal(nextDailyOccurrence(now, "Asia/Kolkata", 18, 0).toISOString(), "2026-12-04T12:30:00.000Z");
  assert.equal(nextDailyOccurrence(new Date("2026-12-04T13:00:00.000Z"), "Asia/Kolkata", 18, 0).toISOString(), "2026-12-05T12:30:00.000Z");
  await ensureTrackingSchedules(db, now);
  const schedule = await db.automationSchedule.findFirstOrThrow({ where: { key: "tracking-poll-asia-kolkata-0900" } });
  const eveningSchedule = await db.automationSchedule.findFirstOrThrow({ where: { key: "tracking-poll-asia-kolkata-1800" } });
  scheduleIds.push(schedule.id, eveningSchedule.id);
  assert.equal(eveningSchedule.cron, "0 18 * * *");
  await db.automationSchedule.update({ where: { id: schedule.id }, data: { key: `phase21-${stamp}-schedule`, nextRunAt: new Date("2026-12-03T03:30:00.000Z"), kind: "TRACKING_SWEEP" } });
  const queuedSchedules = await enqueueDueSchedules(db, now, 20);
  assert.ok(queuedSchedules >= 1);
  const scheduleJob = await db.billingJob.findFirstOrThrow({ where: { scheduleId: schedule.id } }); jobIds.push(scheduleJob.id);
  const scheduleAfter = await db.automationSchedule.findUniqueOrThrow({ where: { id: schedule.id } }); assert.ok(scheduleAfter.nextRunAt > now);

  const job = await db.billingJob.create({ data: { kind: "LABEL_GENERATE", subjectId: randomUUID(), dedupeKey: `phase21-job:${stamp}`, runAt: new Date(0), payload: { secret: "must-not-leak" } } }); jobIds.push(job.id);
  const claims = await Promise.all(Array.from({ length: 6 }, () => claimJob(db, new Date(), job.id, "LABEL_GENERATE", "phase21-worker")));
  const owned = claims.filter(Boolean); assert.equal(owned.length, 1); assert.equal(owned[0]?.workerId, "phase21-worker");
  const attempts = await db.billingJobAttempt.findMany({ where: { jobId: job.id } }); assert.equal(attempts.length, 1);
  await db.billingJob.update({ where: { id: job.id }, data: { leaseUntil: new Date(0) } });
  const recovered = await claimJob(db, new Date(), job.id, "LABEL_GENERATE", "phase21-recovery"); assert.ok(recovered); assert.equal(recovered?.attempts, 2);
  assert.equal(await finishJob(db, owned[0]!, undefined, async () => { assert.fail("stale worker executed"); }), false);
  assert.equal(await finishJob(db, recovered!, undefined, async () => undefined), true);
  assert.equal((await db.billingJob.findUniqueOrThrow({ where: { id: job.id } })).state, "DONE");
  assert.equal((await db.billingJobAttempt.count({ where: { jobId: job.id } })), 2);

  const malformed = await db.billingJob.create({ data: { kind: "LABEL_GENERATE", subjectId: randomUUID(),
    dedupeKey: `phase21-malformed:${stamp}`, runAt: new Date(0), payloadVersion: 2, payload: "not-an-object" } });
  jobIds.push(malformed.id);
  const malformedClaim = await claimJob(db, new Date(), malformed.id, "LABEL_GENERATE", "phase21-worker");
  assert.ok(malformedClaim);
  assert.throws(() => validateJobPayload(malformedClaim!), /not supported/);
  const malformedCode = await failJob(db, malformedClaim!, new ApiError(422, "JOB_PAYLOAD_UNSUPPORTED", "invalid"));
  assert.equal(malformedCode, "JOB_PAYLOAD_UNSUPPORTED");
  const malformedAfter = await db.billingJob.findUniqueOrThrow({ where: { id: malformed.id } });
  assert.equal(malformedAfter.state, "DEAD");
  assert.equal(malformedAfter.lastFailureClass, "VALIDATION");

  const ambiguous = await db.billingJob.create({ data: { kind: "COURIER_OPERATION", subjectId: randomUUID(), dedupeKey: `phase21-ambiguous:${stamp}`, runAt: new Date(0) } }); jobIds.push(ambiguous.id);
  const ambiguousClaim = await claimJob(db, new Date(), ambiguous.id, "COURIER_OPERATION", "phase21-worker"); assert.ok(ambiguousClaim);
  const failureCode = await failJob(db, ambiguousClaim!, new Error("COURIER_TIMEOUT"));
  const failed = await db.billingJob.findUniqueOrThrow({ where: { id: ambiguous.id } }); assert.equal(failureCode, "JOB_EXECUTION_FAILED"); assert.equal(failed.state, "DEAD"); assert.equal(failed.lastFailureClass, "AMBIGUOUS");
  assert.deepEqual(classifyJobFailure(new Error("timeout"), "COURIER_OPERATION"), { code: "JOB_EXECUTION_FAILED", class: "AMBIGUOUS", retryable: false });

  const dead = await db.billingJob.create({ data: { kind: "LABEL_GENERATE", subjectId: randomUUID(), dedupeKey: `phase21-dead:${stamp}`, state: "DEAD", runAt: new Date(0), lastError: "LABEL_JOB_ERROR" } }); jobIds.push(dead.id);
  const supportResponse = await supportBrowser.mutate(`/platform/operations/jobs/${dead.id}/retry`); assert.equal(supportResponse.status, 403);
  const detail = await payload(await superBrowser.call(`/platform/operations/jobs/${dead.id}`)); assert.equal(JSON.stringify(detail).includes("must-not-leak"), false);
  const retryResponse = await superBrowser.mutate(`/platform/operations/jobs/${dead.id}/retry`); assert.equal(retryResponse.status, 202);
  const requeued = await db.billingJob.findUniqueOrThrow({ where: { id: dead.id } }); assert.equal(requeued.state, "QUEUED");
  assert.ok(await db.platformAuditEvent.count({ where: { actorId: superAdmin.id, action: "JOB_MANUAL_RETRY" } }));
  assert.equal((await superBrowser.mutate(`/platform/operations/jobs/${ambiguous.id}/retry`)).status, 409);
  const summary = await payload(await superBrowser.call("/platform/operations/summary")); assert.ok(summary?.data);
  assert.equal((await supportBrowser.call("/platform/operations/schedules")).status, 200);
});
