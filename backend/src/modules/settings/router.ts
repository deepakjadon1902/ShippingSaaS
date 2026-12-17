import { Router, type RequestHandler } from "express";
import { validate } from "../auth/validation.js";
import { actor, empty } from "../tenancy/http.js";
import type { TenantPermission, PlatformPermission } from "../tenancy/permissions.js";
import type { TenantScope } from "../tenancy/scope.js";
import { authorizePlatformWrite, requirePlatform } from "../tenancy/platform-access.js";
import { readPlatformSettings, readTenantSettings, updatePlatformSettings, updateTenantSettings } from "./service.js";
import { platformSettingsInput, tenantSettingsInput } from "./validation.js";

export function mountTenantSettings(router: Router, scope: TenantScope, requireTenant: (permission: TenantPermission) => RequestHandler) {
  router.get("/settings", requireTenant("settings.read"), async (req, res) => {
    validate(empty, req.query);
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: await scope.read(actor(res), tenantId, "settings.read", (db) => readTenantSettings(db, tenantId)) });
  });
  router.patch("/settings", requireTenant("settings.manage"), async (req, res) => {
    validate(empty, req.query);
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: await scope.write(actor(res), tenantId, "settings.manage", (db) => updateTenantSettings(db, actor(res), tenantId, validate(tenantSettingsInput, req.body))) });
  });
}

export function mountPlatformSettings(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler) {
  router.get("/settings", requirePermission("platform.settings.read"), async (req, res) => {
    validate(empty, req.query);
    const role = await requirePlatform(scope.db, actor(res).userId, "platform.settings.read");
    const settings = await readPlatformSettings(scope.db);
    res.json({ data: { settings, role, canManage: role === "SUPER_ADMIN" } });
  });
  router.patch("/settings", requirePermission("platform.settings.manage"), async (req, res) => {
    validate(empty, req.query);
    const operator = actor(res);
    const updated = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, operator, "platform.settings.manage");
      return updatePlatformSettings(db, admin, validate(platformSettingsInput, req.body));
    });
    res.json({ data: updated });
  });
}
