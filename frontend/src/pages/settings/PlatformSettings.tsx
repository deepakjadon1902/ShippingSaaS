import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { platformSettingsApi, type PlatformSettingsResponse } from "@/services/settings-api";
import { ApiError } from "@/services/api-client";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure, PortalMessage } from "../portal/PortalShell";

type Form = Omit<PlatformSettingsResponse["settings"], "id" | "createdAt" | "updatedAt" | "revision">;
function message(error: unknown) { return error instanceof ApiError ? error.message : "Platform settings could not be saved."; }

export function PlatformSettings() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["platform", "settings"], queryFn: ({ signal }) => platformSettingsApi.get(signal), gcTime: 0 });
  if (isUnauthorized(query.error)) return <PortalMessage title="Sign in required"><p>Your session has ended.</p></PortalMessage>;
  if (query.error) return <PortalFailure error={query.error instanceof Error ? query.error : new Error("Platform settings could not be loaded.")} retry={() => { void query.refetch(); }} />;
  if (query.isPending || !query.data) return <p role="status">Loading platform settings…</p>;
  return <PlatformSettingsForm key={query.data.settings.revision} data={query.data} onSaved={() => { void client.invalidateQueries({ queryKey: ["platform", "settings"] }); }} />;
}

function PlatformSettingsForm({ data, onSaved }: { data: PlatformSettingsResponse; onSaved: () => void }) {
  const [form, setForm] = useState<Form>({ ...data.settings });
  const update = useMutation({ mutationFn: () => platformSettingsApi.update({ ...form, expectedRevision: data.settings.revision }), onSuccess: onSaved });
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => current ? ({ ...current, [key]: value }) : current);
  const canManage = data.canManage;
  return <div className="settings-space"><section className="portal-card settings-card"><h2>Platform settings</h2><p className="portal-muted">These defaults affect new configuration only. Security-critical environment values, credentials, CORS, session secrets and webhook secrets are not editable here.</p>
    <div className="settings-grid"><label>Platform display name<input value={form.displayName} disabled={!canManage} onChange={(event) => set("displayName", event.target.value)} maxLength={160} /></label>
      <label>Support email<input type="email" value={form.supportEmail ?? ""} disabled={!canManage} onChange={(event) => set("supportEmail", event.target.value || null)} /></label>
      <label>Support phone<input type="tel" value={form.supportPhone ?? ""} disabled={!canManage} onChange={(event) => set("supportPhone", event.target.value || null)} /></label>
      <label>Default timezone<select value={form.defaultTimezone} disabled={!canManage} onChange={(event) => set("defaultTimezone", event.target.value)}><option>Asia/Kolkata</option><option>UTC</option><option>Asia/Dubai</option><option>Europe/London</option><option>America/New_York</option><option>America/Los_Angeles</option></select></label>
      <label>Default locale<select value={form.defaultLocale} disabled={!canManage} onChange={(event) => set("defaultLocale", event.target.value)}><option>en-IN</option><option>en-US</option><option>en-GB</option></select></label>
      <label>Default currency<select value={form.defaultCurrency} disabled={!canManage} onChange={(event) => set("defaultCurrency", event.target.value)}><option>INR</option><option>USD</option><option>EUR</option><option>GBP</option></select></label>
      <label>Default weight unit<select value={form.defaultWeightUnit} disabled={!canManage} onChange={(event) => set("defaultWeightUnit", event.target.value)}><option>kg</option><option>g</option><option>lb</option></select></label>
      <label>Default dimension unit<select value={form.defaultDimensionUnit} disabled={!canManage} onChange={(event) => set("defaultDimensionUnit", event.target.value)}><option>cm</option><option>in</option></select></label>
      <label>Maximum import rows<input type="number" min={100} max={100000} value={form.maxImportRows} disabled={!canManage} onChange={(event) => set("maxImportRows", Number(event.target.value))} /></label>
      <label>Maximum support page size<input type="number" min={10} max={200} value={form.maxSupportCasesPage} disabled={!canManage} onChange={(event) => set("maxSupportCasesPage", Number(event.target.value))} /></label>
      <label className="settings-checkbox"><input type="checkbox" checked={form.maintenanceMode} disabled={!canManage} onChange={(event) => set("maintenanceMode", event.target.checked)} /> Maintenance mode</label>
      <label className="settings-checkbox"><input type="checkbox" checked={form.operationalNotifications} disabled={!canManage} onChange={(event) => set("operationalNotifications", event.target.checked)} /> Operational notifications enabled</label>
      <label className="settings-wide">Maintenance message<textarea value={form.maintenanceMessage ?? ""} disabled={!canManage} onChange={(event) => set("maintenanceMessage", event.target.value || null)} maxLength={300} rows={3} /></label>
    </div>
    {update.error && <p className="portal-error" role="alert">{message(update.error)}</p>}
    {update.isSuccess && <p className="portal-success" role="status">Platform settings saved.</p>}
    {canManage ? <button className="shipping-button" disabled={update.isPending} onClick={() => update.mutate()}>Save platform settings</button> : <p className="portal-muted">Support administrators can view platform defaults but cannot change them.</p>}
  </section></div>;
}
