import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { tenantApi, type TenantContext } from "@/services/tenant-api";
import { AuthField, AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm } from "../auth/forms";
import { Allowed, businessQuery, BusinessError, detailQuery, Panel, roleNames, statusNames } from "./shared";
import { Invitations, Team } from "./Team";

export function BusinessProfile({ context }: { context: TenantContext }) {
  const { tenant } = context;
  const client = useQueryClient();
  const navigate = useNavigate();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const archive = useMutation({
    mutationFn: () => tenantApi.archive(tenant.id),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: businessQuery });
      client.removeQueries({ queryKey: businessQuery });
      void navigate("/businesses", { replace: true });
    },
  });
  const form = useAuthForm({
    name: tenant.name, contactEmail: tenant.contactEmail ?? "", contactPhone: tenant.contactPhone ?? "",
  });
  const [saved, setSaved] = useState(false);
  return <Panel title="Business profile">
    <dl className="space-y-2 text-sm text-slate-300">
      <div><dt className="sr-only">Business contact email</dt><dd>{tenant.contactEmail ?? "No contact email"}</dd></div>
      <div><dt className="sr-only">Business contact phone</dt><dd>{tenant.contactPhone ?? "No contact phone"}</dd></div>
    </dl>
    <Allowed context={context} permission="settings.business.manage">
      <details className="mt-4">
        <summary className="cursor-pointer font-semibold">Edit profile</summary>
        <form className="mt-3 space-y-3" onSubmit={form.submit(async ({ name, contactEmail, contactPhone }) => {
          setSaved(false);
          const updated = await tenantApi.update(tenant.id, { name, contactEmail: contactEmail || null, contactPhone: contactPhone || null });
          form.reset({ name: updated.name, contactEmail: updated.contactEmail ?? "", contactPhone: updated.contactPhone ?? "" });
          setSaved(true);
          await client.invalidateQueries({ queryKey: businessQuery });
        })}>
          {saved && <Notice>Business profile saved.</Notice>}
          {form.error && <Notice error>{form.error}</Notice>}
          <AuthField label="Business name" required minLength={2} maxLength={160}
            error={form.formState.errors.name?.message} field={form.register("name")} />
          <AuthField label="Contact email" type="email" maxLength={254}
            error={form.formState.errors.contactEmail?.message} field={form.register("contactEmail")} />
          <AuthField label="Contact phone" type="tel" maxLength={24}
            error={form.formState.errors.contactPhone?.message} field={form.register("contactPhone")} />
          <Submit busy={form.formState.isSubmitting}>Save profile</Submit>
        </form>
      </details>
    </Allowed>
    <Allowed context={context} permission="tenant.delete">
      <div className="mt-4 space-y-2">
        {confirmArchive ? <>
          <p className="text-sm text-slate-300">Archiving closes access for the whole team. Business records are retained.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={archive.isPending} onClick={() => archive.mutate()}>Confirm archive</Button>
            <Button variant="outline" disabled={archive.isPending} onClick={() => setConfirmArchive(false)}>Cancel</Button>
          </div>
        </> : <Button variant="outline" onClick={() => setConfirmArchive(true)}>Archive business</Button>}
        {archive.error && <Notice error>{errorMessage(archive.error)}</Notice>}
      </div>
    </Allowed>
  </Panel>;
}

export function BusinessDetails() {
  const { tenantId = "" } = useParams();
  const profile = useQuery({
    queryKey: detailQuery(tenantId), queryFn: ({ signal }) => tenantApi.read(tenantId, signal),
    gcTime: 0, refetchOnWindowFocus: true,
  });
  const context = profile.isError ? undefined : profile.data;
  return <AuthLayout title={context?.tenant.name ?? "Business"} footer={
    <Link to="/businesses" className={textLink}>Switch business</Link>}>
    {profile.error && <BusinessError error={profile.error} onRetry={() => { void profile.refetch(); }} />}
    {profile.isPending && <Notice>Checking business access…</Notice>}
    {context && <div key={tenantId} className="space-y-5">
      <p className="text-sm text-slate-300">Active business · {statusNames[context.tenant.status]} · {roleNames[context.role]}</p>
      <BusinessProfile context={context} />
      <Allowed context={context} permission="members.read"><Team context={context} /></Allowed>
      <Allowed context={context} permission="members.invite"><Invitations context={context} /></Allowed>
    </div>}
  </AuthLayout>;
}
