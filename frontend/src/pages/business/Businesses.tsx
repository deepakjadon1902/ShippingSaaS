import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { tenantApi } from "@/services/tenant-api";
import { AuthField, AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm } from "../auth/forms";
import { businessQuery, BusinessError, roleNames, statusNames } from "./shared";
import { useActiveBusiness, useBusinessList, useSwitchBusiness } from "./queries";

export function Businesses() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const list = useBusinessList();
  const active = useActiveBusiness();
  const select = useSwitchBusiness((context) => { void navigate(`/businesses/${context.tenant.id}`); });
  const form = useAuthForm({ name: "", contactEmail: "", contactPhone: "" });
  const tenants = list.data?.pages.flatMap((page) => page.items) ?? [];
  return <AuthLayout title="Your businesses" footer={<Link to="/account" className={textLink}>Back to your account</Link>}>
    {list.error ? <BusinessError error={list.error} onRetry={() => { void list.refetch(); }} /> : <div className="space-y-6">
      {active.error && <BusinessError error={active.error} onRetry={() => { void active.refetch(); }} />}
      {active.data && <Link to={`/businesses/${active.data.tenant.id}`} className={`block ${textLink}`}>
        Active business · {active.data.tenant.name}
      </Link>}
      {list.isPending && <Notice>Loading your businesses…</Notice>}
      {!list.isPending && tenants.length === 0 && <p className="text-sm text-slate-300">You don’t have any businesses yet.</p>}
      {tenants.length > 0 && <ul aria-label="Available businesses" className="divide-y divide-slate-700">
        {tenants.map(({ tenant, role }) => <li key={tenant.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div>
            <p className="break-words font-semibold">{tenant.name}</p>
            <p className="text-sm text-slate-300">{tenant.verificationStatus === "VERIFIED" && <span className="mr-1 text-emerald-300">✓ Verified</span>}{statusNames[tenant.status]} · {roleNames[role]}</p>
          </div>
          <Button variant="outline" disabled={select.isPending || tenant.status === "SUSPENDED"}
            onClick={() => select.mutate(tenant.id)}
            aria-label={`${active.data?.tenant.id === tenant.id ? "Open" : "Select"} ${tenant.name}`}>
            {active.data?.tenant.id === tenant.id ? "Open" : "Select"}
          </Button>
        </li>)}
      </ul>}
      {list.hasNextPage && <Button variant="outline" disabled={list.isFetchingNextPage}
        onClick={() => { void list.fetchNextPage(); }}>Load more businesses</Button>}
      {select.error && <Notice error>{errorMessage(select.error)}</Notice>}
      <details className="rounded-lg border border-slate-700 px-4 py-3">
        <summary className="cursor-pointer font-semibold">Create a business</summary>
        <form className="mt-4 space-y-4" onSubmit={form.submit(async ({ name, contactEmail, contactPhone }) => {
          await tenantApi.create({ name, contactEmail: contactEmail || null, contactPhone: contactPhone || null });
          form.reset();
          await client.invalidateQueries({ queryKey: [...businessQuery, "list"] });
        })}>
          {form.error && <Notice error>{form.error}</Notice>}
          <AuthField label="Business name" autoComplete="organization" minLength={2} maxLength={160} required
            error={form.formState.errors.name?.message} field={form.register("name")} />
          <AuthField label="Contact email" autoComplete="email" type="email" maxLength={254}
            error={form.formState.errors.contactEmail?.message} field={form.register("contactEmail")} />
          <AuthField label="Contact phone" autoComplete="tel" type="tel" maxLength={24}
            error={form.formState.errors.contactPhone?.message} field={form.register("contactPhone")} />
          <Submit busy={form.formState.isSubmitting}>Create business</Submit>
        </form>
      </details>
    </div>}
  </AuthLayout>;
}
