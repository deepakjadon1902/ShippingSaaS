import { Router, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { PlatformRole } from "../../generated/prisma/enums.js";
import { enforceSessionMutationCsrf, requireAuthenticatedSession } from "../../middleware/auth-boundary.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { lockUser } from "../auth/persistence.js";
import { actor, empty, id, pagination } from "./http.js";
import { auditPlatform } from "../onboarding/history.js";
import { mountOnboardingAdmin } from "../onboarding/router.js";
import { businessQuery } from "../onboarding/validation.js";
import { mountPlatformBilling } from "../billing/platform-router.js";
import { mountImportAdmin } from "../orders/router.js";
import { mountCourierAdmin } from "../shipments/admin.js";
import { mountTrackingAdmin } from "../tracking/router.js";
import { mountLabelAdmin } from "../labels/router.js";
import { mountPlatformFinancial } from "../financial/router.js";
import { mountPlatformNotifications } from "../notifications/router.js";
import { mountPlatformSupport } from "../support/router.js";
import { mountPlatformSettings } from "../settings/router.js";
import { mountAutomationAdmin } from "../automation/router.js";
import { mountPlatformDocuments } from "../documents/router.js";
import type { DocumentVault } from "../documents/storage.js";
import type { LabelVault } from "../labels/storage.js";
import { courierRuntime, type CourierRuntime } from "../shipments/credentials.js";
import { verifiedAdapters } from "../shipments/providers.js";
import { changeStatus } from "./lifecycle.js";
import { platformPermissions, type PlatformPermission } from "./permissions.js";
import { authorizePlatformWrite, requirePlatform } from "./platform-access.js";
import { lockTenant, pageOf, summarySelect, type TenantScope } from "./scope.js";
import { verificationStatus } from "../onboarding/verification.js";
import { effectiveSubscription } from "../billing/state.js";

const auditQuery = z.strictObject({
  ...pagination.shape,
  action: z.string().trim().max(40).regex(/^[A-Z][A-Z0-9_]*$/).optional(),
  tenantId: id.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  path: ["to"], message: "End date must be on or after the start date.",
});

function startOfUtcDay(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

function endExclusiveUtcDay(value: string) {
  const date = startOfUtcDay(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

export function createPlatformRouter(scope: TenantScope, session: RequestHandler, courier: CourierRuntime = courierRuntime(verifiedAdapters, "development"),
  labelStorage?: LabelVault, documentStorage?: DocumentVault) {
  const router = Router();
  router.use(session, requireAuthenticatedSession, enforceSessionMutationCsrf);
  const requirePermission = (permission: PlatformPermission): RequestHandler => async (_req, res, next) => {
    await requirePlatform(scope.db, actor(res).userId, permission);
    next();
  };

  router.get("/me", async (req, res) => {
    validate(empty, req.query);
    const role = await requirePlatform(scope.db, actor(res).userId, "platform.clients.read");
    res.json({ data: { role, permissions: platformPermissions[role] } });
  });

  router.get("/tenants", requirePermission("platform.clients.read"), async (req, res) => {
    const { cursor, limit, q, status } = validate(businessQuery, req.query);
    const rows = await scope.db.tenant.findMany({
      where: { ...(cursor ? { id: { gt: cursor } } : {}), ...(q ? { name: { contains: q } } : {}), status },
      select: { ...summarySelect, createdAt: true,
        application: { select: { state: true, owner: { select: { id: true, name: true, email: true, phone: true, oauthAccounts: { select: { provider: true } } } } } },
        memberships: { where: { role: "OWNER", status: "ACTIVE" }, take: 1,
          select: { user: { select: { id: true, name: true, email: true, phone: true, oauthAccounts: { select: { provider: true } } } } } },
        subscription: { select: { state: true, periodEnd: true, graceUntil: true, hold: true, renewalFailedAt: true, cancelAtEnd: true, cancelledAt: true } },
      },
      take: limit + 1, orderBy: { id: "asc" },
    });
    const mapped = rows.map((row) => {
      const owner = row.application?.owner ?? row.memberships[0]?.user ?? null;
      const subscriptionStatus = row.subscription ? effectiveSubscription(row.subscription, new Date()) : null;
      return { id: row.id, name: row.name, status: row.status, createdAt: row.createdAt,
        verificationStatus: verificationStatus(row.application?.state, row.status),
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: owner.phone } : null,
        registrationMethod: owner?.oauthAccounts.some((account) => account.provider === "google") ? "GOOGLE" : "MANUAL",
        subscriptionStatus };
    });
    res.json({ data: pageOf(mapped, limit, (row) => row.id) });
  });

  // A user account is not a tenant until the owner creates a business workspace.
  // Keep these records visible to platform staff without manufacturing a tenant
  // that has no business details, documents, or verification application yet.
  router.get("/registrations", requirePermission("platform.clients.read"), async (req, res) => {
    const query = validate(z.strictObject({ ...pagination.shape, q: z.string().trim().max(120).optional() }), req.query);
    const rows = await scope.db.user.findMany({
      where: {
        ...(query.cursor ? { id: { gt: query.cursor } } : {}),
        ...(query.q ? { OR: [{ email: { contains: query.q } }, { name: { contains: query.q } }, { businessName: { contains: query.q } }] } : {}),
        tenantMemberships: { none: { status: { not: "REMOVED" } } },
      },
      select: {
        id: true, name: true, email: true, phone: true, businessName: true, emailVerifiedAt: true, createdAt: true,
        oauthAccounts: { select: { provider: true } },
      },
      take: query.limit + 1,
      orderBy: { id: "asc" },
    });
    const mapped = rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      businessName: row.businessName,
      emailVerifiedAt: row.emailVerifiedAt,
      createdAt: row.createdAt,
      registrationMethod: row.oauthAccounts.some((account) => account.provider === "google") ? "GOOGLE" : "MANUAL",
      state: row.emailVerifiedAt ? "BUSINESS_SETUP_PENDING" : "EMAIL_UNVERIFIED",
    }));
    res.json({ data: pageOf(mapped, query.limit, (row) => row.id) });
  });

  router.get("/users", requirePermission("platform.clients.read"), async (req, res) => {
    const query = validate(z.strictObject({ ...pagination.shape, q: z.string().trim().max(120).optional() }), req.query);
    const rows = await scope.db.user.findMany({
      where: { ...(query.cursor ? { id: { gt: query.cursor } } : {}), ...(query.q ? { OR: [{ email: { contains: query.q } }, { name: { contains: query.q } }] } : {}) },
      select: { id: true, name: true, email: true, emailVerifiedAt: true, createdAt: true,
        platformRole: { select: { role: true, grantedAt: true } },
        tenantMemberships: { where: { status: { not: "REMOVED" } }, select: { role: true, status: true, tenant: { select: { id: true, name: true, status: true } } } } },
      take: query.limit + 1, orderBy: { id: "asc" },
    });
    res.json({ data: pageOf(rows, query.limit, (row) => row.id) });
  });

  router.get("/users/:userId/memberships", requirePermission("platform.clients.read"), async (req, res) => {
    const userId = validate(id, req.params.userId);
    const user = await scope.db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
    if (!user) throw new ApiError(404, "PLATFORM_USER_NOT_FOUND", "The platform user could not be found.");
    const memberships = await scope.db.tenantMembership.findMany({ where: { userId }, orderBy: [{ updatedAt: "desc" }, { tenantId: "asc" }], take: 500,
      select: { tenantId: true, role: true, status: true, createdAt: true, updatedAt: true, tenant: { select: { id: true, name: true, status: true } } } });
    res.json({ data: { user, memberships } });
  });

  router.get("/invitations", requirePermission("platform.clients.read"), async (req, res) => {
    const query = validate(pagination, req.query);
    const rows = await scope.db.tenantInvitation.findMany({ where: query.cursor ? { id: { gt: query.cursor } } : undefined,
      orderBy: { id: "asc" }, take: query.limit + 1,
      select: { id: true, email: true, role: true, status: true, expiresAt: true, acceptedAt: true, createdAt: true,
        tenant: { select: { id: true, name: true, status: true } }, issuer: { select: { user: { select: { name: true, email: true } } } } } });
    res.json({ data: pageOf(rows, query.limit, (row) => row.id) });
  });

  router.get("/access-audit", requirePermission("platform.clients.read"), async (req, res) => {
    const query = validate(pagination, req.query);
    const rows = await scope.db.tenantAuditEvent.findMany({
      where: { action: { in: ["MEMBER_INVITED", "INVITATION_RESENT", "INVITATION_REVOKED", "INVITATION_ACCEPTED", "MEMBER_CHANGED", "MEMBER_REMOVED"] }, ...(query.cursor ? { id: { lt: query.cursor } } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: query.limit + 1,
      select: { id: true, tenantId: true, action: true, actorId: true, requestId: true, detail: true, createdAt: true,
        tenant: { select: { id: true, name: true } }, actor: { select: { name: true, email: true } } },
    });
    res.json({ data: pageOf(rows, query.limit, (row) => row.id) });
  });

  router.patch("/users/:userId/platform-role", requirePermission("platform.roles.manage"), async (req, res) => {
    const userId = validate(id, req.params.userId);
    const { role } = validate(z.strictObject({ role: z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"]).nullable() }), req.body);
    const operator = actor(res);
    if (userId === operator.userId) throw new ApiError(409, "PLATFORM_SELF_CHANGE", "Manage another administrator account before changing your own platform access.");
    const result = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, operator, "platform.roles.manage");
      const user = await lockUser(db, userId);
      if (!user) throw new ApiError(404, "PLATFORM_USER_NOT_FOUND", "The platform user could not be found.");
      if (role && !user.emailVerifiedAt) throw new ApiError(422, "PLATFORM_USER_INVALID", "Only verified users may receive platform access.");
      const previous = await db.platformRoleGrant.findUnique({ where: { userId }, select: { role: true } });
      if ((previous?.role ?? null) === role) return { id: user.id, role };
      if (role) await db.platformRoleGrant.upsert({ where: { userId }, create: { userId, role }, update: { role, grantedAt: new Date() } });
      else await db.platformRoleGrant.deleteMany({ where: { userId } });
      await auditPlatform(db, admin, role ? "PLATFORM_ROLE_GRANTED" : "PLATFORM_ROLE_REVOKED", { userId, from: previous?.role ?? null, to: role });
      return { id: user.id, role };
    });
    res.json({ data: result });
  });

  router.patch("/tenants/:tenantId/status", requirePermission("platform.clients.manage"), async (req, res) => {
    validate(empty, req.query);
    const tenantId = validate(id, req.params.tenantId);
    const { status } = validate(z.strictObject({ status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]) }), req.body);
    const operator = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      await lockTenant(db, tenantId);
      const admin = await authorizePlatformWrite(db, scope, operator, "platform.clients.manage");
      const { updated, changed, previous } = await changeStatus(db, operator, tenantId, status);
      if (changed) {
        await auditPlatform(db, admin, "PLATFORM_TENANT_STATUS_CHANGED", { from: previous, to: status }, tenantId);
      }
      return { id: updated.id, name: updated.name, status: updated.status };
    });
    res.json({ data: result });
  });
  mountOnboardingAdmin(router, scope, requirePermission);
  mountPlatformDocuments(router, scope, requirePermission, documentStorage);
  mountPlatformBilling(router, scope, requirePermission);
  mountImportAdmin(router, scope, requirePermission);
  mountCourierAdmin(router, scope, requirePermission, courier);
  mountTrackingAdmin(router, scope, requirePermission, courier);
  mountLabelAdmin(router, scope, requirePermission, { courier, vault: labelStorage });
  mountPlatformFinancial(router, scope, requirePermission);
  mountPlatformNotifications(router, scope, requirePermission);
  mountPlatformSupport(router, scope, requirePermission);
  mountPlatformSettings(router, scope, requirePermission);
  mountAutomationAdmin(router, scope, requirePermission);

  router.get("/audit", requirePermission("platform.audit.read"), async (req, res) => {
    const { cursor, limit, action, tenantId, from, to } = validate(auditQuery, req.query);
    const rows = await scope.db.platformAuditEvent.findMany({
      where: {
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(action ? { action } : {}),
        ...(tenantId ? { tenantId } : {}),
        ...((from || to) ? { createdAt: { ...(from ? { gte: startOfUtcDay(from) } : {}), ...(to ? { lt: endExclusiveUtcDay(to) } : {}) } } : {}),
      },
      select: { id: true, tenantId: true, action: true, actorRole: true, createdAt: true },
      take: limit + 1, orderBy: { id: "asc" },
    });
    res.json({ data: pageOf(rows, limit, (row) => row.id) });
  });
  return router;
}

export async function provisionPlatformRole(db: PrismaClient, userId: string, role: PlatformRole | null) {
  await db.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || (role && !user.emailVerifiedAt)) {
      throw new ApiError(422, "PLATFORM_USER_INVALID", "Use the UUID or email of an existing verified user.");
    }
    const previous = await tx.platformRoleGrant.findUnique({ where: { userId }, select: { role: true } });
    if ((previous?.role ?? null) === role) return;
    if (role) {
      await tx.platformRoleGrant.upsert({
        where: { userId }, create: { userId, role }, update: { role, grantedAt: new Date() },
      });
    } else await tx.platformRoleGrant.delete({ where: { userId } });
    await tx.platformAuditEvent.create({ data: {
      requestId: randomUUID(), action: role ? "PLATFORM_ROLE_GRANTED" : "PLATFORM_ROLE_REVOKED",
      detail: { source: "cli", userId, from: previous?.role ?? null, to: role },
    } });
  });
}
