import { Prisma, type BillingJob, type PrismaClient } from "../../generated/prisma/client.js";
import type { CourierEnvironment } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { finishJob, maxJobAttempts } from "../billing/jobs.js";
import { type CourierRuntime, unlock, verifyCapability } from "../shipments/credentials.js";
import { TrackingFault, type TrackingFaultCode } from "../shipments/providers.js";
import { courierCall } from "../shipments/telemetry.js";
import { missing } from "../tenancy/permissions.js";
import { lockTenant, tenantPaidAccess } from "../tenancy/scope.js";
import { ensureSync, prepareEvents, reconcile, storedBatch, terminal, trackBinding } from "./events.js";

export const trackingJobKinds = ["TRACKING_POLL", "TRACKING_WEBHOOK"] as const;
export const pollInterval = 30 * 60_000;
export const staleAfter = 4 * pollInterval;
const cooldown = 60_000;
const terminalStates = ["DELIVERED", "RTO_DELIVERED"] as const;
export const pollKey = (shipmentId: string) => `tracking-poll:${shipmentId}`;
export const retryableTrackingError = (code: string | null) => code !== null && ["RATE_LIMITED", "TRANSIENT", "INVALID_RESPONSE"].includes(code);

export const shipmentTracking = {
  id: true, tenantId: true, providerId: true, environment: true, state: true, awb: true, providerRef: true, bookedAt: true, cancelledAt: true,
  provider: { select: { code: true, name: true, enabled: true, capabilities: { where: { kind: { in: ["TRACKING", "WEBHOOKS"] } } } } },
  operations: { where: { kind: "BOOKING", state: "CONFIRMED" },
    select: { credential: { include: { assignment: { select: { active: true } } } } }, orderBy: { createdAt: "asc" }, take: 1 },
  tenant: { select: { status: true, courierAssignments: { select: { providerId: true, active: true } } } }, tracking: true,
} satisfies Prisma.ShipmentSelect;
export type TrackableShipment = Prisma.ShipmentGetPayload<{ select: typeof shipmentTracking }>;

export function trackingAvailability(runtime: CourierRuntime, row: TrackableShipment) {
  const trackingAdapter = verifyCapability(runtime, row.provider.code, row.provider.capabilities, "TRACKING");
  const polling = !!trackingAdapter;
  const webhooks = !!verifyCapability(runtime, row.provider.code, row.provider.capabilities, "WEBHOOKS");
  if (row.state !== "BOOKED") return { reason: "UNAVAILABLE" as const, polling: false, webhooks: false };
  if (!polling && !webhooks) return { reason: "UNVERIFIED" as const, polling: false, webhooks: false };
  const credential = row.operations[0]?.credential;
  const platformCredential = trackingAdapter?.credentialScope === "PLATFORM";
  const hasRuntimeCredential = platformCredential ? !!runtime.platformSecrets?.get(row.provider.code) : !!runtime.vault;
  const assigned = row.tenant.courierAssignments.some((assignment) => assignment.providerId === row.providerId && assignment.active);
  if (!row.provider.enabled || row.state !== "BOOKED" || row.tenant.status !== "ACTIVE" || row.environment !== runtime.environment ||
    !assigned || !hasRuntimeCredential || (!platformCredential && (!credential?.activeSlot || !credential.assignment.active || credential.environment !== runtime.environment))) {
    return { reason: "UNAVAILABLE" as const, polling: false, webhooks: false };
  }
  return { reason: null, polling, webhooks };
}

export const findShipment = (tx: Prisma.TransactionClient, shipmentId: string, tenantId?: string) =>
  tx.shipment.findFirst({ where: { id: shipmentId, tenantId }, select: shipmentTracking });

export async function authorizeTracking(tx: Prisma.TransactionClient, runtime: CourierRuntime, row: TrackableShipment, source: "POLL" | "WEBHOOK") {
  const availability = trackingAvailability(runtime, row);
  const credential = row.operations[0]?.credential;
  const adapter = runtime.registry.get(row.provider.code, runtime.environment);
  if (!adapter || !(source === "POLL" ? availability.polling : availability.webhooks) || !await tenantPaidAccess(tx, row.tenantId)) return null;
  if (adapter.credentialScope === "PLATFORM") {
    const secrets = runtime.platformSecrets?.get(row.provider.code);
    return secrets ? { adapter, credential: null, secrets } : null;
  }
  if (!credential) return null;
  return { adapter, credential, secrets: undefined };
}

export async function queuePoll(tx: Prisma.TransactionClient, runtime: CourierRuntime, shipmentId: string, tenantId: string, manual: boolean) {
  const row = await findShipment(tx, shipmentId, tenantId);
  if (!row) throw missing();
  if (terminal(row.tracking?.status) || !await authorizeTracking(tx, runtime, row, "POLL")) {
    if (manual) throw new ApiError(422, "TRACKING_UNAVAILABLE", "Tracking refresh is unavailable for this shipment.");
    return false;
  }
  const now = new Date();
  const sync = await ensureSync(tx, trackBinding(row));
  const remaining = sync.lastManualAt ? sync.lastManualAt.valueOf() + cooldown - now.valueOf() : 0;
  if (manual && remaining > 0) throw new ApiError(429, "TRACKING_REFRESH_LIMIT", "Wait before requesting another refresh.",
    { retryAfter: Math.ceil(remaining / 1000) });
  const dedupeKey = pollKey(row.id);
  const job = await tx.billingJob.upsert({ where: { dedupeKey }, create: { dedupeKey, kind: "TRACKING_POLL", subjectId: row.id, runAt: now }, update: {} });
  if (manual && job.state === "QUEUED" && job.lastError && job.runAt > now) {
    throw new ApiError(429, "TRACKING_REFRESH_LIMIT", "The courier is scheduled for another attempt.",
      { retryAfter: Math.ceil((job.runAt.valueOf() - now.valueOf()) / 1000) });
  }
  if (!sync.pollActivatedAt) {
    await tx.trackingSync.update({ where: { shipmentId: row.id }, data: { pollActivatedAt: now } });
  }
  if ((manual || job.state === "DONE") && job.state !== "RUNNING") {
    const { count } = await tx.billingJob.updateMany({ where: { id: job.id, state: { in: ["DONE", "DEAD", "QUEUED"] } },
      data: { state: "QUEUED", runAt: now, ...((job.state !== "QUEUED") && { attempts: 0, lastError: null }) } });
    if (count) await tx.trackingSync.update({ where: { shipmentId: row.id }, data: { state: "PENDING" } });
  }
  if (manual) {
    await tx.trackingSync.update({ where: { shipmentId: row.id }, data: { lastManualAt: now } });
  }
  return true;
}

export async function discoverTracking(db: PrismaClient, runtime: CourierRuntime, deadline = Infinity) {
  const codes = runtime.registry.trackingCodes(runtime.environment);
  if (!codes.length) return 0;
  const now = new Date();
  const rows = await db.shipment.findMany({ where: {
    state: "BOOKED", environment: runtime.environment,
    OR: [{ tracking: null }, { tracking: { pollActivatedAt: null, status: { notIn: [...terminalStates] } } }],
    tenant: { status: "ACTIVE", OR: [{ subscription: null }, { subscription: { hold: null, OR: [
      { currentCheckoutId: null }, { cancelledAt: null, periodEnd: { gt: now } },
      { cancelledAt: null, periodEnd: { lte: now }, cancelAtEnd: false, graceUntil: { gt: now } },
    ] } }] },
    provider: { code: { in: codes }, enabled: true, capabilities: { some: { kind: "TRACKING", enabled: true,
      reference: { not: "" }, verifiedAt: { lte: now } } } },
    operations: { some: { kind: "BOOKING", state: "CONFIRMED" } },
  }, select: { id: true, tenantId: true }, orderBy: [{ bookedAt: "asc" }, { id: "asc" }], take: 20 });
  let count = 0;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    if (await db.$transaction(async (tx) => {
      await lockTenant(tx, row.tenantId);
      return queuePoll(tx, runtime, row.id, row.tenantId, false);
    }, { isolationLevel: "ReadCommitted" })) count++;
  }
  return count;
}

export async function recordInvalidWebhook(db: PrismaClient, providerId: string, environment: CourierEnvironment) {
  await db.$executeRaw`INSERT INTO tracking_provider_meters (provider_id, environment, invalid_webhooks)
    VALUES (${providerId}, ${environment}, 1) ON DUPLICATE KEY UPDATE
    invalid_webhooks = LEAST(invalid_webhooks + 1, 2147483647)`;
}

export async function reservePoll(db: PrismaClient, providerId: string, environment: CourierEnvironment, limit: number, now: Date) {
  const minute = BigInt(Math.floor(now.valueOf() / 60_000));
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO tracking_provider_meters (provider_id, environment, window_minute)
      VALUES (${providerId}, ${environment}, ${minute}) ON DUPLICATE KEY UPDATE provider_id = provider_id`;
    const where = { providerId_environment: { providerId, environment } };
    const row = await tx.trackingProviderMeter.findUniqueOrThrow({ where });
    if (row.windowMinute > minute || (row.windowMinute === minute && row.polls >= limit)) return false;
    await tx.trackingProviderMeter.update({ where, data: { windowMinute: minute, polls: row.windowMinute === minute ? row.polls + 1 : 1 } });
    return true;
  }, { isolationLevel: "ReadCommitted" });
}

const faultCodes = new Set(["AUTHENTICATION", "CONFIGURATION", "RATE_LIMITED", "TRANSIENT", "PERMANENT", "INVALID_RESPONSE"]);
function failure(error: unknown): TrackingFaultCode {
  if (error instanceof TrackingFault && faultCodes.has(error.code)) return error.code;
  if (error instanceof ApiError && error.code === "COURIER_CREDENTIAL_UNAVAILABLE") return "CONFIGURATION";
  return "TRANSIENT";
}

function failureResult(job: BillingJob, code: TrackingFaultCode, error: unknown) {
  const hint = error instanceof TrackingFault ? error.retryAfterSeconds : undefined;
  const delay = Math.max(30_000 * 2 ** Math.min(job.attempts - 1, 7), hint && Number.isFinite(hint) ? hint * 1000 : 0);
  return { code, dead: job.attempts >= maxJobAttempts || !retryableTrackingError(code),
    retryAt: new Date(Date.now() + Math.min(delay, 3_600_000)) };
}

export async function runTrackingJob(db: PrismaClient, runtime: CourierRuntime, job: BillingJob) {
  const { claimToken, leaseUntil } = job;
  if (!claimToken || !leaseUntil || leaseUntil <= new Date()) return { ok: true as const };
  const source = job.kind === "TRACKING_WEBHOOK" ? "WEBHOOK" : "POLL";
  const delivery = source === "WEBHOOK" ? await db.trackingDelivery.findUnique({ where: { id: job.subjectId } }) : null;
  const row = (source === "POLL" || delivery) ? await findShipment(db, delivery?.shipmentId ?? job.subjectId, delivery?.tenantId) : null;
  if (!row?.tracking || delivery?.processedAt) {
    await finishJob(db, job, undefined, async () => {});
    return { ok: true as const };
  }
  const binding = trackBinding(row);
  let events: ReturnType<typeof prepareEvents> = [];
  let error: unknown;
  let code: TrackingFaultCode | "INELIGIBLE" | "COMPLETED" | undefined;
  try {
    const access = await authorizeTracking(db, runtime, row, source);
    if (source === "POLL" && terminal(row.tracking.status)) code = "COMPLETED";
    else if (!access || (delivery && (!access.credential || access.credential.id !== delivery.credentialId))) code = "INELIGIBLE";
    else if (source === "WEBHOOK") {
      const parsed = storedBatch.safeParse(delivery?.payload);
      if (!parsed.success) throw new TrackingFault("PERMANENT");
      events = parsed.data;
    } else {
      const { adapter, credential } = access;
      const secrets = access.secrets ?? (credential ? unlock(runtime, adapter, credential) : undefined);
      if (!secrets) throw new TrackingFault("CONFIGURATION");
      const quota = adapter.trackingPollsPerMinute;
      const limit = quota && Number.isInteger(quota) ? Math.max(1, Math.min(60, quota)) : 5;
      const activeLease = await db.billingJob.findFirst({ where: { id: job.id, state: "RUNNING", claimToken,
        leaseUntil: { gt: new Date(Date.now() + runtime.timeoutMs) } }, select: { id: true } });
      if (!activeLease) return { ok: true as const };
      if (!await reservePoll(db, row.providerId, row.environment, limit, new Date())) throw new TrackingFault("RATE_LIMITED", 60);
      events = await courierCall(runtime, adapter, "TRACKING", job.id, async (signal) => {
        const data = await adapter.tracking!({ awb: row.awb, providerRef: row.providerRef }, {
          secrets, signal, environment: row.environment, requestId: job.id, reference: row.providerRef, providerCode: row.provider.code,
        });
        try { return prepareEvents(data, adapter, secrets); } catch { throw new TrackingFault("INVALID_RESPONSE"); }
      });
    }
  } catch (caught) {
    error = caught;
    code = failure(caught);
  }
  const finish = await finishJob(db, job, row.tenantId, async (tx) => {
    const current = await findShipment(tx, row.id, row.tenantId);
    if (!current) return;
    const access = await authorizeTracking(tx, runtime, current, source);
    if (!access || (access.credential && access.credential.id !== row.operations[0]?.credential.id)) code = "INELIGIBLE";
    else if (source === "POLL" && terminal(current.tracking?.status)) code = "COMPLETED";
    const result = !code ? await reconcile(tx, binding, source, events) : null;
    const outcome = code ?? "SUCCESS";
    await tx.trackingAttempt.create({ data: { ...binding, id: claimToken, source, jobId: job.id, outcome, newEvents: result?.count ?? 0 } });
    await tx.trackingSync.update({ where: { shipmentId: row.id }, data: {
      lastAttemptAt: new Date(),
      ...(source === "POLL" && code === "INELIGIBLE" && { pollActivatedAt: null }),
      ...(result ? { status: result.status, statusAt: result.statusAt, state: "SUCCESS", lastError: null, lastSuccessAt: new Date(), newEvents: result.count }
        : code === "COMPLETED" ? {} : { state: code === "INELIGIBLE" ? "UNAVAILABLE" : "FAILED", lastError: outcome }),
    } });
    if (delivery) await tx.trackingDelivery.update({ where: { id: delivery.id }, data: {
      processedAt: new Date(), outcome, payload: Prisma.DbNull,
    } });
    if (code && code !== "COMPLETED" && code !== "INELIGIBLE") return failureResult(job, code, error);
    if (source === "POLL" && result && !terminal(result.status)) return new Date(Date.now() + pollInterval);
  });
  return finish && code && code !== "COMPLETED" && code !== "INELIGIBLE" ? { ok: false as const, code } : { ok: true as const };
}
