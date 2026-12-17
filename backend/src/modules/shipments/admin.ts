import { randomUUID } from "node:crypto";
import type { RequestHandler, Router } from "express";
import { z } from "zod";
import type { BillingJob, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { failJob, finishJob } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { auditPlatform } from "../onboarding/history.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing, type PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { lockTenant, pageOf, type TenantScope } from "../tenancy/scope.js";
import { assignedProvider, badCredential, credentialSlot, unlock, unsupported, type CourierRuntime } from "./credentials.js";
import { capabilityEvidence, catalogEvidence } from "./evidence.js";
import { operationKey, operationView, queueReview } from "./operations.js";
import { exceptionStages } from "./lifecycle.js";
import { pin, providerCode, secrets } from "./providers.js";
import { courierCall } from "./telemetry.js";

const environment = z.enum(["SANDBOX", "LIVE"]);
const kind = z.enum(["BOOKING", "PICKUP", "CANCELLATION"]);
const state = z.enum(["QUEUED", "DISPATCHING", "UNCERTAIN", "PENDING", "CONFIRMED", "FAILED"]);
const config = z.strictObject({ environment, pickupPin: pin, credentials: secrets });
const configFilter = z.strictObject({ environment });
const courierManage = "platform.couriers.manage";

export function mountCourierAdmin(router: Router, scope: TenantScope, permission: (permission: PlatformPermission) => RequestHandler,
  runtime: CourierRuntime) {
  const authorized = permission(courierManage);
  router.get("/courier-integrations", authorized, async (req, res) => {
    const input = validate(pagination, req.query);
    const providers = await scope.db.courierProvider.findMany({ where: { ...(input.cursor && { id: { gt: input.cursor } }) },
      select: { id: true, name: true, code: true, enabled: true,
        capabilities: { select: { kind: true, enabled: true, verifiedAt: true }, take: 8, orderBy: { kind: "asc" } } },
      orderBy: { id: "asc" }, take: input.limit + 1 });
    const page = pageOf(providers, input.limit, (row) => row.id);
    const activity = await scope.db.courierOperation.groupBy({ by: ["providerId", "state"], _count: true, where: {
      providerId: { in: page.items.map((row) => row.id) }, credential: { environment: runtime.environment },
      OR: [{ createdAt: { gte: new Date(Date.now() - 86_400_000) }, state: { in: ["CONFIRMED", "FAILED"] } },
        { activeKey: { not: null }, state: { in: ["PENDING", "UNCERTAIN"] } }],
    } });
    res.json({ data: { ...page, environment: runtime.environment, items: page.items.map((row) => {
      const entry = catalogEvidence(row.code);
      const counts = new Map(activity.filter((value) => value.providerId === row.id).map((value) => [value.state, value._count]));
      return { ...row, documentation: entry?.documentation ?? null, authentication: entry?.authentication ?? null, blocker: entry?.blocker ?? null,
        evidence: capabilityEvidence(row.code), adapterVersion: runtime.registry.get(row.code, runtime.environment)?.version ?? null,
        activity: { confirmed: counts.get("CONFIRMED") ?? 0, failed: counts.get("FAILED") ?? 0,
          pending: counts.get("PENDING") ?? 0, uncertain: counts.get("UNCERTAIN") ?? 0 } };
    }) } });
  });
  router.get("/courier-credentials/:tenantId", authorized, async (req, res) => {
    const tenantId = validate(id, req.params.tenantId);
    const input = validate(pagination, req.query);
    const rows = await scope.db.courierProvider.findMany({ where: { ...(input.cursor && { id: { gt: input.cursor } }),
      assignments: { some: { tenantId } } }, select: { id: true, code: true, name: true, enabled: true,
      assignments: { where: { tenantId }, take: 1, select: { active: true, credentials: {
        where: { retiredAt: null, environment: runtime.environment, activeSlot: { not: null } }, take: 1,
        select: { id: true, pickupPin: true, healthCode: true, checkedAt: true, createdAt: true } } } } },
      orderBy: { id: "asc" }, take: input.limit + 1 });
    const page = pageOf(rows, input.limit, (row) => row.id);
    res.json({ data: { ...page, environment: runtime.environment, vaultAvailable: Boolean(runtime.vault), items: page.items.map((row) => ({
      id: row.id, name: row.name, enabled: row.enabled, assigned: row.assignments[0]?.active ?? false,
      credential: row.assignments[0]?.credentials[0] ?? null, adapterVersion: runtime.registry.get(row.code, runtime.environment)?.version ?? null,
    })) } });
  });
  router.put("/courier-credentials/:tenantId/:providerId", authorized, async (req, res) => {
    validate(empty, req.query);
    const tenantId = validate(id, req.params.tenantId);
    const providerId = validate(id, req.params.providerId);
    const input = validate(config, req.body);
    if (input.environment !== runtime.environment || !runtime.vault) throw badCredential();
    const vault = runtime.vault;
    await scope.db.$transaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), courierManage);
      const provider = await assignedProvider(tx, tenantId, providerId);
      const adapter = runtime.registry.get(provider.code, runtime.environment);
      if (!adapter) throw unsupported();
      let valid = false;
      try { valid = adapter.validateCredentials(input.credentials); } catch { /* Do not expose adapter input errors. */ }
      if (!valid) throw new ApiError(422, "COURIER_CREDENTIAL_INVALID", "The credential does not meet this courier contract.");
      const activeSlot = credentialSlot(tenantId, providerId, input.environment);
      const replaced = await tx.courierCredential.updateMany({ where: { activeSlot }, data: { activeSlot: null, retiredAt: new Date() } });
      const binding = { id: randomUUID(), tenantId, providerId, environment: input.environment };
      await tx.courierCredential.create({ data: { ...binding, activeSlot, pickupPin: input.pickupPin,
        ciphertext: vault.seal(binding, input.credentials), keyId: vault.currentId } });
      if (adapter.health) await schedule(tx, "COURIER_HEALTH", binding.id, `courier-health:${binding.id}`);
      await auditPlatform(tx, admin, "COURIER_CREDENTIAL_CONFIGURED", {
        providerId, environment: input.environment, credentialId: binding.id, operation: replaced.count ? "ROTATE" : "CREATE",
      }, tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
  router.delete("/courier-credentials/:tenantId/:providerId", authorized, async (req, res) => {
    const tenantId = validate(id, req.params.tenantId);
    const providerId = validate(id, req.params.providerId);
    const input = validate(configFilter, req.query);
    if (input.environment !== runtime.environment) throw missing();
    await scope.db.$transaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), courierManage);
      const { count } = await tx.courierCredential.updateMany({ where: { activeSlot: credentialSlot(tenantId, providerId, input.environment) },
        data: { activeSlot: null, retiredAt: new Date() } });
      if (count) await auditPlatform(tx, admin, "COURIER_CREDENTIAL_RETIRED", { providerId, environment: input.environment, operation: "REVOKE" }, tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
  router.get("/courier-operations", authorized, async (req, res) => {
    const input = validate(pagination.extend({ kind: kind.optional(), state: state.optional() }), req.query);
    const rows = await scope.db.courierOperation.findMany({ where: { kind: input.kind, state: input.state,
      ...(input.cursor && { id: { lt: input.cursor } }) }, orderBy: { id: "desc" }, take: input.limit + 1,
      select: { ...operationView, tenantId: true, tenant: { select: { name: true } }, requestId: true } });
    const page = pageOf(rows, input.limit, (row) => row.id);
    const jobs = await scope.db.billingJob.findMany({ where: { kind: "COURIER_OPERATION", subjectId: { in: page.items.map((row) => row.id) } },
      select: { subjectId: true, state: true, lastError: true }, take: input.limit });
    const byOperation = new Map(jobs.map((job) => [job.subjectId, job]));
    res.json({ data: { ...page, items: page.items.map((row) => ({ ...row,
      jobState: byOperation.get(row.id)?.state ?? null, jobError: byOperation.get(row.id)?.lastError ?? null })) } });
  });
  router.get("/courier-exceptions", authorized, async (req, res) => {
    const { cursor, limit, status } = validate(pagination.extend({ status: z.enum(exceptionStages).optional() }), req.query);
    const rows = await scope.db.trackingSync.findMany({ where: { status: status ?? { in: [...exceptionStages] },
      shipment: { state: "BOOKED", environment: runtime.environment }, ...(cursor && { shipmentId: { lt: cursor } }) },
      orderBy: { shipmentId: "desc" }, take: limit + 1,
      select: { shipmentId: true, status: true, statusAt: true, state: true, shipment: {
        select: { awb: true, bookedAt: true, provider: { select: { name: true } }, tenant: { select: { name: true } } },
      } } });
    const items = rows.map(({ shipmentId, ...row }) => ({ id: shipmentId, ...row }));
    res.json({ data: pageOf(items, limit, (row) => row.id) });
  });
  router.post("/courier-operations/:operationId/reconcile", authorized, async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    const operationId = validate(id, req.params.operationId);
    await scope.db.$transaction(async (tx) => {
      const target = await tx.courierOperation.findUnique({ where: { id: operationId }, select: { tenantId: true } });
      if (!target) throw missing();
      await lockTenant(tx, target.tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), courierManage);
      const row = await tx.courierOperation.findUniqueOrThrow({ where: operationKey(target.tenantId, operationId) });
      await queueReview(tx, runtime, admin, row);
      await auditPlatform(tx, admin, "COURIER_RECONCILIATION_QUEUED", { operationId, providerId: row.providerId }, row.tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
}

export async function runCourierMaintenance(db: PrismaClient, runtime: CourierRuntime, job: BillingJob) {
  try {
    if (job.kind === "COURIER_QUOTE") {
      await finishJob(db, job, undefined, async (tx) => {
        await tx.courierQuote.updateMany({ where: { id: job.subjectId, expiresAt: { lte: new Date() }, expiredAt: null },
          data: { expiredAt: new Date() } });
      });
    } else {
      const credential = await db.courierCredential.findUniqueOrThrow({ where: { id: job.subjectId },
        include: { assignment: { include: { provider: { select: { code: true, enabled: true } } } } } });
      const { assignment } = credential;
      const adapter = runtime.registry.get(assignment.provider.code, runtime.environment);
      let code = "NOT_SUPPORTED";
      if (credential.activeSlot && assignment.active && assignment.provider.enabled && adapter?.health) {
        try {
          const values = unlock(runtime, adapter, credential);
          const healthy = await courierCall(runtime, adapter, "HEALTH", job.id, (signal) => adapter.health!({ secrets: values, environment: runtime.environment,
            requestId: job.id, reference: job.id, signal }), (available) => ({ outcome: available === true ? "SUCCESS" : "UNAVAILABLE" }));
          code = healthy === true ? "AVAILABLE" : "UNAVAILABLE";
        } catch (error) { code = error instanceof ApiError ? "CREDENTIAL_UNAVAILABLE" : providerCode(error); }
      }
      await finishJob(db, job, credential.tenantId, async (tx) => {
        const { count } = await tx.courierCredential.updateMany({ where: { id: credential.id, activeSlot: { not: null } },
          data: { healthCode: code, checkedAt: new Date() } });
        if (count && adapter?.health) return new Date(Date.now() + 60 * 60_000);
      });
    }
    return { ok: true as const };
  } catch {
    return { ok: false as const, code: await failJob(db, job, new ApiError(503, "COURIER_MAINTENANCE_ERROR", "Courier maintenance could not complete.")) };
  }
}
