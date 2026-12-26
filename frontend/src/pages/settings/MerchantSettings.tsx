import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TenantContext } from "@/services/tenant-api";
import { settingsApi, type TenantSettingsResponse } from "@/services/settings-api";
import { ApiError } from "@/services/api-client";
import { NotificationPreferences } from "../portal/NotificationBell";
import { AccessDenied, isUnauthorized } from "../portal/guards";
import { PortalFailure, PortalMessage } from "../portal/PortalShell";

type ProfileForm = Omit<TenantSettingsResponse["tenant"], "id" | "status">;
type PreferenceForm = Omit<TenantSettingsResponse["settings"], "tenantId" | "createdAt" | "updatedAt" | "revision" | "brandDisplayName" | "brandPrimaryColor" | "brandSecondaryColor" | "brandLogoUrl">;
type BrandForm = Pick<TenantSettingsResponse["settings"], "brandDisplayName" | "brandPrimaryColor" | "brandSecondaryColor">;

function message(error: unknown) { return error instanceof ApiError ? error.message : "The settings could not be saved."; }

function ProfileSection({ data, canManage, tenantId, onSaved }: { data: TenantSettingsResponse; canManage: boolean; tenantId: string; onSaved: () => void }) {
  const [form, setForm] = useState<ProfileForm>({ name: data.tenant.name, legalName: data.tenant.legalName, contactEmail: data.tenant.contactEmail, contactPhone: data.tenant.contactPhone, addressLine1: data.tenant.addressLine1, addressLine2: data.tenant.addressLine2, city: data.tenant.city, region: data.tenant.region, postalCode: data.tenant.postalCode, country: data.tenant.country, website: data.tenant.website, description: data.tenant.description, taxId: data.tenant.taxId });
  const update = useMutation({ mutationFn: () => settingsApi.updateProfile(tenantId, { ...form, contactEmail: form.contactEmail || null, contactPhone: form.contactPhone || null, website: form.website || null }), onSuccess: onSaved });
  const set = (key: keyof ProfileForm, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return <section className="portal-card settings-card"><h2>Business profile</h2><p className="portal-muted">Keep your merchant-facing identity and contact details current. Legal details are owner-only.</p>
    <div className="settings-grid">
      <label>Business display name<input value={form.name} disabled={!canManage} onChange={(event) => set("name", event.target.value)} maxLength={160} required /></label>
      <label>Legal business name<input value={form.legalName ?? ""} disabled={!canManage} onChange={(event) => set("legalName", event.target.value)} maxLength={160} /></label>
      <label>Contact email<input type="email" value={form.contactEmail ?? ""} disabled={!canManage} onChange={(event) => set("contactEmail", event.target.value)} maxLength={254} /></label>
      <label>Contact phone<input type="tel" value={form.contactPhone ?? ""} disabled={!canManage} onChange={(event) => set("contactPhone", event.target.value)} maxLength={24} /></label>
      <label>Address line 1<input value={form.addressLine1 ?? ""} disabled={!canManage} onChange={(event) => set("addressLine1", event.target.value)} maxLength={200} /></label>
      <label>Address line 2<input value={form.addressLine2 ?? ""} disabled={!canManage} onChange={(event) => set("addressLine2", event.target.value)} maxLength={200} /></label>
      <label>City<input value={form.city ?? ""} disabled={!canManage} onChange={(event) => set("city", event.target.value)} maxLength={100} /></label>
      <label>State / region<input value={form.region ?? ""} disabled={!canManage} onChange={(event) => set("region", event.target.value)} maxLength={100} /></label>
      <label>Postal code<input value={form.postalCode ?? ""} disabled={!canManage} onChange={(event) => set("postalCode", event.target.value)} maxLength={20} /></label>
      <label>Country<input value={form.country ?? ""} disabled={!canManage} onChange={(event) => set("country", event.target.value)} maxLength={80} /></label>
      <label>Website<input type="url" value={form.website ?? ""} disabled={!canManage} onChange={(event) => set("website", event.target.value)} maxLength={240} /></label>
      <label>GST / tax identifier<input value={form.taxId ?? ""} disabled={!canManage} onChange={(event) => set("taxId", event.target.value)} maxLength={32} /></label>
      <label className="settings-wide">Business description<textarea value={form.description ?? ""} disabled={!canManage} onChange={(event) => set("description", event.target.value)} maxLength={600} rows={4} /></label>
    </div>
    {update.error && <p className="portal-error" role="alert">{message(update.error)}</p>}
    {update.isSuccess && <p className="portal-success" role="status">Business profile saved.</p>}
    {canManage ? <button className="shipping-button" disabled={update.isPending} onClick={() => update.mutate()}>Save business profile</button> : <p className="portal-muted">You have read-only settings access.</p>}
  </section>;
}

function PreferenceSection({ data, canManage, tenantId, onSaved }: { data: TenantSettingsResponse; canManage: boolean; tenantId: string; onSaved: () => void }) {
  const initial = data.settings;
  const [form, setForm] = useState<PreferenceForm>({ timezone: initial.timezone, dateFormat: initial.dateFormat, timeFormat: initial.timeFormat, currency: initial.currency, weightUnit: initial.weightUnit, dimensionUnit: initial.dimensionUnit, defaultPackageLength: initial.defaultPackageLength, defaultPackageWidth: initial.defaultPackageWidth, defaultPackageHeight: initial.defaultPackageHeight, defaultPackageWeight: initial.defaultPackageWeight, defaultLabelFormat: initial.defaultLabelFormat, defaultOrderFilter: initial.defaultOrderFilter, defaultShipmentFilter: initial.defaultShipmentFilter });
  const update = useMutation({ mutationFn: () => settingsApi.update(tenantId, { ...form, expectedRevision: data.settings.revision }), onSuccess: onSaved });
  const set = (key: keyof PreferenceForm, value: string | number | null) => setForm((current) => ({ ...current, [key]: value }));
  return <section className="portal-card settings-card"><h2>Operational preferences</h2><p className="portal-muted">These affect display and future defaults only. Historical financial records are never recalculated.</p>
    <div className="settings-grid">
      <label>Timezone<select value={form.timezone} disabled={!canManage} onChange={(event) => set("timezone", event.target.value)}><option>Asia/Kolkata</option><option>UTC</option><option>Asia/Dubai</option><option>Europe/London</option><option>America/New_York</option><option>America/Los_Angeles</option></select></label>
      <label>Date format<select value={form.dateFormat} disabled={!canManage} onChange={(event) => set("dateFormat", event.target.value)}><option>DD/MM/YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></select></label>
      <label>Time format<select value={form.timeFormat} disabled={!canManage} onChange={(event) => set("timeFormat", event.target.value)}><option>24h</option><option>12h</option></select></label>
      <label>Currency display<select value={form.currency} disabled={!canManage} onChange={(event) => set("currency", event.target.value)}><option>INR</option><option>USD</option><option>EUR</option><option>GBP</option></select></label>
      <label>Weight unit<select value={form.weightUnit} disabled={!canManage} onChange={(event) => set("weightUnit", event.target.value)}><option>kg</option><option>g</option><option>lb</option></select></label>
      <label>Dimension unit<select value={form.dimensionUnit} disabled={!canManage} onChange={(event) => set("dimensionUnit", event.target.value)}><option>cm</option><option>in</option></select></label>
      <label>Default package length<input type="number" min={1} max={100000} value={form.defaultPackageLength ?? ""} disabled={!canManage} onChange={(event) => set("defaultPackageLength", event.target.value ? Number(event.target.value) : null)} /></label>
      <label>Default package width<input type="number" min={1} max={100000} value={form.defaultPackageWidth ?? ""} disabled={!canManage} onChange={(event) => set("defaultPackageWidth", event.target.value ? Number(event.target.value) : null)} /></label>
      <label>Default package height<input type="number" min={1} max={100000} value={form.defaultPackageHeight ?? ""} disabled={!canManage} onChange={(event) => set("defaultPackageHeight", event.target.value ? Number(event.target.value) : null)} /></label>
      <label>Default package weight<input type="number" min={1} max={100000} value={form.defaultPackageWeight ?? ""} disabled={!canManage} onChange={(event) => set("defaultPackageWeight", event.target.value ? Number(event.target.value) : null)} /></label>
      <label>Default label format<select value={form.defaultLabelFormat} disabled={!canManage} onChange={(event) => set("defaultLabelFormat", event.target.value)}><option>A4</option><option>THERMAL_4X6</option></select></label>
      <label>Default order filter<select value={form.defaultOrderFilter} disabled={!canManage} onChange={(event) => set("defaultOrderFilter", event.target.value)}><option>ALL</option><option>PENDING</option><option>READY_TO_SHIP</option></select></label>
      <label>Default shipment filter<select value={form.defaultShipmentFilter} disabled={!canManage} onChange={(event) => set("defaultShipmentFilter", event.target.value)}><option>ALL</option><option>IN_TRANSIT</option><option>DELIVERED</option><option>EXCEPTION</option></select></label>
    </div>
    {update.error && <p className="portal-error" role="alert">{message(update.error)}</p>}
    {update.isSuccess && <p className="portal-success" role="status">Operational preferences saved.</p>}
    {canManage && <button className="shipping-button" disabled={update.isPending} onClick={() => update.mutate()}>Save operational preferences</button>}
  </section>;
}

function BrandingSection({ data, canManage, tenantId, onSaved }: { data: TenantSettingsResponse; canManage: boolean; tenantId: string; onSaved: () => void }) {
  const [form, setForm] = useState<BrandForm>({ brandDisplayName: data.settings.brandDisplayName, brandPrimaryColor: data.settings.brandPrimaryColor, brandSecondaryColor: data.settings.brandSecondaryColor });
  const [logoError, setLogoError] = useState<string | null>(null);
  const update = useMutation({ mutationFn: () => settingsApi.update(tenantId, { ...form, expectedRevision: data.settings.revision }), onSuccess: onSaved });
  const logo = useMutation({ mutationFn: (file: File) => settingsApi.uploadLogo(tenantId, file), onSuccess: onSaved });
  const chooseLogo = (file: File | undefined) => {
    if (!file) return;
    setLogoError(file.size > 5 * 1024 * 1024 ? "The logo must be 5 MB or smaller." : null);
    if (file.size > 5 * 1024 * 1024) return;
    logo.mutate(file);
  };
  return <section className="portal-card settings-card"><h2>Merchant branding</h2><p className="portal-muted">Logo files are stored privately in ImageKit and delivered to authorized screens as short-lived optimized WebP URLs.</p>
    <div className="settings-grid"><label>Brand display name<input value={form.brandDisplayName ?? ""} disabled={!canManage} onChange={(event) => setForm((current) => ({ ...current, brandDisplayName: event.target.value }))} maxLength={160} /></label>
      <label>Primary color<input type="text" placeholder="#1D4ED8" value={form.brandPrimaryColor ?? ""} disabled={!canManage} onChange={(event) => setForm((current) => ({ ...current, brandPrimaryColor: event.target.value || null }))} maxLength={7} /></label>
      <label>Secondary color<input type="text" placeholder="#0F172A" value={form.brandSecondaryColor ?? ""} disabled={!canManage} onChange={(event) => setForm((current) => ({ ...current, brandSecondaryColor: event.target.value || null }))} maxLength={7} /></label>
      <label>Company logo<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" disabled={!canManage || logo.isPending} onChange={(event) => { chooseLogo(event.target.files?.[0]); event.currentTarget.value = ""; }} />
        <small className="portal-muted">PNG, JPEG, WebP, or safe SVG; maximum 5 MB.</small></label>
    </div>
    {data.settings.brandLogoUrl && <img src={data.settings.brandLogoUrl} alt="Company logo" style={{ maxWidth: 180, maxHeight: 96, objectFit: "contain", borderRadius: 10, marginTop: 12 }} />}
    <p className="portal-muted">Preview <span className="branding-preview" style={{ backgroundColor: form.brandPrimaryColor ?? "#1D4ED8", borderColor: form.brandSecondaryColor ?? "#0F172A" }}>{form.brandDisplayName || data.tenant.name}</span></p>
    {update.error && <p className="portal-error" role="alert">{message(update.error)}</p>}
    {logoError && <p className="portal-error" role="alert">{logoError}</p>}
    {logo.error && <p className="portal-error" role="alert">{message(logo.error)}</p>}
    {update.isSuccess && <p className="portal-success" role="status">Branding saved.</p>}
    {canManage && <button className="shipping-button" disabled={update.isPending} onClick={() => update.mutate()}>Save branding</button>}
  </section>;
}

export function MerchantSettings({ context }: { context: TenantContext }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["settings", context.tenant.id], queryFn: ({ signal }) => settingsApi.get(context.tenant.id, signal), gcTime: 0 });
  if (isUnauthorized(query.error)) return <PortalMessage title="Sign in required"><p>Your session has ended.</p></PortalMessage>;
  if (query.error) return <PortalFailure error={query.error instanceof Error ? query.error : new Error("Settings could not be loaded.")} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <p role="status">Loading settings…</p>;
  const canManage = context.permissions.includes("settings.manage");
  const canBusiness = context.permissions.includes("settings.business.manage");
  const canBrand = context.permissions.includes("settings.branding.manage");
  if (!context.permissions.includes("settings.read")) return <AccessDenied back="/app" />;
  const refresh = () => { void client.invalidateQueries({ queryKey: ["settings", context.tenant.id] }); };
  return <div className="settings-space"><ProfileSection key={`profile-${query.data.settings.revision}`} data={query.data} canManage={canBusiness} tenantId={context.tenant.id} onSaved={refresh} /><PreferenceSection key={`preferences-${query.data.settings.revision}`} data={query.data} canManage={canManage} tenantId={context.tenant.id} onSaved={refresh} /><BrandingSection key={`branding-${query.data.settings.revision}`} data={query.data} canManage={canBrand} tenantId={context.tenant.id} onSaved={refresh} /><NotificationPreferences tenant={context.tenant.id} /></div>;
}
