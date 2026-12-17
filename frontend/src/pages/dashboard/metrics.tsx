import { Link } from "react-router";
import { ArrowUpRight, ClipboardList, Package, ShieldAlert, Truck } from "lucide-react";
import type { ReactNode } from "react";
import type { DashboardAnalytics, DashboardShipmentStatus } from "@/services/dashboard-api";
import { statusLabels } from "@/domain/shipment-status";
export { statusLabels } from "@/domain/shipment-status";
const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
export const countText = (count: number) => number.format(count);
export const dayText = (day: string) => shortDate.format(new Date(`${day}T00:00:00Z`));
export const timestampText = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format;

function orderPath(from: string, to: string, extra: Record<string, string> = {}) {
  return `/app/orders?${new URLSearchParams({ from, to, zone: "Asia/Kolkata", ...extra })}`;
}
function shipmentsPath(from: string, to: string, extra: Record<string, string> = {}) {
  return `/app/shipments?${new URLSearchParams({ from, to, ...extra })}`;
}

function MetricLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link className="dashboard-metric-link" to={to}>{children}<ArrowUpRight size={13} aria-hidden /></Link>;
}

export function DashboardMetrics({ data }: { data: DashboardAnalytics }) {
  const { orders, shipments, operations, window: { from, to, today } } = data;
  const metrics = [
    { label: "Total orders", value: orders.total, icon: ClipboardList, color: "green", href: orderPath(from, to), note: "Created in this period" },
    { label: "Total shipments", value: shipments.total, icon: Package, color: "blue", href: shipmentsPath(from, to), note: "Booked in this period" },
    { label: "Delivered", value: shipments.byStatus.DELIVERED, icon: Truck, color: "green", href: shipmentsPath(from, to, { status: "DELIVERED" }),
      note: "Current status of shipments booked in this period" },
    { label: "Shipments needing attention", value: shipments.attention, icon: ShieldAlert, color: "amber", note: "Unique shipments with open issues" },
  ];
  return <>
    <dl className="dashboard-kpis">
      {metrics.map(({ label, value, color, icon: Icon, href, note }) => <div key={label} className="dashboard-kpi portal-card">
        <dt><span className={`dashboard-kpi-icon ${color}`}><Icon size={18} aria-hidden /></span>
          {href ? <MetricLink to={href}>{label}</MetricLink> : label}</dt>
        <dd>{countText(value)}</dd><dd className="dashboard-note">{note}</dd>
      </div>)}
    </dl>
    <div className="dashboard-metric-groups">
      <section className="portal-card dashboard-panel"><h2>Order pipeline</h2><dl className="dashboard-facts">
        <div><dt>{orders.today === null ? "Created today" : <MetricLink to={orderPath(today, today)}>Created today</MetricLink>}</dt>
          <dd>{orders.today === null ? <span title="Today is outside the selected period" aria-label="Today is outside the selected period">—</span> : countText(orders.today)}</dd></div>
        <div><dt><MetricLink to={orderPath(from, to, { awaitingShipment: "true" })}>Awaiting shipment</MetricLink></dt><dd>{countText(orders.awaiting)}</dd></div>
        <div><dt><MetricLink to={orderPath(from, to, { state: "CONFIRMED" })}>Confirmed</MetricLink></dt><dd>{countText(orders.confirmed)}</dd></div>
        <div><dt><MetricLink to={orderPath(from, to, { state: "CANCELLED" })}>Cancelled orders</MetricLink></dt><dd>{countText(orders.cancelled)}</dd></div>
        <div><dt>Import rows with issues</dt><dd>{countText(orders.importRows)}</dd></div>
      </dl></section>
      <section className="portal-card dashboard-panel"><h2>Operational health</h2><dl className="dashboard-facts">
        <div><dt title="Active shipments with no accepted dated tracking update in the last two hours">Stale tracking</dt><dd>{countText(shipments.stale)}</dd></div>
        <div><dt>Failed tracking sync</dt><dd>{countText(shipments.failedTracking)}</dd></div>
        <div><dt>Bookings to reconcile</dt><dd>{countText(operations.reconciliation)}</dd></div>
        <div><dt>Failed labels</dt><dd>{countText(shipments.failedLabels)}</dd></div>
        <div><dt title="Queued or running courier, tracking, label and order import work in the selected period">Pending operational jobs</dt><dd>{countText(operations.pendingJobs)}</dd></div>
      </dl></section>
    </div>
  </>;
}

export function CourierPerformance({ couriers, truncated }: { couriers: DashboardAnalytics["couriers"]; truncated: boolean }) {
  const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
  return <section className="portal-card dashboard-panel">
    <h2>Courier performance</h2>
    {couriers.length > 0 && <p className="dashboard-note dashboard-courier-scroll">Scroll the table to view delivery rates.</p>}
    {couriers.length ? <div className="portal-table-wrap dashboard-couriers" tabIndex={0} role="region" aria-label="Courier performance table">
      <table className="portal-table"><thead><tr><th scope="col">Courier</th><th scope="col">Booked</th><th scope="col">Delivered</th>
        <th scope="col">Exceptions</th><th scope="col">Resolved</th><th scope="col">Delivery rate</th></tr></thead>
        <tbody>{couriers.map((row) => <tr key={row.id}><th scope="row">{row.name}{!row.assigned && <small>Historical assignment</small>}</th>
          <td>{countText(row.volume)}</td><td>{countText(row.delivered)}</td><td>{countText(row.exceptions)}</td><td>{countText(row.resolved)}</td>
          <td>{row.resolved > 0 ? percent.format(row.delivered / row.resolved) : <span title="No delivered or returned shipments">—</span>}</td>
        </tr>)}</tbody></table>
    </div> : <p className="dashboard-note">No courier assignments or bookings in this period.</p>}
    <p className="dashboard-note">Delivery rate uses deliveries divided by delivered and returned-to-origin shipments. Current exceptions include delivery attempts and exceptions.</p>
    {truncated && <p className="dashboard-note">Showing up to 25 couriers.</p>}
  </section>;
}

export function ShipmentCounts({ data }: { data: DashboardAnalytics }) {
  return <dl className="dashboard-status-counts">
    {Object.entries(statusLabels).map(([key, label]) => {
      const count = data.shipments.byStatus[key as DashboardShipmentStatus];
      return <div key={key}><dt><MetricLink to={shipmentsPath(data.window.from, data.window.to, { status: key })}>{label}</MetricLink></dt>
        <dd>{countText(count)}</dd></div>;
    })}
  </dl>;
}
