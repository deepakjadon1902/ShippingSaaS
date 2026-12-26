import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { AdminActor } from "../onboarding/history.js";
import { auditPlatform } from "../onboarding/history.js";
import { ApiError } from "../../middleware/errors.js";
import { auditTenant, type TenantActor } from "../tenancy/scope.js";
import { ImageKitAssets, validateImageBytes } from "../media/imagekit.js";
import type { BusinessProfileInput, PlatformSettingsInput, TenantSettingsInput } from "./validation.js";

export type SettingsDb = PrismaClient | Prisma.TransactionClient;

const tenantSettingsSelect = {
  tenantId: true, timezone: true, dateFormat: true, timeFormat: true, currency: true, weightUnit: true, dimensionUnit: true,
  defaultPackageLength: true, defaultPackageWidth: true, defaultPackageHeight: true, defaultPackageWeight: true,
  defaultLabelFormat: true, defaultOrderFilter: true, defaultShipmentFilter: true, brandDisplayName: true, brandPrimaryColor: true,
  brandSecondaryColor: true, brandLogoFileId: true, brandLogoPath: true, brandLogoUpdatedAt: true,
  revision: true, createdAt: true, updatedAt: true,
} satisfies Prisma.TenantSettingsSelect;

const platformSettingsSelect = {
  id: true, displayName: true, supportEmail: true, supportPhone: true, defaultTimezone: true, defaultLocale: true, defaultCurrency: true,
  defaultWeightUnit: true, defaultDimensionUnit: true, maxImportRows: true, maxSupportCasesPage: true, maintenanceMode: true,
  maintenanceMessage: true, operationalNotifications: true, revision: true, createdAt: true, updatedAt: true,
} satisfies Prisma.PlatformSettingsSelect;

const tenantDefaults = {
  timezone: "Asia/Kolkata", dateFormat: "DD/MM/YYYY", timeFormat: "24h", currency: "INR", weightUnit: "kg", dimensionUnit: "cm",
  defaultLabelFormat: "A4", defaultOrderFilter: "ALL", defaultShipmentFilter: "ALL",
};

function conflict(message = "These settings changed elsewhere. Refresh before saving again.") {
  return new ApiError(409, "SETTINGS_CONFLICT", message);
}

export async function ensureTenantSettings(db: SettingsDb, tenantId: string) {
  return db.tenantSettings.upsert({ where: { tenantId }, create: { tenantId, ...tenantDefaults }, update: {}, select: tenantSettingsSelect });
}

function settingsView(row: Prisma.TenantSettingsGetPayload<{ select: typeof tenantSettingsSelect }>, imagekit?: ImageKitAssets) {
  const { brandLogoFileId: _fileId, brandLogoPath, ...settings } = row;
  void _fileId;
  return { ...settings, brandLogoUrl: brandLogoPath && imagekit ? imagekit.webpUrl(brandLogoPath, 512, 512, 900) : null };
}

export async function readTenantSettings(db: SettingsDb, tenantId: string, imagekit?: ImageKitAssets) {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: {
      id: true, name: true, legalName: true, contactEmail: true, contactPhone: true, addressLine1: true, addressLine2: true,
      city: true, region: true, postalCode: true, country: true, website: true, description: true, taxId: true, status: true,
    } });
  if (!tenant) throw new ApiError(404, "TENANT_RESOURCE_NOT_FOUND", "This business resource was not found.");
  const settings = await ensureTenantSettings(db, tenantId);
  return { tenant, settings: settingsView(settings, imagekit) };
}

export async function updateBusinessProfile(
  db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, role: string, input: BusinessProfileInput,
) {
  const legalFields = ["legalName", "taxId"];
  if (legalFields.some((field) => field in input) && role !== "OWNER") {
    throw new ApiError(403, "LEGAL_PROFILE_OWNER_REQUIRED", "Only the business owner can change legal business details.");
  }
  const current = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!current) throw new ApiError(404, "TENANT_RESOURCE_NOT_FOUND", "This business resource was not found.");
  const data = { ...input, website: input.website === "" ? null : input.website };
  const updated = await db.tenant.update({ where: { id: tenantId }, data, select: {
    id: true, name: true, legalName: true, contactEmail: true, contactPhone: true, addressLine1: true, addressLine2: true,
    city: true, region: true, postalCode: true, country: true, website: true, description: true, taxId: true, status: true,
  } });
  await auditTenant(db, actor, tenantId, "TENANT_PROFILE_UPDATED", { fields: Object.keys(input), legalFieldsChanged: legalFields.some((field) => field in input) });
  return updated;
}

export async function updateTenantSettings(
  db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, input: TenantSettingsInput, imagekit?: ImageKitAssets,
) {
  const current = await ensureTenantSettings(db, tenantId);
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) throw conflict();
  const data = { ...input };
  delete data.expectedRevision;
  const result = await db.tenantSettings.updateMany({ where: { tenantId, revision: current.revision }, data: { ...data, revision: { increment: 1 } } });
  if (!result.count) throw conflict();
  const updated = await db.tenantSettings.findUniqueOrThrow({ where: { tenantId }, select: tenantSettingsSelect });
  await auditTenant(db, actor, tenantId, "TENANT_SETTINGS_UPDATED", { fields: Object.keys(data), revision: updated.revision });
  return settingsView(updated, imagekit);
}

export async function updateTenantLogo(
  db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, bytes: Buffer, filename: string, mimeType: string, imagekit?: ImageKitAssets,
) {
  if (!imagekit) throw new ApiError(503, "IMAGEKIT_UNAVAILABLE", "Logo storage is not configured on the API.");
  const image = validateImageBytes(bytes, filename, mimeType);
  const current = await ensureTenantSettings(db, tenantId);
  const previousFileId = current.brandLogoFileId;
  const asset = await imagekit.uploadPrivate(bytes, `${randomUUID()}-${image.filename}`, image.mimeType,
    `/private/tenants/${tenantId}/branding`, ["tenant-brand-logo"]);
  try {
    const updated = await db.tenantSettings.update({ where: { tenantId }, data: {
      brandLogoFileId: asset.fileId, brandLogoPath: asset.filePath, brandLogoUpdatedAt: new Date(), revision: { increment: 1 },
    }, select: tenantSettingsSelect });
    await auditTenant(db, actor, tenantId, "TENANT_BRAND_LOGO_UPDATED", { fileId: asset.fileId });
    return { settings: settingsView(updated, imagekit), previousFileId };
  } catch (error) {
    await imagekit.delete(asset.fileId).catch(() => undefined);
    throw error;
  }
}

export async function readPlatformSettings(db: SettingsDb) {
  return db.platformSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {}, select: platformSettingsSelect });
}

export async function updatePlatformSettings(db: Prisma.TransactionClient, actor: AdminActor, input: PlatformSettingsInput) {
  const current = await readPlatformSettings(db);
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) throw conflict("Platform settings changed elsewhere. Refresh before saving again.");
  const data = { ...input };
  delete data.expectedRevision;
  const result = await db.platformSettings.updateMany({ where: { id: "default", revision: current.revision }, data: { ...data, revision: { increment: 1 } } });
  if (!result.count) throw conflict("Platform settings changed elsewhere. Refresh before saving again.");
  const updated = await readPlatformSettings(db);
  await auditPlatform(db, actor, "PLATFORM_SETTINGS_UPDATED", { fields: Object.keys(data), revision: updated.revision });
  return updated;
}
