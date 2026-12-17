import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import type { TenantContext } from "@/services/tenant-api";
import { statusLabels, shipmentStatuses } from "@/domain/shipment-status";
import { trackingApi, type Tracking, type TrackingJobFilter } from "@/services/tracking-api";
import { BillingRecords, label } from "../billing/Records";
import { Card, Failure, Loading } from "../onboarding/common";

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const formatTime = (date: string) => timestamp.format(new Date(date));
const trackingPath = (id: string) => `/app/tracking/${id}`;
const tenantKey = (tenant: string) => ["businesses", tenant, "tracking"];
const adminKey = ["platform", "tracking"];

function trackingMessage(row: Tracking) {
  switch (row.state) {
    case "UNVERIFIED": return "Provider tracking integration is unverified.";
    case "UNAVAILABLE": return "Tracking is unavailable for this shipment.";
    case "PENDING": return "Synchronization pending.";
    case "FAILED": return row.temporaryFailure ? "Temporary synchronization failure. Earlier updates are still available."
      : "Synchronization failed. Earlier updates are still available.";
    case "SUCCESS": return row.newEvents ? "Synchronization succeeded with new events." : "Synchronization succeeded with no new events.";
  }
}

export function TrackingList({ tenant }: { tenant: string }) {
  return <BillingRecords title="Tracked shipments" queryKey={tenantKey(tenant)}
    load={(signal, cursor) => trackingApi.list(tenant, signal, cursor)} render={(row) => <>
      <Link className="onboarding-link" to={trackingPath(row.id)}>{row.awb}</Link>
      <span>{row.provider} · {label(row.status)}</span><span>{trackingMessage(row)}</span>
      {row.stale && <span>Tracking updates are stale.</span>}
    </>} />;
}

export function TrackingDetail({ context }: { context: TenantContext }) {
  const tenant = context.tenant.id;
  const { shipmentId = "" } = useParams();
  const cache = useQueryClient();
  const detail = useQuery({ queryKey: [...tenantKey(tenant), shipmentId], gcTime: 0,
    queryFn: ({ signal }) => trackingApi.detail(tenant, shipmentId, signal),
    refetchInterval: (query) => query.state.data?.state === "PENDING" ? 15_000 : false });
  const mutation = useMutation({ mutationFn: () => trackingApi.refresh(tenant, shipmentId),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: tenantKey(tenant) }); } });
  if (detail.isPending) return <Loading text="Loading tracking details…" />;
  if (detail.error) return <Failure failure={detail.error} />;
  const row = detail.data;
  const stage = shipmentStatuses.safeParse(row.status);
  return <div className="onboarding-space">
    <Link className="onboarding-link" to="/app/tracking">Back to tracking</Link>
    <Link className="onboarding-link" to={`/app/shipments/${row.id}`}>View shipment details</Link>
    <Card title="Current tracking status">
      <dl className="onboarding-facts">
        <div><dt>Status</dt><dd><span className="shipping-tag">{stage.success ? statusLabels[stage.data] : label(row.status)}</span></dd></div>
        <div><dt>Courier</dt><dd>{row.provider}</dd></div>
        <div><dt>AWB</dt><dd>{row.awb}</dd></div>
        <div><dt>Provider reference</dt><dd>{row.providerRef}</dd></div>
        {row.statusAt && <div><dt>Status time</dt><dd>{formatTime(row.statusAt)}</dd></div>}
        <div><dt>Last successful sync</dt><dd>{row.lastSuccessAt ? formatTime(row.lastSuccessAt) : "Awaiting first sync"}</dd></div>
        {row.bookingState === "CANCELLED" && <div><dt>Booking state</dt><dd>Cancelled</dd></div>}
      </dl>
      <p role="status">{trackingMessage(row)}</p>
      {row.bookingState === "CANCELLED" && <p>Earlier courier events are retained below.</p>}
      {row.stale && <p>Tracking updates are stale.</p>}
      {row.canRefresh && context.permissions.includes("shipments.update") && <button className="shipping-button secondary"
        disabled={mutation.isPending} onClick={() => mutation.mutate()}>Request refresh</button>}
      {mutation.isSuccess && <p role="status">Refresh requested.</p>}
      {mutation.error && <Failure failure={mutation.error} />}
    </Card>
    <BillingRecords title="Tracking timeline" queryKey={[...tenantKey(tenant), shipmentId, "timeline", row.lastSuccessAt]}
      load={(signal, cursor) => trackingApi.events(tenant, shipmentId, signal, cursor)}
      render={(event) => <><strong>{label(event.status)}</strong><span>Courier code {event.code}</span>
        <span>{event.occurredAt ? formatTime(event.occurredAt) : event.providerDate ?? "Time unavailable"}</span>
        {event.futureDated && <span>Future-dated event. It has not advanced the shipment.</span>}
        {event.description && <span>{event.description}</span>}{event.location && <span>{event.location}</span>}
      </>} />
  </div>;
}

export function TrackingMonitoring() {
  const [filter, setFilter] = useState<TrackingJobFilter>("pending");
  const cache = useQueryClient();
  const summary = useQuery({ queryKey: adminKey, gcTime: 0, queryFn: ({ signal }) => trackingApi.monitoring(signal) });
  const action = useMutation({ mutationFn: async ({ id, retry }: { id: string; retry: boolean }) => {
    if (retry) await trackingApi.retry(id);
    else await trackingApi.reconcile(id);
  },
  onSuccess: () => { void cache.invalidateQueries({ queryKey: adminKey }); } });
  if (summary.isPending) return <Loading text="Loading tracking monitoring…" />;
  if (summary.error) return <Failure failure={summary.error} />;
  const data = summary.data;
  return <div className="onboarding-space">
    <Card title="Synchronization overview">
      <dl className="onboarding-facts">
        <div><dt>Environment</dt><dd>{label(data.environment)}</dd></div>
        <div><dt>Pending jobs</dt><dd>{data.pending}</dd></div>
        <div><dt>Failed jobs awaiting retry</dt><dd>{data.failed}</dd></div>
        <div><dt>Dead-letter jobs</dt><dd>{data.dead}</dd></div>
        <div><dt>Stale shipments</dt><dd>{data.stale}</dd></div>
      </dl>
    </Card>
    <Card title="Provider tracking capabilities">
      <ul className="onboarding-list">{data.providers.map((provider) => <li key={provider.id}>
        <strong>{provider.name}</strong><span>{label(provider.state)}</span>
        <span>Polling {provider.polling ? "verified" : "unverified"} · Webhooks {provider.webhooks ? "verified" : "unverified"}</span>
        <span>Last 24 hours · {provider.successful} successful · {provider.failed} failed · {provider.rateLimited} rate limited</span>
        <span>{provider.invalidWebhooks} webhook signature failures in this environment</span>
      </li>)}</ul>
      {!data.providers.length && <p>No courier providers are configured.</p>}
    </Card>
    {action.isSuccess && <p role="status">{action.variables?.retry ? "Retry queued." : "Tracking history reconciled."}</p>}
    {action.error && <Failure failure={action.error} />}
    <label className="onboarding-form">Tracking job state<select value={filter} onChange={(event) => setFilter(event.target.value as TrackingJobFilter)}>
      <option value="pending">Pending</option><option value="failed">Failed</option><option value="dead">Dead letter</option>
    </select></label>
    <BillingRecords title="Tracking jobs" queryKey={[...adminKey, "jobs", filter]}
      load={(signal, cursor) => trackingApi.jobs(signal, filter, cursor)} render={(job) => <>
        <strong>{label(job.kind)}</strong><span>{label(job.state)} · {job.attempts} attempts</span>
        <span>{job.id}</span><span>{formatTime(job.runAt)}</span>{job.lastError && <span>{label(job.lastError)}</span>}
        {job.state === "DEAD" && <button className="shipping-button secondary" disabled={action.isPending}
          onClick={() => action.mutate({ id: job.id, retry: true })}>Retry tracking job</button>}
      </>} />
    <BillingRecords title="Stale tracking" queryKey={[...adminKey, "stale"]}
      load={(signal, cursor) => trackingApi.stale(signal, cursor)} render={(row) => <>
        <strong>{row.shipment.awb}</strong><span>{row.shipment.tenant.name} · {row.shipment.provider.name} · {label(row.status)}</span>
        <span>{row.lastSuccessAt ? formatTime(row.lastSuccessAt) : "Awaiting first sync"}</span>
        <button className="shipping-button secondary" disabled={action.isPending}
          onClick={() => action.mutate({ id: row.id, retry: false })}>Reconcile history</button>
      </>} />
  </div>;
}
