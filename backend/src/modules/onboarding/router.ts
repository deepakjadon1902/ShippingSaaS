import type { Request, RequestHandler, Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { tokenHash } from "../auth/security.js";
import { validate } from "../auth/validation.js";
import { actor as sessionActor, empty, id, pagination } from "../tenancy/http.js";
import type { PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { lockTenant, pageOf, type TenantActor, type TenantScope } from "../tenancy/scope.js";
import { applicationDetail, listApplications, review, submissionHistory, submitApplication } from "./applications.js";
import { assignPlan, beginPaymentHandoff, changeAssignment } from "./assignments.js";
import { plans, providers, savePlan, saveProvider, setCapability } from "./catalog.js";
import type { AdminActor } from "./history.js";
import { applicationInput, applicationQuery, capabilityKind, code, planInput, providerInput, reviewInput } from "./validation.js";

const applicationsPath = "/applications/:tenantId";
const ids = {
  tenant: (req: Request) => validate(id, req.params.tenantId),
  plan: (req: Request) => validate(id, req.params.planId),
  provider: (req: Request) => validate(id, req.params.providerId),
};
const manageClients: PlatformPermission = "platform.clients.manage";
const managePlans: PlatformPermission = "platform.subscriptions.manage";
const manageProviders: PlatformPermission = "platform.couriers.manage";

async function once(
  db: Prisma.TransactionClient, req: Request, actor: TenantActor, tenantId: string, action: string,
  payload: unknown, work: () => Promise<void>,
) {
  const key = validate(id, req.get("Idempotency-Key"));
  const digest = tokenHash(JSON.stringify([actor.userId, action, payload]));
  const previous = await db.onboardingCommand.findUnique({ where: { tenantId_key: { tenantId, key } } });
  if (previous) {
    if (previous.digest !== digest) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This request key was used for another action.");
    return;
  }
  await work();
  await db.onboardingCommand.create({ data: { tenantId, key, digest } });
}

async function history(db: Prisma.TransactionClient, tenantId: string, input: z.infer<typeof pagination>, admin: boolean) {
  const filter = { tenantId, action: { startsWith: "ONBOARDING_" } };
  const point = input.cursor ? await db.tenantAuditEvent.findFirst({
    where: { ...filter, id: input.cursor }, select: { id: true, createdAt: true },
  }) : null;
  if (input.cursor && !point) throw new ApiError(422, "INVALID_CURSOR", "This history cursor is unavailable.");
  const rows = await db.tenantAuditEvent.findMany({
    where: { ...filter, ...(point ? { OR: [{ createdAt: { lt: point.createdAt } },
      { createdAt: point.createdAt, id: { lt: point.id } }] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: input.limit + 1,
    select: { id: true, action: true, detail: true, createdAt: true,
      ...(admin ? { actor: { select: { id: true, name: true } }, requestId: true } : {}) },
  });
  const page = pageOf(rows, input.limit, (row) => row.id);
  if (!admin || !page.items.length) return page;
  const actors = await db.platformAuditEvent.findMany({
    where: { tenantId, requestId: { in: page.items.flatMap((row) => row.requestId ? [row.requestId] : []) },
      action: { startsWith: "ONBOARDING_" } },
    select: { requestId: true, actorRole: true }, take: page.items.length,
  });
  const roles = new Map(actors.map((row) => [row.requestId, row.actorRole]));
  return { ...page, items: page.items.map((row) => ({ ...row,
    actorRole: row.requestId ? roles.get(row.requestId) ?? null : null })) };
}

export function mountOnboardingOwner(router: Router, scope: TenantScope) {
  router.get("/onboarding", async (req, res) => {
    validate(empty, req.query);
    const current = sessionActor(res);
    const tenantId = ids.tenant(req);
    res.json({ data: await scope.read(current, tenantId, "tenant.onboarding.read", (db) =>
      applicationDetail(db, tenantId, false, current.userId)) });
  });
  router.get("/onboarding/history", async (req, res) => {
    const tenantId = ids.tenant(req);
    const input = validate(pagination, req.query);
    res.json({ data: await scope.read(sessionActor(res), tenantId, "tenant.onboarding.read", (db) =>
      history(db, tenantId, input, false)) });
  });
  router.post("/onboarding", async (req, res) => {
    validate(empty, req.query);
    const input = validate(applicationInput, req.body);
    const current = sessionActor(res);
    const tenantId = ids.tenant(req);
    await scope.write(current, tenantId, "tenant.onboarding.submit", (db) =>
      once(db, req, current, tenantId, "submit", input, () => submitApplication(db, current, tenantId, input)));
    res.status(204).end();
  });
}

export function mountOnboardingAdmin(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler) {
  const editApplication = <T>(permission: PlatformPermission, operation: string, input: z.ZodType<T>,
    work: (db: Prisma.TransactionClient, actor: AdminActor, tenantId: string, values: T, req: Request) => Promise<void>,
  ): RequestHandler => async (req, res) => {
    validate(empty, req.query);
    const tenantId = ids.tenant(req);
    const values = validate(input, req.body ?? {});
    const target = req.params.providerId ? ids.provider(req) : undefined;
    await scope.db.$transaction(async (db) => {
      await lockTenant(db, tenantId);
      const admin = await authorizePlatformWrite(db, scope, sessionActor(res), permission);
      await once(db, req, admin, tenantId, operation, { values, target }, () => work(db, admin, tenantId, values, req));
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  };
  router.get("/applications", requirePermission(manageClients), async (req, res) => {
    res.json({ data: await listApplications(scope.db, validate(applicationQuery, req.query)) });
  });
  router.get(applicationsPath, requirePermission(manageClients), async (req, res) => {
    validate(empty, req.query);
    res.json({ data: await scope.db.$transaction((db) =>
      applicationDetail(db, ids.tenant(req), true, sessionActor(res).userId), { isolationLevel: "RepeatableRead" }) });
  });
  router.get(`${applicationsPath}/history`, requirePermission(manageClients), async (req, res) => {
    res.json({ data: await history(scope.db, ids.tenant(req), validate(pagination, req.query), true) });
  });
  router.get(`${applicationsPath}/submissions`, requirePermission(manageClients), async (req, res) => {
    const input = validate(z.strictObject({ before: z.coerce.number().int().positive().optional(),
      limit: pagination.shape.limit }), req.query);
    res.json({ data: await submissionHistory(scope.db, ids.tenant(req), input.before, input.limit) });
  });
  router.post(`${applicationsPath}/review`, requirePermission(manageClients), editApplication(manageClients, "review", reviewInput, review));
  router.put(`${applicationsPath}/plan`, requirePermission(managePlans), editApplication(managePlans, "plan",
    z.strictObject({ planId: id }), (db, admin, tenantId, input) => assignPlan(db, admin, tenantId, input.planId)));
  router.post(`${applicationsPath}/assignments`, requirePermission(manageProviders), editApplication(manageProviders, "assign",
    z.strictObject({ providerId: id }), (db, admin, tenantId, input) => changeAssignment(db, admin, tenantId, input.providerId, "CREATE")));
  router.patch(`${applicationsPath}/assignments/:providerId`, requirePermission(manageProviders),
    editApplication(manageProviders, "assignment-state", z.strictObject({ active: z.boolean() }),
      (db, admin, tenantId, input, req) => changeAssignment(db, admin, tenantId, ids.provider(req), input.active ? "ACTIVATE" : "DEACTIVATE")));
  router.post(`${applicationsPath}/payment-pending`, requirePermission(manageClients),
    editApplication(manageClients, "payment-pending", empty, beginPaymentHandoff));

  const planCreate = planInput.extend({ code });
  const providerCreate = providerInput.extend({ code });
  router.get("/plans", requirePermission(managePlans), async (req, res) => {
    res.json({ data: await plans(scope.db, validate(pagination, req.query)) });
  });
  router.post("/plans", requirePermission(managePlans), async (req, res) => {
    validate(empty, req.query);
    const input = validate(planCreate, req.body);
    const result = await scope.db.$transaction(async (db) => savePlan(db,
      await authorizePlatformWrite(db, scope, sessionActor(res), managePlans), input, { code: input.code }));
    res.status(201).json({ data: result });
  });
  router.put("/plans/:planId", requirePermission(managePlans), async (req, res) => {
    validate(empty, req.query);
    const input = validate(planInput, req.body);
    const planId = ids.plan(req);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, sessionActor(res), managePlans);
      await db.$queryRaw`SELECT id FROM onboarding_plans WHERE id = ${planId} FOR UPDATE`;
      return savePlan(db, admin, input, { id: planId });
    });
    res.json({ data: result });
  });
  router.get("/providers", requirePermission(manageProviders), async (req, res) => {
    res.json({ data: await providers(scope.db, validate(pagination, req.query)) });
  });
  router.post("/providers", requirePermission(manageProviders), async (req, res) => {
    validate(empty, req.query);
    const input = validate(providerCreate, req.body);
    const result = await scope.db.$transaction(async (db) => saveProvider(db,
      await authorizePlatformWrite(db, scope, sessionActor(res), manageProviders), input, { code: input.code }));
    res.status(201).json({ data: result });
  });
  router.put("/providers/:providerId", requirePermission(manageProviders), async (req, res) => {
    validate(empty, req.query);
    const input = validate(providerInput, req.body);
    const providerId = ids.provider(req);
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, sessionActor(res), manageProviders);
      await db.$queryRaw`SELECT id FROM courier_providers WHERE id = ${providerId} FOR UPDATE`;
      return saveProvider(db, admin, input, { id: providerId });
    });
    res.json({ data: result });
  });
  router.patch("/providers/:providerId/capabilities/:kind", requirePermission(manageProviders), async (req, res) => {
    validate(empty, req.query);
    const { enabled } = validate(z.strictObject({ enabled: z.boolean() }), req.body);
    const providerId = ids.provider(req);
    const kind = validate(capabilityKind, req.params.kind);
    await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, sessionActor(res), manageProviders);
      await db.$queryRaw`SELECT id FROM courier_providers WHERE id = ${providerId} FOR UPDATE`;
      await setCapability(db, admin, providerId, kind, enabled);
    });
    res.status(204).end();
  });
}
