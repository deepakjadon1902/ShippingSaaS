import { Router, type RequestHandler, type Response } from "express";
import { mountOnboardingOwner } from "../onboarding/router.js";
import { mountTenantBilling } from "../billing/tenant-router.js";
import type { Gateway } from "../billing/cashfree.js";
import { mountOrders } from "../orders/router.js";
import { ordersEnv } from "../orders/workbook-safety.js";
import { courierRuntime, type CourierRuntime } from "../shipments/credentials.js";
import { verifiedAdapters } from "../shipments/providers.js";
import { mountShipments } from "../shipments/router.js";
import { mountTracking } from "../tracking/router.js";
import { mountLabels } from "../labels/router.js";
import { mountDashboard } from "../dashboard/router.js";
import { mountTenantFinancial } from "../financial/router.js";
import { mountTenantNotifications } from "../notifications/router.js";
import { mountTenantSupport } from "../support/router.js";
import { mountTenantSettings } from "../settings/router.js";
import { mountTenantDocuments } from "../documents/router.js";
import type { DocumentVault } from "../documents/storage.js";
import type { ImageKitAssets } from "../media/imagekit.js";
import type { LabelVault } from "../labels/storage.js";
import { z } from "zod";
import { enforceSessionMutationCsrf, requireAuthenticatedSession } from "../../middleware/auth-boundary.js";
import { ApiError } from "../../middleware/errors.js";
import { email, opaque, validate } from "../auth/validation.js";
import { Businesses } from "./businesses.js";
import { actor, empty, id, pagination } from "./http.js";
import { checkPermission, type TenantPermission } from "./permissions.js";
import { pageOf, TenantScope, type VerifiedTenant } from "./scope.js";
import { Team } from "./team.js";
import { businessProfileInput } from "../settings/validation.js";

const phone = z.string().trim().regex(/^\+?[0-9 .()-]{8,24}$/)
  .transform((value) => value.replace(/[ .()-]/g, ""))
  .pipe(z.string().regex(/^\+?[0-9]{8,15}$/, "Enter a valid phone number."));
const newBusiness = z.strictObject({
  name: z.string().trim().min(2).max(160), contactEmail: email.nullable().optional(), contactPhone: phone.nullable().optional(),
});
const profile = businessProfileInput;
const roles = z.enum(["OWNER", "MANAGER", "OPERATOR", "VIEWER"]);
const invite = z.strictObject({ email, role: roles.exclude(["OWNER"]) });
const memberChanges = z.strictObject({ role: roles.optional(), status: z.enum(["ACTIVE", "SUSPENDED"]).optional() })
  .extend({ reason: z.string().trim().min(1).max(240).optional() })
  .refine((input) => input.role !== undefined || input.status !== undefined, "Enter a change.");
const membershipReason = z.strictObject({ reason: z.string().trim().min(1).max(240).optional() });

function tenantContext(res: Response) { return res.locals.verifiedTenant as VerifiedTenant; }

function requireTenant(permission: TenantPermission): RequestHandler {
  return (_req, res, next) => {
    checkPermission(tenantContext(res).permissions, permission);
    next();
  };
}

export function createTenantRouter(scope: TenantScope, session: RequestHandler, gateway?: Gateway, importLimits = ordersEnv({}),
  courier: CourierRuntime = courierRuntime(verifiedAdapters, "development"), labelStorage?: LabelVault, documentStorage?: DocumentVault,
  imagekit?: ImageKitAssets, freeCheckoutsEnabled = false) {
  const router = Router();
  const scoped = Router({ mergeParams: true });
  const businesses = new Businesses(scope);
  const team = new Team(scope);
  router.use(session, requireAuthenticatedSession, enforceSessionMutationCsrf);
  router.use((req, _res, next) => {
    if (req.get("X-Tenant-ID") !== undefined) {
      throw new ApiError(422, "TENANT_OVERRIDE_REJECTED", "Business headers are not supported.");
    }
    next();
  });

  router.get("/", async (req, res) => {
    res.json({ data: await businesses.list(actor(res), validate(pagination, req.query)) });
  });
  router.post("/", async (req, res) => {
    validate(empty, req.query);
    res.status(201).json({ data: await businesses.create(actor(res), validate(newBusiness, req.body)) });
  });
  router.get("/active", async (req, res) => {
    validate(empty, req.query);
    res.json({ data: await scope.selected(actor(res)) });
  });
  router.post("/select", async (req, res) => {
    validate(empty, req.query);
    const { tenantId } = validate(z.strictObject({ tenantId: id }), req.body);
    res.json({ data: await scope.link(actor(res), tenantId) });
  });
  router.post("/invitations/accept", async (req, res) => {
    validate(empty, req.query);
    const { token } = validate(z.strictObject({ token: opaque }), req.body);
    res.json({ data: await team.accept(actor(res), token) });
  });
  scoped.use(async (req, res, next) => {
    const tenantId = validate(z.strictObject({ tenantId: id }), { tenantId: req.params.tenantId }).tenantId;
    res.locals.verifiedTenant = await scope.context(scope.db, actor(res), tenantId, "tenant.read");
    next();
  });
  mountOnboardingOwner(scoped, scope);
  mountTenantDocuments(scoped, scope, documentStorage);
  mountTenantBilling(scoped, scope, gateway, freeCheckoutsEnabled);
  mountOrders(scoped, scope, importLimits);
  mountShipments(scoped, scope, courier);
  mountTracking(scoped, scope, courier);
  mountLabels(scoped, scope, { courier, vault: labelStorage });
  mountDashboard(scoped, scope);
  mountTenantFinancial(scoped, scope);
  mountTenantNotifications(scoped, scope);
  mountTenantSupport(scoped, scope);
  mountTenantSettings(scoped, scope, requireTenant, imagekit);
  scoped.get("/", async (req, res) => {
    validate(empty, req.query);
    const current = await scope.read(actor(res), tenantContext(res).tenant.id, "tenant.read", async (_db, verified) => verified);
    res.json({ data: current });
  });
  scoped.patch("/", requireTenant("settings.business.manage"), async (req, res) => {
    validate(empty, req.query);
    res.json({ data: await businesses.update(actor(res), tenantContext(res).tenant.id, validate(profile, req.body)) });
  });
  scoped.delete("/", requireTenant("tenant.delete"), async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    await businesses.archive(actor(res), tenantContext(res).tenant.id);
    res.status(204).end();
  });
  scoped.get("/members", requireTenant("members.read"), async (req, res) => {
    res.json({ data: await team.list(actor(res), tenantContext(res).tenant.id, validate(pagination, req.query)) });
  });
  scoped.patch("/members/:userId", requireTenant("members.update"), async (req, res) => {
    validate(empty, req.query);
    res.json({ data: await team.change(actor(res), tenantContext(res).tenant.id, validate(id, req.params.userId),
      validate(memberChanges, req.body)) });
  });
  scoped.delete("/members/:userId", requireTenant("members.remove"), async (req, res) => {
    validate(empty, req.query);
    const { reason } = validate(membershipReason, req.body ?? {});
    await team.remove(actor(res), tenantContext(res).tenant.id, validate(id, req.params.userId), reason);
    res.status(204).end();
  });
  scoped.get("/audit", requireTenant("audit.read"), async (req, res) => {
    const query = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantContext(res).tenant.id, "audit.read", async (db) => {
      const rows = await db.tenantAuditEvent.findMany({ where: { tenantId: tenantContext(res).tenant.id, ...(query.cursor ? { id: { lt: query.cursor } } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: query.limit + 1,
        select: { id: true, action: true, actorId: true, requestId: true, detail: true, createdAt: true, actor: { select: { name: true, email: true } } } });
      return pageOf(rows, query.limit, (row) => row.id);
    }) });
  });
  scoped.get("/invitations", requireTenant("members.invite"), async (req, res) => {
    res.json({ data: await team.invitations(actor(res), tenantContext(res).tenant.id, validate(pagination, req.query)) });
  });
  scoped.post("/invitations", requireTenant("members.invite"), async (req, res) => {
    validate(empty, req.query);
    const input = validate(invite, req.body);
    res.status(201).json({ data: await team.invite(actor(res), tenantContext(res).tenant.id, input.email, input.role) });
  });
  scoped.delete("/invitations/:invitationId", requireTenant("members.invite"), async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    await team.revoke(actor(res), tenantContext(res).tenant.id, validate(id, req.params.invitationId));
    res.status(204).end();
  });
  router.use("/:tenantId", scoped);
  return router;
}
