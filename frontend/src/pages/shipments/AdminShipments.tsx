import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { operationKind, operationState, shipmentsApi, type Environment } from "@/services/shipments-api";
import { errorMessage } from "../auth/forms";
import { BillingRecords, label } from "../billing/Records";
import { Card, date, Failure, Loading, More } from "../onboarding/common";

export function IntegrationCatalog() {
  const navigate = useNavigate();
  return <div className="onboarding-space">
    <BillingRecords title="Courier integration status" queryKey={["platform", "courier-integrations"]} load={shipmentsApi.adminProviders}
      render={(row) => <><strong>{row.name}</strong><span>{row.adapterVersion ? `Verified adapter ${row.adapterVersion}` : "Adapter unverified"}</span>
        {row.documentation && <a className="onboarding-link" href={row.documentation} target="_blank" rel="noreferrer">Official documentation</a>}
        {row.capabilities.length > 0 && <span>{row.capabilities.map((value) => `${label(value.kind)} · ${value.enabled ? "enabled" : "disabled"}`).join(", ")}</span>}</>} />
    <Card title="Business courier credentials"><form className="onboarding-form" onSubmit={(event) => {
      event.preventDefault();
      const id = String(new FormData(event.currentTarget).get("tenant")).trim();
      void navigate(`/admin/couriers/credentials/${encodeURIComponent(id)}`);
    }}><label>Business ID<input name="tenant" required pattern="[0-9a-fA-F\-]{36}" /></label><button className="shipping-button">View assigned courier credentials</button></form></Card>
  </div>;
}

function CredentialControl({ tenant, provider, environment, configured, save }: { tenant: string; provider: string; environment: Environment;
  configured: boolean; save: () => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);
  const [retiring, setRetiring] = useState(false);
  const [failure, setFailure] = useState("");
  const mutation = useMutation({ gcTime: 0, mutationFn: async (input: FormData | undefined) => {
    if (!input) return shipmentsApi.retire(tenant, provider, environment);
    let credentials: Record<string, string>;
    try { credentials = JSON.parse(String(input.get("credentials"))) as Record<string, string>; } catch { throw new Error("Enter the provider credential object as valid JSON."); }
    await shipmentsApi.configure(tenant, provider, { environment, pickupPin: String(input.get("pickupPin")), credentials });
  } });
  async function apply(input?: FormData) {
    setFailure("");
    try {
      await mutation.mutateAsync(input);
      setRetiring(false);
      await save();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      form.current?.reset();
      mutation.reset();
    }
  }
  return <>
    <details className="onboarding-version"><summary>{configured ? "Rotate credential" : "Configure credential"}</summary>
      <form ref={form} className="onboarding-form" onSubmit={(event) => {
        event.preventDefault();
        void apply(new FormData(event.currentTarget));
      }}>
        <label>Registered pickup PIN<input name="pickupPin" required pattern="[1-9][0-9]{5}" autoComplete="off" /></label>
        <label>Provider credentials as JSON<textarea name="credentials" required maxLength={8000} rows={4} autoComplete="off" spellCheck={false} /></label>
        <button className="shipping-button" disabled={mutation.isPending}>Save encrypted credential</button>
      </form>
    </details>
    {configured && (retiring ? <div className="onboarding-controls">
      <button className="shipping-button" disabled={mutation.isPending} onClick={() => { void apply(); }}>Confirm deactivation</button>
      <button className="shipping-button secondary" onClick={() => setRetiring(false)}>Go back</button>
    </div> : <button className="shipping-button secondary" onClick={() => setRetiring(true)}>Deactivate credential</button>)}
    {failure && <p className="portal-error" role="alert">{failure}</p>}
  </>;
}

export function CredentialDirectory() {
  const { tenantId = "" } = useParams();
  const cache = useQueryClient();
  const key = ["platform", "courier-credentials", tenantId];
  const query = useInfiniteQuery({ queryKey: key, gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => shipmentsApi.adminCredentials(tenantId, signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined });
  if (query.error) return <Failure failure={query.error} />;
  if (query.isPending) return <Loading text="Loading courier credential status…" />;
  const first = query.data.pages[0];
  const rows = query.data.pages.flatMap((page) => page.items);
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  return <div className="onboarding-space">
    <Link to="/admin/couriers" className="onboarding-link">Back to courier providers</Link>
    <p>{first ? label(first.environment) : ""} {first?.vaultAvailable ? "" : "· Encryption unavailable"}</p>
    {!rows.length && <p>No courier assignments found for this business.</p>}
    {rows.map((row) => <Card title={row.name} key={row.id}>
      <p>{row.assigned ? "Assigned" : "Assignment inactive"} · {row.adapterVersion ? `Adapter ${row.adapterVersion}` : "Adapter unverified"}</p>
      <p>{row.credential ? "Credential configured" : "Credential unavailable"}</p>
      {row.credential?.checkedAt && <p>{label(row.credential.healthCode ?? "Unknown")} · {date(row.credential.checkedAt)}</p>}
      {first?.vaultAvailable && row.adapterVersion && row.assigned && row.enabled &&
        <CredentialControl tenant={tenantId} provider={row.id} environment={first.environment} configured={!!row.credential} save={refresh} />}
    </Card>)}
    <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
  </div>;
}

export function ShipmentMonitoring() {
  const cache = useQueryClient();
  const [filters, setFilters] = useState({ kind: "", state: "" });
  const retry = useMutation({ mutationFn: shipmentsApi.reconcile,
    onSuccess: () => cache.invalidateQueries({ queryKey: ["platform", "courier-operations"] }) });
  return <div className="onboarding-space">
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      setFilters({ kind: String(fields.get("kind")), state: String(fields.get("state")) });
    }}>
      <label>Operation type<select name="kind"><option value="">All operations</option>{operationKind.options.map((kind) => <option key={kind} value={kind}>{label(kind)}</option>)}</select></label>
      <label>Operation status<select name="state"><option value="">All statuses</option>{operationState.options.map((state) => <option key={state} value={state}>{label(state)}</option>)}</select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    {retry.error && <p className="portal-error" role="alert">{errorMessage(retry.error)}</p>}
    {retry.isSuccess && <p role="status">Reconciliation lookup queued.</p>}
    <BillingRecords title="Courier operation monitoring" queryKey={["platform", "courier-operations", filters]}
      load={(signal, cursor) => shipmentsApi.adminOperations(signal, cursor, filters)} render={(row) => <>
        <strong>{row.tenant.name} · {row.credential.assignment.provider.name}</strong>
        <span>{label(row.kind)} · {label(row.state)} {row.code && `· ${label(row.code)}`}</span><span>{date(row.createdAt)} · Request {row.requestId}</span>
        {row.jobState === "DEAD" && <span>Background job needs review {row.jobError && `· ${label(row.jobError)}`}</span>}
        {["UNCERTAIN", "PENDING", "DISPATCHING"].includes(row.state) && <button disabled={retry.isPending} className="shipping-button secondary"
          onClick={() => retry.mutate(row.id)}>Queue reconciliation lookup</button>}
      </>} />
  </div>;
}
