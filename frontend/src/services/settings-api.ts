import { z } from "zod";
import { sessionMutation, sessionUpload } from "./auth-api";
import { api } from "./browser-api";
import type { BusinessInput } from "./tenant-api";

const tenantSettings = z.object({
  tenantId: z.uuid(), timezone: z.string(), dateFormat: z.string(), timeFormat: z.string(), currency: z.string(), weightUnit: z.string(), dimensionUnit: z.string(),
  defaultPackageLength: z.number().nullable(), defaultPackageWidth: z.number().nullable(), defaultPackageHeight: z.number().nullable(), defaultPackageWeight: z.number().nullable(),
  defaultLabelFormat: z.string(), defaultOrderFilter: z.string(), defaultShipmentFilter: z.string(), brandDisplayName: z.string().nullable(),
  brandPrimaryColor: z.string().nullable(), brandSecondaryColor: z.string().nullable(), brandLogoUrl: z.string().nullable(),
  revision: z.number(), createdAt: z.string(), updatedAt: z.string(),
});
const tenant = z.object({ id: z.uuid(), name: z.string(), legalName: z.string().nullable(), contactEmail: z.string().nullable(), contactPhone: z.string().nullable(),
  addressLine1: z.string().nullable(), addressLine2: z.string().nullable(), city: z.string().nullable(), region: z.string().nullable(), postalCode: z.string().nullable(),
  country: z.string().nullable(), website: z.string().nullable(), description: z.string().nullable(), taxId: z.string().nullable(), status: z.string() });
const tenantResponse = z.object({ tenant, settings: tenantSettings });
const platformSettings = z.object({ id: z.string(), displayName: z.string(), supportEmail: z.string().nullable(), supportPhone: z.string().nullable(), defaultTimezone: z.string(),
  defaultLocale: z.string(), defaultCurrency: z.string(), defaultWeightUnit: z.string(), defaultDimensionUnit: z.string(), maxImportRows: z.number(), maxSupportCasesPage: z.number(),
  maintenanceMode: z.boolean(), maintenanceMessage: z.string().nullable(), operationalNotifications: z.boolean(), revision: z.number(), createdAt: z.string(), updatedAt: z.string() });
const platformResponse = z.object({ settings: platformSettings, role: z.enum(["SUPER_ADMIN", "SUPPORT_ADMIN"]), canManage: z.boolean() });

export type TenantSettings = z.infer<typeof tenantSettings>;
export type TenantSettingsResponse = z.infer<typeof tenantResponse>;
export type PlatformSettings = z.infer<typeof platformSettings>;
export type PlatformSettingsResponse = z.infer<typeof platformResponse>;

const tenantPath = (id: string) => `/tenants/${encodeURIComponent(id)}/settings`;

export const settingsApi = {
  get: (tenantId: string, signal: AbortSignal) => api.request(tenantPath(tenantId), tenantResponse, { signal }),
  updateProfile: (tenantId: string, data: BusinessInput) => sessionMutation(`/tenants/${encodeURIComponent(tenantId)}`, tenant, "PATCH", data),
  update: (tenantId: string, data: Record<string, unknown>) => sessionMutation(tenantPath(tenantId), tenantSettings, "PATCH", data),
  uploadLogo: (tenantId: string, file: File) => sessionUpload(`${tenantPath(tenantId)}/logo?${new URLSearchParams({ filename: file.name })}`, tenantSettings, file, file.type),
};

export const platformSettingsApi = {
  get: (signal: AbortSignal) => api.request("/platform/settings", platformResponse, { signal }),
  update: (data: Record<string, unknown>) => sessionMutation("/platform/settings", platformSettings, "PATCH", data),
};
