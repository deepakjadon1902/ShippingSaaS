import { z } from "zod";
import { sessionMutation } from "./auth-api";
import { api } from "./browser-api";

export const operationKinds = z.enum(["CHECKOUT", "WEBHOOK", "LIFECYCLE", "ORDER_IMPORT", "COURIER_OPERATION", "COURIER_QUOTE", "COURIER_HEALTH",
  "TRACKING_POLL", "TRACKING_WEBHOOK", "LABEL_GENERATE", "FINANCIAL_RECONCILIATION", "FINANCIAL_IMPORT", "FINANCIAL_STALE",
  "NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE", "TRACKING_SWEEP"]);
export const operationStates = z.enum(["QUEUED", "CLAIMED", "RUNNING", "RETRY_WAIT", "FAILED", "DONE", "DEAD", "DEAD_LETTER", "CANCELLED"]);
const job = z.object({ id: z.uuid(), kind: operationKinds, subjectId: z.uuid(), state: operationStates, queue: z.enum(["GENERAL", "TRACKING"]),
  correlationId: z.uuid(), scheduleId: z.uuid().nullable(), runAt: z.string(), leaseUntil: z.string().nullable(), workerId: z.string().nullable(),
  claimedAt: z.string().nullable(), startedAt: z.string().nullable(), completedAt: z.string().nullable(), failedAt: z.string().nullable(),
  attempts: z.number(), maxAttempts: z.number(), lastError: z.string().nullable(), lastFailureClass: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() });
const attempt = z.object({ id: z.uuid(), attempt: z.number(), workerId: z.string(), correlationId: z.uuid(), startedAt: z.string(), finishedAt: z.string().nullable(),
  durationMs: z.number().nullable(), outcome: z.string().nullable(), retryable: z.boolean(), errorCode: z.string().nullable(), errorMessage: z.string().nullable() });
const schedule = z.object({ id: z.uuid(), key: z.string(), kind: operationKinds, timezone: z.string(), cron: z.string(), enabled: z.boolean(),
  nextRunAt: z.string(), lastRunAt: z.string().nullable(), lastOutcome: z.string().nullable(), lastError: z.string().nullable(), catchUpLimit: z.number().optional() });
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });
const summary = z.object({ counts: z.record(z.string(), z.number()), stalled: z.number(), schedules: z.array(schedule.omit({ catchUpLimit: true })) });
const detail = job.extend({ attemptHistory: z.array(attempt), schedule: schedule.omit({ catchUpLimit: true }).nullable() });

export type OperationJob = z.infer<typeof job>;
export type OperationSchedule = z.infer<typeof schedule>;
export type OperationFilters = { state?: string; kind?: string; queue?: string; q?: string };

function paged(path: string, signal: AbortSignal, cursor?: string, filters?: OperationFilters) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries({ cursor, ...filters })) if (value) values.set(key, value);
  return api.request(`${path}?${values}`, page(job), { signal });
}

const base = "/platform/operations";
export const operationsApi = {
  summary: (signal: AbortSignal) => api.request(`${base}/summary`, summary, { signal }),
  jobs: (signal: AbortSignal, cursor?: string, filters?: OperationFilters) => paged(`${base}/jobs`, signal, cursor, filters),
  detail: (id: string, signal: AbortSignal) => api.request(`${base}/jobs/${encodeURIComponent(id)}`, detail, { signal }),
  schedules: (signal: AbortSignal, cursor?: string) => api.request(`${base}/schedules?${new URLSearchParams(cursor ? { cursor } : {})}`, page(schedule), { signal }),
  retry: (id: string) => sessionMutation(`${base}/jobs/${encodeURIComponent(id)}/retry`, z.null(), "POST", {}),
  requeue: (id: string) => sessionMutation(`${base}/jobs/${encodeURIComponent(id)}/requeue`, z.null(), "POST", {}),
  cancel: (id: string) => sessionMutation(`${base}/jobs/${encodeURIComponent(id)}/cancel`, z.void(), "POST", {}),
  setSchedule: (id: string, enabled: boolean) => sessionMutation(`${base}/schedules/${encodeURIComponent(id)}`, schedule, "PATCH", { enabled }),
};
