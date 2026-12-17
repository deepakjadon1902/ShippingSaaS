import { randomUUID } from "node:crypto";
import type { BillingJob, Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { finishJob, failJob } from "../billing/jobs.js";
import { discoverTracking } from "../tracking/sync.js";
import type { CourierRuntime } from "../shipments/credentials.js";

type ScheduleDefinition = { key: string; kind: "TRACKING_SWEEP"; timezone: string; cron: string; hour: number; minute: number };

export const trackingSchedules: readonly ScheduleDefinition[] = [
  { key: "tracking-poll-asia-kolkata-0900", kind: "TRACKING_SWEEP", timezone: "Asia/Kolkata", cron: "0 9 * * *", hour: 9, minute: 0 },
  { key: "tracking-poll-asia-kolkata-1800", kind: "TRACKING_SWEEP", timezone: "Asia/Kolkata", cron: "0 18 * * *", hour: 18, minute: 0 },
];

function localParts(date: Date, timezone: string) {
  const values = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const map = Object.fromEntries(values.map(({ type, value }) => [type, value]));
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day), hour: Number(map.hour), minute: Number(map.minute) };
}

function wallTimeUtc(year: number, month: number, day: number, hour: number, minute: number, timezone: string) {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 4; i++) {
    const actual = localParts(new Date(guess), timezone);
    const actualWall = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute);
    const wantedWall = Date.UTC(year, month - 1, day, hour, minute);
    guess += wantedWall - actualWall;
  }
  return new Date(guess);
}

export function nextDailyOccurrence(now: Date, timezone: string, hour: number, minute: number) {
  const current = localParts(now, timezone);
  let result = wallTimeUtc(current.year, current.month, current.day, hour, minute, timezone);
  if (result <= now) result = wallTimeUtc(current.year, current.month, current.day + 1, hour, minute, timezone);
  return result;
}

export async function ensureTrackingSchedules(db: PrismaClient | Prisma.TransactionClient, now = new Date()) {
  for (const definition of trackingSchedules) {
    await db.automationSchedule.upsert({ where: { key: definition.key }, create: {
      key: definition.key, kind: definition.kind, timezone: definition.timezone, cron: definition.cron,
      nextRunAt: nextDailyOccurrence(now, definition.timezone, definition.hour, definition.minute), catchUpLimit: 1,
    }, update: {} });
  }
}

function nextForSchedule(row: { timezone: string; cron: string }, after: Date) {
  const match = /^0\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(row.cron);
  if (!match) throw new Error("Unsupported schedule expression");
  return nextDailyOccurrence(after, row.timezone, Number(match[1]), 0);
}

export async function enqueueDueSchedules(db: PrismaClient, now = new Date(), limit = 20) {
  await ensureTrackingSchedules(db, now);
  const due = await db.automationSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, orderBy: [{ nextRunAt: "asc" }, { id: "asc" }], take: limit });
  let queued = 0;
  for (const row of due) {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM automation_schedules WHERE id = ${row.id} FOR UPDATE`;
      const current = await tx.automationSchedule.findUniqueOrThrow({ where: { id: row.id } });
      if (!current.enabled || current.nextRunAt > now) return;
      const runAt = current.nextRunAt;
      const dedupeKey = `schedule:${current.key}:${runAt.valueOf()}`;
      await tx.billingJob.upsert({ where: { dedupeKey }, create: {
        kind: current.kind, subjectId: current.id, scheduleId: current.id, dedupeKey,
        queue: "TRACKING", correlationId: randomUUID(), runAt, payloadVersion: 1,
      }, update: {} });
      let next = nextForSchedule(current, runAt);
      let caughtUp = 0;
      while (next <= now && caughtUp < current.catchUpLimit) {
        next = nextForSchedule(current, next);
        caughtUp++;
      }
      await tx.automationSchedule.update({ where: { id: current.id }, data: { nextRunAt: next, lastRunAt: runAt, lastOutcome: "QUEUED", lastError: null } });
      queued++;
    }, { isolationLevel: "ReadCommitted" });
  }
  return queued;
}

export async function markScheduleResult(db: Prisma.TransactionClient, job: BillingJob, outcome: "SUCCEEDED" | "FAILED", error?: string) {
  if (!job.scheduleId) return;
  await db.automationSchedule.update({ where: { id: job.scheduleId }, data: { lastOutcome: outcome, lastError: error?.slice(0, 160) ?? null } });
}

export async function runTrackingSweep(db: PrismaClient, runtime: CourierRuntime, job: BillingJob, deadline = Date.now() + 45_000) {
  try {
    const discovered = await discoverTracking(db, runtime, deadline);
    const completed = await finishJob(db, job, undefined, async (tx) => {
      await markScheduleResult(tx, job, "SUCCEEDED");
      return undefined;
    });
    return completed === false ? { ok: false as const, code: "SCHEDULE_LEASE_LOST" } : { ok: true as const, discovered };
  } catch (error) {
    const code = await failJob(db, job, error);
    await db.automationSchedule.updateMany({ where: { id: job.scheduleId ?? "" }, data: { lastOutcome: "FAILED", lastError: code } });
    return { ok: false as const, code };
  }
}
