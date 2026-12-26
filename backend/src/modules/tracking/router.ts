import type { Request, RequestHandler, Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { auditPlatform } from "../onboarding/history.js";
import { type CourierRuntime, verifyCapability } from "../shipments/credentials.js";
import { pickupOperations, shipmentStage } from "../shipments/lifecycle.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing, type PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { auditTenant, lockTenant, pageOf, tenantPaidAccess, type TenantScope } from "../tenancy/scope.js";
import { reconcile, terminal, trackBinding } from "./events.js";
import { findShipment, queuePoll, retryableTrackingError, shipmentTracking, staleAfter, trackingAvailability, trackingJobKinds,
  type TrackableShipment } from "./sync.js";

const tenant = (req: Request) => validate(id, req.params.tenantId);
const shipment = (req: Request) => validate(id, req.params.shipmentId);
const manage = "platform.couriers.manage";
const day = 24 * 60 * 60_000;
const jobPage = pagination.extend({ filter: z.enum(["pending", "failed", "dead"]).default("pending") });
const eventSelect = { id: true, status: true, code: true, description: true, location: true,
  occurredAt: true, providerDate: true, ingestedAt: true } satisfies Prisma.TrackingEventSelect;

async function scheduledPickups(tx: Prisma.TransactionClient, tenantId: string, rows: TrackableShipment[]) {
  const ids = rows.filter((row) => shipmentStage(row.state, row.tracking?.status) === "BOOKED").map((row) => row.id);
  if (!ids.length) return new Set<string | null>();
  const pickups = await tx.courierOperation.groupBy({ by: ["shipmentId"], where: { tenantId, shipmentId: { in: ids }, ...pickupOperations } });
  return new Set(pickups.map((pickup) => pickup.shipmentId));
}

function trackingView(row: TrackableShipment, runtime: CourierRuntime, paidAccess: boolean, pickupScheduled: boolean) {
  const sync = row.tracking;
  const availability = trackingAvailability(runtime, row);
  const status = shipmentStage(row.state, sync?.status, pickupScheduled);
  const stopped = terminal(sync?.status) && sync?.lastSuccessAt;
  const state = row.state === "CANCELLED" || !paidAccess ? "UNAVAILABLE" : stopped ? sync.state : availability.reason ?? sync?.state ?? "PENDING";
  return {
    id: row.id, awb: row.awb, providerRef: row.providerRef, provider: row.provider.name, bookingState: row.state, status,
    statusAt: row.state === "CANCELLED" ? row.cancelledAt : status === sync?.status ? sync.statusAt : null,
    lastSuccessAt: sync?.lastSuccessAt ?? null, lastAttemptAt: sync?.lastAttemptAt ?? null,
    newEvents: sync?.newEvents ?? 0, state, temporaryFailure: retryableTrackingError(sync?.lastError ?? null),
    stale: !stopped && !availability.reason && paidAccess && Date.now() - (sync?.lastSuccessAt ?? row.bookedAt).valueOf() >= staleAfter,
    canRefresh: paidAccess && availability.polling && !terminal(sync?.status),
  };
}

export function mountTracking(router: Router, scope: TenantScope, runtime: CourierRuntime) {
  router.get("/tracking", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit } = validate(pagination, req.query);
    const data = await scope.read(actor(res), tenantId, "tracking.read", async (tx) => {
      const rows = await tx.shipment.findMany({ where: { tenantId, ...(cursor && { id: { lt: cursor } }) },
        select: shipmentTracking, orderBy: { id: "desc" }, take: limit + 1 });
      const access = await tenantPaidAccess(tx, tenantId);
      const pickups = await scheduledPickups(tx, tenantId, rows);
      return pageOf(rows.map((row) => trackingView(row, runtime, access, pickups.has(row.id))), limit, (row) => row.id);
    });
    res.json({ data });
  });
  router.get("/tracking/:shipmentId", async (req, res) => {
    const tenantId = tenant(req);
    const shipmentId = shipment(req);
    validate(empty, req.query);
    const data = await scope.read(actor(res), tenantId, "tracking.read", async (tx) => {
      const row = await findShipment(tx, shipmentId, tenantId);
      if (!row) throw missing();
      const pickups = await scheduledPickups(tx, tenantId, [row]);
      return trackingView(row, runtime, await tenantPaidAccess(tx, tenantId), pickups.has(row.id));
    });
    res.json({ data });
  });
  router.get("/tracking/:shipmentId/events", async (req, res) => {
    const tenantId = tenant(req);
    const shipmentId = shipment(req);
    const { cursor, limit } = validate(pagination, req.query);
    const data = await scope.read(actor(res), tenantId, "tracking.read", async (tx) => {
      const binding = { tenantId, shipmentId };
      if (!await tx.shipment.findUnique({ where: { tenantId_id: { tenantId, id: shipmentId } }, select: { id: true } })) throw missing();
      const boundary = cursor && await tx.trackingEvent.findFirst({ where: { ...binding, id: cursor }, select: eventSelect });
      if (cursor && !boundary) throw missing();
      const rows = await tx.trackingEvent.findMany({ where: { ...binding,
        ...(boundary && { OR: [{ occurredAt: boundary.occurredAt, id: { lt: boundary.id } },
          ...(boundary.occurredAt ? [{ occurredAt: { lt: boundary.occurredAt } }, { occurredAt: null }] : [])] }),
      }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: limit + 1, select: eventSelect });
      const now = Date.now();
      return pageOf(rows.map((row) => ({ ...row, futureDated: row.occurredAt !== null && row.occurredAt.valueOf() > now })),
        limit, (row) => row.id);
    });
    res.json({ data });
  });
  router.post("/tracking/:shipmentId/refresh", async (req, res) => {
    const tenantId = tenant(req);
    const shipmentId = shipment(req);
    validate(empty, req.body ?? {});
    validate(empty, req.query);
    const user = actor(res);
    await scope.write(user, tenantId, "shipments.update", async (tx) => {
      await queuePoll(tx, runtime, shipmentId, tenantId, true);
      await auditTenant(tx, user, tenantId, "TRACKING_REFRESH_QUEUED", { shipmentId });
    });
    res.status(202).json({ data: { accepted: true } });
  });
}

function staleCriteria(): Prisma.TrackingSyncWhereInput {
  const cutoff = new Date(Date.now() - staleAfter);
  return { status: { notIn: ["DELIVERED", "RTO_DELIVERED"] }, shipment: { state: "BOOKED", bookedAt: { lte: cutoff } },
    OR: [{ lastSuccessAt: null }, { lastSuccessAt: { lte: cutoff } }] };
}

export function mountTrackingAdmin(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler,
  runtime: CourierRuntime) {
  const allowed = requirePermission(manage);
  const db = scope.db;
  router.get("/tracking", allowed, async (req, res) => {
    validate(empty, req.query);
    const [providers, attempts, meters, jobs, stale] = await Promise.all([
      db.courierProvider.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, code: true, enabled: true,
        capabilities: { where: { kind: { in: ["TRACKING", "WEBHOOKS"] } } } } }),
      db.trackingAttempt.groupBy({ by: ["providerId", "outcome"], where: { createdAt: { gte: new Date(Date.now() - day) },
        tracking: { shipment: { environment: runtime.environment } } }, _count: true }),
      db.trackingProviderMeter.findMany({ where: { environment: runtime.environment } }),
      db.billingJob.groupBy({ by: ["state", "lastError"], where: { kind: { in: [...trackingJobKinds] } }, _count: true }),
      db.trackingSync.count({ where: { AND: [staleCriteria(), { shipment: { environment: runtime.environment } }] } }),
    ]);
    res.json({ data: {
      environment: runtime.environment, stale,
      pending: jobs.filter((job) => job.state === "QUEUED" || job.state === "RUNNING").reduce((sum, job) => sum + job._count, 0),
      failed: jobs.filter((job) => job.state !== "DEAD" && job.lastError).reduce((sum, job) => sum + job._count, 0),
      dead: jobs.filter((job) => job.state === "DEAD").reduce((sum, job) => sum + job._count, 0),
      providers: providers.map((provider) => {
        const polling = !!verifyCapability(runtime, provider.code, provider.capabilities, "TRACKING");
        const webhooks = !!verifyCapability(runtime, provider.code, provider.capabilities, "WEBHOOKS");
        const adapter = runtime.registry.get(provider.code, runtime.environment);
        const runtimeCredential = adapter?.credentialScope === "PLATFORM"
          ? !!runtime.platformSecrets?.get(provider.code) : !!runtime.vault;
        const outcomes = attempts.filter((attempt) => attempt.providerId === provider.id);
        return { id: provider.id, name: provider.name, code: provider.code, polling, webhooks,
          state: polling || webhooks ? provider.enabled && runtimeCredential ? "VERIFIED" : "UNAVAILABLE" : "UNVERIFIED",
          successful: outcomes.find((attempt) => attempt.outcome === "SUCCESS")?._count ?? 0,
          failed: outcomes.filter((attempt) => !["SUCCESS", "COMPLETED", "INELIGIBLE"].includes(attempt.outcome))
            .reduce((sum, attempt) => sum + attempt._count, 0),
          rateLimited: outcomes.find((attempt) => attempt.outcome === "RATE_LIMITED")?._count ?? 0,
          invalidWebhooks: meters.find((meter) => meter.providerId === provider.id)?.invalidWebhooks ?? 0,
        };
      }),
    } });
  });
  router.get("/tracking/jobs", allowed, async (req, res) => {
    const { cursor, limit, filter } = validate(jobPage, req.query);
    const rows = await db.billingJob.findMany({ where: { kind: { in: [...trackingJobKinds] }, ...(cursor && { id: { lt: cursor } }),
      ...(filter === "dead" ? { state: "DEAD" } : { state: { in: ["QUEUED", "RUNNING"] }, ...(filter === "failed" && { lastError: { not: null } }) }),
    }, orderBy: { id: "desc" }, take: limit + 1, select: { id: true, kind: true, subjectId: true, state: true, attempts: true, lastError: true, runAt: true } });
    res.json({ data: pageOf(rows, limit, (row) => row.id) });
  });
  router.get("/tracking/stale", allowed, async (req, res) => {
    const { cursor, limit } = validate(pagination, req.query);
    const rows = await db.trackingSync.findMany({ where: { AND: [staleCriteria(), { shipment: { environment: runtime.environment } }],
      ...(cursor && { shipmentId: { lt: cursor } }) }, orderBy: { shipmentId: "desc" }, take: limit + 1,
      select: { shipmentId: true, status: true, lastSuccessAt: true, shipment: { select: { awb: true,
        provider: { select: { name: true } }, tenant: { select: { name: true } } } } } });
    res.json({ data: pageOf(rows.map(({ shipmentId, ...row }) => ({ id: shipmentId, ...row })), limit, (row) => row.id) });
  });
  router.post("/tracking/jobs/:jobId/retry", allowed, async (req, res) => {
    const jobId = validate(id, req.params.jobId);
    validate(empty, req.body ?? {});
    validate(empty, req.query);
    await db.$transaction(async (tx) => {
      const job = await tx.billingJob.findFirst({ where: { id: jobId, kind: { in: [...trackingJobKinds] } } });
      if (!job) throw missing();
      const delivery = job.kind === "TRACKING_WEBHOOK" ? await tx.trackingDelivery.findUnique({ where: { id: job.subjectId } }) : null;
      const target = await tx.shipment.findUnique({ where: { id: delivery?.shipmentId ?? job.subjectId }, select: { tenantId: true } });
      if (!target) throw missing();
      await lockTenant(tx, target.tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), manage);
      if (job.state !== "DEAD") throw new ApiError(409, "TRACKING_RETRY_UNAVAILABLE", "This job is already scheduled or has completed.");
      if (job.kind === "TRACKING_POLL") await queuePoll(tx, runtime, job.subjectId, target.tenantId, true);
      else {
        const { count } = await tx.billingJob.updateMany({ where: { id: jobId, state: "DEAD" }, data: {
          state: "QUEUED", attempts: 0, runAt: new Date(), lastError: null,
        } });
        if (!count || !delivery?.payload || delivery.processedAt) {
          throw new ApiError(409, "TRACKING_RETRY_UNAVAILABLE", "This delivery has no pending payload.");
        }
      }
      await auditPlatform(tx, admin, "TRACKING_JOB_RETRY_QUEUED", { jobId, kind: job.kind }, target.tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(202).json({ data: { accepted: true } });
  });
  router.post("/tracking/:shipmentId/reconcile", allowed, async (req, res) => {
    const shipmentId = shipment(req);
    validate(empty, req.body ?? {});
    validate(empty, req.query);
    await db.$transaction(async (tx) => {
      const target = await tx.trackingSync.findUnique({ where: { shipmentId }, select: { tenantId: true } });
      if (!target) throw missing();
      await lockTenant(tx, target.tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), manage);
      const row = await findShipment(tx, shipmentId, target.tenantId);
      if (!row?.tracking) throw missing();
      const { status, statusAt } = await reconcile(tx, trackBinding(row), "POLL", []);
      await tx.trackingSync.update({ where: { shipmentId }, data: { status, statusAt } });
      await auditPlatform(tx, admin, "TRACKING_HISTORY_RECONCILED", { shipmentId, status }, target.tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
}
