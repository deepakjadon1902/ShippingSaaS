import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { billingApi, jobStates, paymentStates, subscriptionStates, type BillingPlan } from "@/services/billing-api";
import { errorMessage } from "../auth/forms";
import { Card, date, Failure, Loading } from "../onboarding/common";
import { BillingRecords, InvoiceHistory, label, money, SubscriptionDetails, SubscriptionHistory } from "./Records";

function BillingSearch({ states, change }: { states: readonly string[]; change: (value: { q: string; state: string }) => void }) {
  return <form className="portal-card onboarding-filter" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    change({ q: String(data.get("q")).trim(), state: String(data.get("state")) });
  }}>
    <label>Business name<input name="q" type="search" maxLength={120} /></label>
    <label>Status<select name="state"><option value="">All statuses</option>
      {states.map((state) => <option value={state} key={state}>{label(state)}</option>)}
    </select></label>
    <button className="shipping-button">Apply filters</button>
  </form>;
}

export function SubscriptionDirectory() {
  const [filters, setFilters] = useState({ q: "", state: "" });
  return <div className="onboarding-space">
    <BillingSearch states={subscriptionStates.options} change={setFilters} />
    <BillingRecords title="Business subscriptions" queryKey={["platform", "billing", "subscriptions", filters]}
      load={async (signal, cursor) => {
        const page = await billingApi.subscriptions(signal, cursor, filters);
        return { ...page, items: page.items.map((row) => ({ ...row, id: row.tenant.id })) };
      }} render={(row) => <>
        <Link to={`/admin/subscriptions/${row.tenant.id}`} className="onboarding-link">{row.tenant.name}</Link>
        <span>{label(row.state)}</span><span>{row.periodEnd ? `Renews ${date(row.periodEnd)}` : "Awaiting first payment"}</span>
      </>} />
  </div>;
}

export function AdminSubscription() {
  const { tenantId = "" } = useParams();
  const cache = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const query = useQuery({ queryKey: ["platform", "billing", "subscriptions", tenantId], gcTime: 0,
    queryFn: ({ signal }) => billingApi.adminSummary(tenantId, signal) });
  const hold = useMutation({ mutationFn: (state: boolean) => billingApi.hold(tenantId, state), onSuccess: async () => {
    setConfirm(false);
    await cache.invalidateQueries({ queryKey: ["platform", "billing"] });
  } });
  if (query.error) return <Failure failure={query.error} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <Loading text="Loading subscription details…" />;
  const subscription = query.data.subscription;
  const isHeld = subscription?.hold === "ADMIN";
  const action = isHeld ? "Remove administrative hold" : "Suspend subscription";
  return <div className="onboarding-space">
    <Link to="/admin/subscriptions" className="onboarding-link">Back to subscriptions</Link>
    <Card title={query.data.tenant.name}>
      <p>Business status {label(query.data.tenant.status)}</p>
      {query.data.pending && <p>Open checkout {label(query.data.pending.state)} · {money(query.data.pending.amount)}</p>}
      {query.data.needsReview && <p className="onboarding-note">The latest checkout needs review against the provider records.</p>}
      {subscription?.hold === "REFUND" ? <p>This subscription is suspended after a full refund.</p> : confirm ? <div className="onboarding-controls">
        <button className="shipping-button" disabled={hold.isPending} onClick={() => hold.mutate(!isHeld)}>Confirm {action.toLowerCase()}</button>
        <button className="shipping-button secondary" onClick={() => setConfirm(false)}>Cancel</button>
      </div> : <button className="shipping-button secondary" onClick={() => setConfirm(true)}>{action}</button>}
      {hold.error && <p role="alert" className="portal-error">{errorMessage(hold.error)}</p>}
    </Card>
    <SubscriptionDetails detail={query.data} />
    <InvoiceHistory id={tenantId} admin />
    <SubscriptionHistory id={tenantId} admin />
  </div>;
}

export function AdminPayments() {
  const [filters, setFilters] = useState({ q: "", state: "" });
  return <div className="onboarding-space">
    <BillingSearch states={paymentStates.options} change={setFilters} />
    <BillingRecords title="Verified payment history" queryKey={["platform", "billing", "payments", filters]}
      load={(signal, cursor) => billingApi.payments(signal, cursor, filters)}
      render={(row) => <><Link className="onboarding-link" to={`/admin/subscriptions/${row.checkout.tenantId}`}>{row.checkout.subscription.tenant.name}</Link>
        <span>{row.checkout.planName}</span>
        <span>{money(row.checkout.amount)} · {label(row.state)}</span><span>{date(row.createdAt)}</span>
        {row.refundedAmount > 0 && <span>Refunded {money(row.refundedAmount)}</span>}</>} />
  </div>;
}

export function BillingJobs() {
  const cache = useQueryClient();
  const [filters, setFilters] = useState({ state: "DEAD", kind: "" });
  const retry = useMutation({ mutationFn: billingApi.retry, onSuccess: () => cache.invalidateQueries({ queryKey: ["platform", "billing", "jobs"] }) });
  return <div className="onboarding-space">
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilters({ state: String(data.get("state")), kind: String(data.get("kind")) });
    }}>
      <label>Job status<select name="state" defaultValue="DEAD"><option value="">All statuses</option>
        {jobStates.options.map((state) => <option key={state} value={state}>{state === "DEAD" ? "Needs review" : label(state)}</option>)}
      </select></label>
      <label>Job type<select name="kind"><option value="">All job types</option><option value="CHECKOUT">Payment reconciliation</option>
        <option value="WEBHOOK">Webhook</option><option value="LIFECYCLE">Subscription lifecycle</option></select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    {retry.error && <p role="alert" className="portal-error">{errorMessage(retry.error)}</p>}
    {retry.isSuccess && <p role="status">Reconciliation queued.</p>}
    <BillingRecords title="Billing jobs" queryKey={["platform", "billing", "jobs", filters]} load={(signal, cursor) => billingApi.jobs(signal, cursor, filters)}
      render={(row) => <><strong>{label(row.kind)}</strong><span>{row.state === "DEAD" ? "Needs review" : label(row.state)} · {row.attempts} attempts</span>
        <span>{row.subjectId}</span><span>{date(row.runAt)}</span>{row.lastError && <span>{label(row.lastError)}</span>}
        {(row.state === "DEAD" || (row.kind === "CHECKOUT" && row.state !== "RUNNING")) &&
          <button className="shipping-button secondary" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>Queue reconciliation</button>}</>} />
    <BillingRecords title="Webhook deliveries" queryKey={["platform", "billing", "webhooks"]} load={billingApi.webhooks}
      render={(row) => <><strong>{row.kind}</strong><span>{row.id}</span><span>{date(row.receivedAt)}</span>
        <span>{row.outcome ? label(row.outcome) : row.jobState === "DEAD" ? "Needs review" : "Awaiting processing"}</span>
        {row.lastError && <span>{label(row.lastError)}</span>}</>} />
  </div>;
}

export function PlanBillingEditor({ id, open }: { id: string; open: boolean }) {
  const query = useQuery({ queryKey: ["platform", "plans", id, "billing"], queryFn: ({ signal }) => billingApi.adminPlan(id, signal), enabled: open, gcTime: 0 });
  const mutation = useMutation({ mutationFn: (data: Parameters<typeof billingApi.configurePlan>[1]) => billingApi.configurePlan(id, data),
    onSuccess: async () => { await query.refetch(); } });
  if (!open) return null;
  if (query.error) return <Failure failure={query.error} retry={() => { void query.refetch(); }} />;
  if (query.isPending) return <Loading text="Loading billing terms…" />;
  return <PlanTerms plan={query.data} submit={mutation.mutate} pending={mutation.isPending} saved={mutation.isSuccess} error={mutation.error} />;
}

function PlanTerms({ plan, submit, pending, saved, error }: { plan: BillingPlan; submit: (input: Parameters<typeof billingApi.configurePlan>[1]) => void;
  pending: boolean; saved: boolean; error: Error | null }) {
  return <form key={plan.billingRevision} className="onboarding-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const number = (name: string) => String(form.get(name)).trim() ? Number(form.get(name)) : null;
    const paise = (name: string) => { const value = number(name); return value === null ? null : Math.round(value * 100); };
    submit({ billingEnabled: form.has("billingEnabled"), monthlyAmount: paise("monthly"), annualAmount: paise("annual"),
      threeMonthAmount: paise("threeMonth"), sixMonthAmount: paise("sixMonth"),
      taxBasisPoints: number("tax"), graceDays: Number(form.get("grace")), billingRevision: plan.billingRevision,
      billingFeatures: String(form.get("features")).split("\n").map((entry) => entry.trim()).filter(Boolean) });
  }}>
    <p>Enter approved INR amounts. Changes apply to future checkouts.</p>
    <div className="onboarding-fields">
      <label>Monthly price (INR)<input name="monthly" type="number" min={1} max={10_000_000} step="0.01" defaultValue={plan.monthlyAmount === null ? "" : plan.monthlyAmount / 100} /></label>
      <label>3-month price (INR)<input name="threeMonth" type="number" min={1} max={10_000_000} step="0.01" defaultValue={plan.threeMonthAmount === null ? "" : plan.threeMonthAmount / 100} /></label>
      <label>6-month price (INR)<input name="sixMonth" type="number" min={1} max={10_000_000} step="0.01" defaultValue={plan.sixMonthAmount === null ? "" : plan.sixMonthAmount / 100} /></label>
      <label>Annual price (INR)<input name="annual" type="number" min={1} max={10_000_000} step="0.01" defaultValue={plan.annualAmount === null ? "" : plan.annualAmount / 100} /></label>
      <label>Grace period (days)<input name="grace" type="number" required min={0} max={30} defaultValue={plan.graceDays} /></label>
      <label>Included tax (basis points)<input name="tax" type="number" min={0} max={10_000} defaultValue={plan.taxBasisPoints ?? ""} /></label>
      <label className="onboarding-full">Features, one per line<textarea name="features" rows={3} maxLength={2019} defaultValue={plan.billingFeatures?.join("\n")} /></label>
      <label className="onboarding-checkbox"><input name="billingEnabled" type="checkbox" defaultChecked={plan.billingEnabled} /> Enable checkout</label>
    </div>
    {error && <p role="alert" className="portal-error">{errorMessage(error)}</p>}
    {saved && <p role="status">Billing terms saved.</p>}
    <button className="shipping-button" disabled={pending}>Save billing terms</button>
  </form>;
}
