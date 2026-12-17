import type { PrismaClient } from "../generated/prisma/client.js";
import type { WorkerQueue } from "../generated/prisma/enums.js";

const grace = { GENERAL: 15 * 60_000, TRACKING: 16 * 60 * 60_000 };

export async function recordWorkerCompletion(db: PrismaClient, queue: WorkerQueue, now = new Date()) {
  await db.$executeRaw`INSERT INTO worker_heartbeats (queue, completed_at) VALUES (${queue}, ${now})
    ON DUPLICATE KEY UPDATE completed_at = GREATEST(completed_at, VALUES(completed_at))`;
}

export async function isWorkerAvailable(db: PrismaClient | undefined, queue: WorkerQueue, now = new Date()) {
  const entry = await db?.workerHeartbeat.findUnique({ where: { queue } });
  if (!entry) return false;
  const age = now.valueOf() - entry.completedAt.valueOf();
  return age >= -120_000 && age <= grace[queue];
}
