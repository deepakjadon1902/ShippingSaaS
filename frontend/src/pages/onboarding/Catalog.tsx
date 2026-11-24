import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { capabilities, onboardingApi, type Capability, type Plan, type Provider } from "@/services/onboarding-api";
import { errorMessage } from "../auth/forms";
import { Card, date, Failure, Loading, More } from "./common";
import { PlanBillingEditor } from "../billing/AdminBilling";

const names: Record<Capability, string> = {
  TRACKING: "Tracking", SERVICEABILITY: "Serviceability", RATES: "Rate calculation", SHIPMENT_BOOKING: "Shipment booking",
  PICKUP: "Pickup scheduling", CANCELLATION: "Cancellation", LABEL_RETRIEVAL: "Label retrieval", WEBHOOKS: "Webhooks",
};

function PlanEditor({ current, refresh }: { current?: Plan; refresh: () => Promise<void> }) {
  const mutation = useMutation({
    mutationFn: (data: FormData) => onboardingApi.savePlan({
      name: String(data.get("name")), description: String(data.get("description")),
      proposedMonthlyPrice: String(data.get("price")), serviceLimit: Number(data.get("limit")), enabled: data.has("enabled"),
    }, current ? { id: current.id } : { code: String(data.get("code")) }),
    onSuccess: refresh,
  });
  function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); mutation.mutate(new FormData(event.currentTarget)); }
  return <form className="onboarding-form" onSubmit={save}>
    <div className="onboarding-fields">
      {!current && <label>Plan code<input name="code" required pattern="[a-z][a-z0-9\-]{1,31}" /></label>}
      <label>Plan name<input name="name" defaultValue={current?.name} required minLength={2} maxLength={80} /></label>
      <label>Proposed monthly price (INR)<input name="price" type="number" required min={0} max={99999999.99}
        step="0.01" defaultValue={current?.proposedMonthlyPrice} /></label>
      <label>Courier service limit<input name="limit" type="number" required min={1} max={25} defaultValue={current?.serviceLimit ?? 2} /></label>
      <label className="onboarding-full">Description<textarea name="description" required minLength={4} maxLength={220} defaultValue={current?.description} /></label>
      <label className="onboarding-checkbox"><input name="enabled" type="checkbox" defaultChecked={current?.enabled ?? false} /> Available for assignment</label>
    </div>
    {mutation.error && <p role="alert" className="portal-error">{errorMessage(mutation.error)}</p>}
    {mutation.isSuccess && <p role="status">Plan saved.</p>}
    <button className="shipping-button" disabled={mutation.isPending}>{current ? "Save plan" : "Create plan"}</button>
  </form>;
}

function PlanCard({ row, refresh }: { row: Plan; refresh: () => Promise<void> }) {
  const [billingOpen, setBillingOpen] = useState(false);
  return <Card title={row.name}>
    <p>{row.enabled ? "Available for assignment" : "Disabled"} · {row.serviceLimit} courier service slots</p>
    <details className="onboarding-version"><summary>Edit plan</summary><PlanEditor current={row} refresh={refresh} /></details>
    <details className="onboarding-version" onToggle={(event) => setBillingOpen(event.currentTarget.open)}>
      <summary>Billing terms</summary><PlanBillingEditor id={row.id} open={billingOpen} />
    </details>
  </Card>;
}

export function PlanCatalog() {
  const cache = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: ["platform", "plans", "catalog"], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => onboardingApi.plans(signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ["platform", "plans"] });
  if (query.error) return <Failure failure={query.error} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <Loading text="Loading plan configuration…" />;
  return <div className="onboarding-space">
    <p>Monthly amounts are proposals for internal onboarding. Changes affect future plan assignments.</p>
    {query.data.pages.flatMap((page) => page.items).map((row) => <PlanCard key={row.id} row={row} refresh={refresh} />)}
    <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
    <Card title="New plan"><details className="onboarding-version"><summary>Add plan</summary><PlanEditor refresh={refresh} /></details></Card>
  </div>;
}

function ProviderEditor({ current, refresh }: { current?: Provider; refresh: () => Promise<void> }) {
  const mutation = useMutation({
    mutationFn: (form: FormData) => onboardingApi.saveProvider({ name: String(form.get("name")), enabled: form.has("enabled") },
      current ? { id: current.id } : { code: String(form.get("code")) }),
    onSuccess: refresh,
  });
  return <form className="onboarding-form" onSubmit={(event) => {
    event.preventDefault();
    mutation.mutate(new FormData(event.currentTarget));
  }}>
    {!current && <label>Provider code<input name="code" required pattern="[a-z][a-z0-9\-]{1,31}" /></label>}
    <label>Provider name<input name="name" defaultValue={current?.name} required minLength={2} maxLength={80} /></label>
    <label className="onboarding-checkbox"><input name="enabled" type="checkbox" defaultChecked={current?.enabled} /> Enable for assignment</label>
    {mutation.error && <p role="alert" className="portal-error">{errorMessage(mutation.error)}</p>}
    {mutation.isSuccess && <p role="status">Provider saved.</p>}
    <button className="shipping-button" disabled={mutation.isPending}>{current ? "Save provider" : "Create provider"}</button>
  </form>;
}

function ProviderCard({ provider, refresh }: { provider: Provider; refresh: () => Promise<void> }) {
  const toggle = useMutation({
    mutationFn: ({ kind, enabled }: { kind: Capability; enabled: boolean }) => onboardingApi.setCapability(provider.id, kind, enabled),
    onSuccess: refresh,
  });
  return <Card title={provider.name}>
    <p><span className="shipping-tag">{provider.enabled ? "Enabled for assignment" : "Disabled"}</span></p>
    <details className="onboarding-version"><summary>Edit provider</summary><ProviderEditor current={provider} refresh={refresh} /></details>
    <details className="onboarding-version"><summary>Capabilities</summary>
      {toggle.error && <p role="alert" className="portal-error">{errorMessage(toggle.error)}</p>}
      <ul className="onboarding-list">
        {capabilities.map((kind) => {
          const capability = provider.capabilities.find((item) => item.kind === kind);
          const policyAllowed = provider.code !== "trackcourier" || kind === "TRACKING";
          return <li key={kind}>
            <strong>{names[kind]}</strong>
            <span>{capability ? `Verified ${date(capability.verifiedAt)} · ${capability.enabled ? "Enabled" : "Disabled"}` : "Unverified"}</span>
            {capability && (capability.enabled || (provider.enabled && policyAllowed)) &&
              <button className="shipping-button secondary" disabled={toggle.isPending}
                onClick={() => toggle.mutate({ kind, enabled: !capability.enabled })}>{capability.enabled ? "Disable" : "Enable"} {names[kind].toLowerCase()}</button>}
          </li>;
        })}
      </ul>
    </details>
  </Card>;
}

export function ProviderCatalog() {
  const cache = useQueryClient();
  const [creating, setCreating] = useState(false);
  const query = useInfiniteQuery({
    queryKey: ["platform", "providers", "catalog"], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => onboardingApi.providers(signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ["platform", "providers"] });
  if (query.error) return <Failure failure={query.error} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <Loading text="Loading courier catalog…" />;
  return <div className="onboarding-space">
    <p>Assignment eligibility and verified capability settings are managed independently.</p>
    <div className="onboarding-grid">
      {query.data.pages.flatMap((page) => page.items).map((provider) =>
        <ProviderCard key={provider.id} provider={provider} refresh={refresh} />)}
    </div>
    <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
    {creating ? <Card title="New courier provider"><ProviderEditor refresh={async () => { await refresh(); setCreating(false); }} /></Card>
      : <button className="shipping-button secondary" onClick={() => setCreating(true)}>Add provider</button>}
  </div>;
}
