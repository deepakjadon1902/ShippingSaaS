import { z } from "zod";
import { email } from "../auth/validation.js";

const phone = z.string().trim().regex(/^\+?[0-9 .()-]{8,24}$/)
  .transform((value) => value.replace(/[ .()-]/g, ""))
  .pipe(z.string().regex(/^\+?[0-9]{8,15}$/, "Enter a valid phone number."));

export const supportedTimezones = ["Asia/Kolkata", "UTC", "Asia/Dubai", "Europe/London", "America/New_York", "America/Los_Angeles"] as const;
export const supportedDateFormats = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const;
export const supportedTimeFormats = ["12h", "24h"] as const;
export const supportedCurrencies = ["INR", "USD", "EUR", "GBP"] as const;
export const supportedWeightUnits = ["kg", "g", "lb"] as const;
export const supportedDimensionUnits = ["cm", "in"] as const;
export const supportedLabelFormats = ["A4", "THERMAL_4X6"] as const;
export const supportedFilters = ["ALL", "PENDING", "READY_TO_SHIP", "IN_TRANSIT", "DELIVERED", "EXCEPTION"] as const;

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hexadecimal color.").nullable().optional();
const positive = z.number().int().min(1).max(100000).nullable().optional();

export const businessProfileInput = z.strictObject({
  name: z.string().trim().min(2).max(160).optional(),
  legalName: optionalText(160), contactEmail: email.nullable().optional(), contactPhone: phone.nullable().optional(),
  addressLine1: optionalText(200), addressLine2: optionalText(200), city: optionalText(100), region: optionalText(100),
  postalCode: optionalText(20), country: optionalText(80), website: z.union([z.string().trim().url().max(240), z.literal("")]).nullable().optional(),
  description: optionalText(600), taxId: optionalText(32),
}).refine((input) => Object.keys(input).length > 0, "Enter a change.");

export const tenantSettingsInput = z.strictObject({
  timezone: z.enum(supportedTimezones).optional(), dateFormat: z.enum(supportedDateFormats).optional(), timeFormat: z.enum(supportedTimeFormats).optional(),
  currency: z.enum(supportedCurrencies).optional(), weightUnit: z.enum(supportedWeightUnits).optional(), dimensionUnit: z.enum(supportedDimensionUnits).optional(),
  defaultPackageLength: positive, defaultPackageWidth: positive, defaultPackageHeight: positive, defaultPackageWeight: positive,
  defaultLabelFormat: z.enum(supportedLabelFormats).optional(), defaultOrderFilter: z.enum(supportedFilters).optional(), defaultShipmentFilter: z.enum(supportedFilters).optional(),
  brandDisplayName: optionalText(160), brandPrimaryColor: color, brandSecondaryColor: color,
  expectedRevision: z.number().int().min(0).optional(),
}).refine((input) => Object.keys(input).some((key) => key !== "expectedRevision"), "Enter a change.");

export const platformSettingsInput = z.strictObject({
  displayName: z.string().trim().min(2).max(160).optional(), supportEmail: email.nullable().optional(), supportPhone: phone.nullable().optional(),
  defaultTimezone: z.enum(supportedTimezones).optional(), defaultLocale: z.enum(["en-IN", "en-US", "en-GB"]).optional(), defaultCurrency: z.enum(supportedCurrencies).optional(),
  defaultWeightUnit: z.enum(supportedWeightUnits).optional(), defaultDimensionUnit: z.enum(supportedDimensionUnits).optional(),
  maxImportRows: z.number().int().min(100).max(100000).optional(), maxSupportCasesPage: z.number().int().min(10).max(200).optional(),
  maintenanceMode: z.boolean().optional(), maintenanceMessage: optionalText(300), operationalNotifications: z.boolean().optional(), expectedRevision: z.number().int().min(0).optional(),
}).refine((input) => Object.keys(input).some((key) => key !== "expectedRevision"), "Enter a change.");

export type BusinessProfileInput = z.infer<typeof businessProfileInput>;
export type TenantSettingsInput = z.infer<typeof tenantSettingsInput>;
export type PlatformSettingsInput = z.infer<typeof platformSettingsInput>;
