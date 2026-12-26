import { raw, Router, type RequestHandler } from "express";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { actor, empty } from "../tenancy/http.js";
import type { TenantPermission, PlatformPermission } from "../tenancy/permissions.js";
import type { TenantScope } from "../tenancy/scope.js";
import { authorizePlatformWrite, requirePlatform } from "../tenancy/platform-access.js";
import { readPlatformSettings, readTenantSettings, updatePlatformSettings, updateTenantLogo, updateTenantSettings } from "./service.js";
import { platformSettingsInput, tenantSettingsInput } from "./validation.js";
import type { ImageKitAssets } from "../media/imagekit.js";
import { z } from "zod";

const logoQuery = z.strictObject({ filename: z.string().trim().min(5).max(160) });

export function mountTenantSettings(router: Router, scope: TenantScope, requireTenant: (permission: TenantPermission) => RequestHandler,
  imagekit?: ImageKitAssets) {
  router.get("/settings", requireTenant("settings.read"), async (req, res) => {
    validate(empty, req.query);
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: await scope.read(actor(res), tenantId, "settings.read", (db) => readTenantSettings(db, tenantId, imagekit)) });
  });
  router.patch("/settings", requireTenant("settings.manage"), async (req, res) => {
    validate(empty, req.query);
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: await scope.write(actor(res), tenantId, "settings.manage", (db) => updateTenantSettings(db, actor(res), tenantId, validate(tenantSettingsInput, req.body), imagekit)) });
  });
  router.post("/settings/logo", requireTenant("settings.branding.manage"), raw({ type: () => true, limit: 5 * 1024 * 1024, inflate: false }), async (req, res) => {
    const input = validate(logoQuery, req.query);
    if (!Buffer.isBuffer(req.body)) throw new ApiError(422, "IMAGE_EMPTY", "Choose a company logo to upload.");
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    const result = await scope.write(actor(res), tenantId, "settings.branding.manage", (db) =>
      updateTenantLogo(db, actor(res), tenantId, req.body, input.filename, req.get("Content-Type") ?? "", imagekit));
    if (result.previousFileId && imagekit && result.previousFileId !== undefined) {
      void imagekit.delete(result.previousFileId).catch(() => undefined);
    }
    res.status(201).json({ data: result.settings });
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
