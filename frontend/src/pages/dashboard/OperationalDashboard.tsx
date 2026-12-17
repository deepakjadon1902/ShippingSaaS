import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, Clock3, RefreshCw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { dashboardApi, periods, type DashboardActivity, type DashboardActivityPage, type DashboardAttention, type DashboardFilter, type DashboardShipmentStatus } from "@/services/dashboard-api";
import type { TenantContext } from "@/services/tenant-api";
import { roleNames, statusNames } from "../business/shared";
import { PortalFailure } from "../portal/PortalShell";
import { isUnauthorized } from "../portal/guards";
import { ShipmentDistribution, ShipmentTrends } from "./charts";
import { CourierPerformance, DashboardMetrics, dayText, statusLabels, timestampText } from "./metrics";
import "./dashboard.css";

const refreshOptions = { staleTime: 0, gcTime: 0, retry: false, refetchInterval: 60_000 } as const;
const eventLabels: Record<string, string> = {
  ...statusLabels, ORDER_CREATED: "Order created", ORDER_IMPORTED: "Order imported", ORDER_DUPLICATED: "Order duplicated",
  ORDER_CANCELLED: "Order cancelled", SHIPMENT_BOOKED: "Shipment booked", LABEL_GENERATED: "Label generated",
};

function DashboardLoading({ label }: { label: string }) {
  return <div className="portal-card dashboard-skeleton" role="status" aria-label={label}><span /><span /><span /></div>;
}

export function DashboardDateFilter({ selected, change, today }: { selected: DashboardFilter; change: (value: DashboardFilter) => void; today?: string }) {
  const [period, setPeriod] = useState<keyof typeof periods>(selected.period);
  const [error, setError] = useState("");
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const from = String(fields.get("from") ?? "");
    const to = String(fields.get("to") ?? "");
    if (!from || !to || from > to || (today && to > today) || (Date.parse(to) - Date.parse(from)) / 86_400_000 >= 93) {
      setError("Choose up to 93 days through today, with an end date on or after the start date.");
      return;
    }
    setError("");
    change({ period: "custom", from, to });
  }
  return <form className="dashboard-filters" onSubmit={apply}>
    <label><span><CalendarDays size={15} aria-hidden /> Date range</span><select value={period} onChange={(event) => {
      const next = event.target.value as keyof typeof periods;
      setPeriod(next); setError("");
      if (next !== "custom") change({ period: next });
    }}>{Object.entries(periods).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
    {period === "custom" && <>
      <label>Start date<input type="date" name="from" min="2000-01-01" max={today} required defaultValue={selected.period === "custom" ? selected.from : ""} /></label>
      <label>End date<input type="date" name="to" min="2000-01-01" max={today} required defaultValue={selected.period === "custom" ? selected.to : ""} /></label>
      <button className="shipping-button" type="submit">Apply dates</button>
    </>}
    {error && <p className="portal-error" role="alert">{error}</p>}
  </form>;
}

function attentionDetails(item: DashboardAttention) {
  if (item.kind === "order") return { href: `/app/orders/${item.id}`, reasons: ["Awaiting shipment"] };
  if (item.kind === "booking") return { href: `/app/shipment-activity/${item.id}`, reasons: ["Booking needs reconciliation"] };
  const state = ["DELIVERY_ATTEMPTED", "EXCEPTION", "RTO_INITIATED", "RTO_IN_TRANSIT"].includes(item.status)
    ? statusLabels[item.status as DashboardShipmentStatus] : undefined;
  const reasons = [state, item.failed ? "Tracking sync failed" : undefined, item.stale ? "Stale tracking" : undefined,
    item.failedLabels > 0 ? "Label generation failed" : undefined].filter((value) => value !== undefined);
  return { href: item.failedLabels > 0 && !state && !item.failed && !item.stale ? `/app/labels?shipment=${item.id}` : `/app/tracking/${item.id}`, reasons };
}

export function AttentionList({ items }: { items: DashboardAttention[] }) {
  return items.length ? <ul className="dashboard-feed">
    {items.map((item) => {
      const { href, reasons } = attentionDetails(item);
      return <li key={`${item.kind}:${item.id}`}>
        <div><Link className="dashboard-feed-link" to={href}>{item.reference}<ArrowRight size={14} aria-hidden /></Link>
          <p className="dashboard-note">{reasons.join(" · ")}</p>
          {item.kind === "shipment" && item.failedLabels > 0 && !href.startsWith("/app/labels") &&
            <Link className="dashboard-note dashboard-feed-link" to={`/app/labels?shipment=${item.id}`}>View labels</Link>}</div>
        <time dateTime={item.at}>{timestampText(new Date(item.at))}</time>
      </li>;
    })}
  </ul> : <p className="dashboard-note">Nothing needs attention in this period.</p>;
}

function ActivityList({ items }: { items: DashboardActivity[] }) {
  const paths = { order: "/app/orders/", shipment: "/app/shipments/", tracking: "/app/tracking/", label: "/app/labels?shipment=" } as const;
  return items.length ? <ol className="dashboard-feed dashboard-activity">
    {items.map((item) => <li key={item.key}>
      <div><strong>{eventLabels[item.event] ?? "Tracking updated"}</strong>
        <Link className="dashboard-feed-link" to={`${paths[item.kind]}${item.id}`}>{item.reference}<ArrowRight size={13} aria-hidden /></Link></div>
      <time dateTime={item.at}>{timestampText(new Date(item.at))}</time>
    </li>)}
  </ol> : <p className="dashboard-note">No activity in this period.</p>;
}

export function OperationalDashboard({ context }: { context: TenantContext }) {
  const [filter, setFilter] = useState<DashboardFilter>({ period: "last7" });
  const { tenant, role } = context;
  const queryKey = ["businesses", "dashboard", tenant.id, filter] as const;
  const analytics = useQuery({ ...refreshOptions, queryKey: [...queryKey, "analytics"],
    queryFn: ({ signal }) => dashboardApi.analytics(tenant.id, filter, signal) });
  const attention = useQuery({ ...refreshOptions, queryKey: [...queryKey, "attention"],
    queryFn: ({ signal }) => dashboardApi.attention(tenant.id, filter, signal) });
  const activity = useInfiniteQuery({ ...refreshOptions, queryKey: [...queryKey, "activity"],
    initialPageParam: undefined as string | undefined, getNextPageParam: (page: DashboardActivityPage) => page.nextCursor ?? undefined,
    refetchInterval: (query) => (query.state.data?.pages.length ?? 0) < 2 ? 60_000 : false,
    queryFn: ({ signal, pageParam }) => dashboardApi.activity(tenant.id, filter, signal, pageParam) });
  if ([analytics.error, attention.error, activity.error].some(isUnauthorized)) return <Navigate to="/login" replace />;
  const data = analytics.data;
  const refreshing = analytics.isFetching || attention.isFetching || activity.isRefetching;
  function refresh() {
    void analytics.refetch(); void attention.refetch(); void activity.refetch();
  }
  return <div className="dashboard">
    <section className="portal-card dashboard-toolbar" aria-label="Dashboard filters">
      <div className="dashboard-section-head dashboard-business">
        <div><h2>{tenant.name}</h2><p className="dashboard-note">{statusNames[tenant.status]} · {roleNames[role]}</p></div>
        <button className="shipping-button secondary" type="button" onClick={refresh} disabled={refreshing}>
          <RefreshCw size={15} aria-hidden />{refreshing ? "Refreshing…" : "Refresh data"}</button>
      </div>
      <DashboardDateFilter selected={filter} change={setFilter} today={data?.window.today} />
      {data && <p className="dashboard-note dashboard-window"><span>{dayText(data.window.from)}{data.window.from !== data.window.to ? ` – ${dayText(data.window.to)}` : ""} · IST</span>
        <span><Clock3 size={14} aria-hidden /> Updated {timestampText(new Date(data.window.asOf))}</span></p>}
    </section>
    {analytics.error ? <PortalFailure error={analytics.error} retry={() => { void analytics.refetch(); }} /> : data ? <>
      <DashboardMetrics data={data} />
      <div className="dashboard-visuals"><ShipmentTrends days={data.trends} /><ShipmentDistribution data={data} /></div>
      <CourierPerformance couriers={data.couriers} truncated={data.couriersTruncated} />
    </> : <DashboardLoading label="Loading dashboard metrics" />}
    <div className="dashboard-feeds">
      <section className="portal-card dashboard-panel"><div><h2>Attention required</h2>
        <p className="dashboard-note">Priority shipments, bookings and orders in this period</p></div>
        {attention.error ? <PortalFailure error={attention.error} retry={() => { void attention.refetch(); }} /> : attention.data
          ? <AttentionList items={attention.data} /> : <DashboardLoading label="Loading attention items" />}
      </section>
      <section className="portal-card dashboard-panel"><h2>Recent activity</h2>
        {activity.error && !activity.data ? <PortalFailure error={activity.error} retry={() => { void activity.refetch(); }} /> : activity.data ? <>
          <ActivityList items={activity.data.pages.flatMap((page) => page.items)} />
          {activity.isFetchNextPageError && <p className="portal-error" role="alert">More activity could not be loaded. Try again.</p>}
          {activity.hasNextPage && <button type="button" className="shipping-button secondary" disabled={activity.isFetchingNextPage}
            onClick={() => { void activity.fetchNextPage(); }}>{activity.isFetchingNextPage ? "Loading…" : "Load more activity"}</button>}
        </> : <DashboardLoading label="Loading recent activity" />}
      </section>
    </div>
  </div>;
}
