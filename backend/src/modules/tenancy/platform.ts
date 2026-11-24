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
import type { LabelVault } from "../labels/storage.js";
import { courierRuntime, type CourierRuntime } from "../shipments/credentials.js";
import { verifiedAdapters } from "../shipments/providers.js";
import { changeStatus } from "./lifecycle.js";
import { platformPermissions, type PlatformPermission } from "./permissions.js";
import { authorizePlatformWrite, requirePlatform } from "./platform-access.js";
import { lockTenant, pageOf, summarySelect, type TenantScope } from "./scope.js";

export function createPlatformRouter(scope: TenantScope, session: RequestHandler, courier: CourierRuntime = courierRuntime(verifiedAdapters, "development"),
  labelStorage?: LabelVault) {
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
      select: { ...summarySelect, createdAt: true },
      take: limit + 1, orderBy: { id: "asc" },
    });
    res.json({ data: pageOf(rows, limit, (row) => row.id) });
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
  mountPlatformBilling(router, scope, requirePermission);
  mountImportAdmin(router, scope, requirePermission);
  mountCourierAdmin(router, scope, requirePermission, courier);
  mountTrackingAdmin(router, scope, requirePermission, courier);
  mountLabelAdmin(router, scope, requirePermission, { courier, vault: labelStorage });

  router.get("/audit", requirePermission("platform.audit.read"), async (req, res) => {
    const { cursor, limit } = validate(pagination, req.query);
    const rows = await scope.db.platformAuditEvent.findMany({
      where: cursor ? { id: { gt: cursor } } : undefined,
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
      throw new ApiError(422, "PLATFORM_USER_INVALID", "Use the UUID of an existing verified user.");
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
