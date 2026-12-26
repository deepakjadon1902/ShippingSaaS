import { Link } from "react-router";
import { ArrowUpRight, ClipboardList, Clock3, Package, RotateCcw, ShieldAlert, Truck, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { DashboardAnalytics, DashboardShipmentStatus } from "@/services/dashboard-api";
import { statusLabels } from "@/domain/shipment-status";
export { statusLabels } from "@/domain/shipment-status";
const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
export const countText = (count: number) => number.format(count);
export function tatText(hours: number | null) {
  if (hours === null) return "—";
  const rounded = Math.max(1, Math.round(hours));
  const days = Math.floor(rounded / 24);
  const remaining = rounded % 24;
  return days ? `${days}d ${remaining}h` : `${remaining}h`;
}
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
  const todayRow = data.trends.find((row) => row.day === today);
  type Metric = { label: string; value: number | string; icon: LucideIcon; color: string; href?: string; note: string };
  const metrics: Metric[] = [
    { label: "Total shipments", value: shipments.total, icon: Package, color: "blue", href: shipmentsPath(from, to), note: "Booked in this period" },
    { label: "Today's shipments", value: todayRow?.bookings ?? 0, icon: ClipboardList, color: "blue", href: shipmentsPath(today, today), note: "Booked today" },
    { label: "Delivered today", value: todayRow?.delivered ?? 0, icon: Truck, color: "green", href: shipmentsPath(today, today, { status: "DELIVERED" }), note: "Recorded as delivered today" },
    { label: "Delivered (total)", value: shipments.byStatus.DELIVERED, icon: Truck, color: "green", href: shipmentsPath(from, to, { status: "DELIVERED" }), note: "Current delivered status" },
    { label: "In transit", value: shipments.byStatus.IN_TRANSIT, icon: Truck, color: "blue", href: shipmentsPath(from, to, { status: "IN_TRANSIT" }), note: "Moving through the network" },
    { label: "Out for delivery", value: shipments.byStatus.OUT_FOR_DELIVERY, icon: Truck, color: "purple", href: shipmentsPath(from, to, { status: "OUT_FOR_DELIVERY" }), note: "With the delivery agent" },
    { label: "Ready to pick", value: orders.awaiting, icon: ClipboardList, color: "amber", href: orderPath(from, to, { awaitingShipment: "true" }), note: "Orders awaiting shipment" },
    { label: "Delayed", value: shipments.byStatus.EXCEPTION, icon: ShieldAlert, color: "amber", href: shipmentsPath(from, to, { status: "EXCEPTION" }), note: "Current exception status" },
    { label: "Failed / NDR", value: shipments.byStatus.DELIVERY_ATTEMPTED, icon: ShieldAlert, color: "red", href: shipmentsPath(from, to, { status: "DELIVERY_ATTEMPTED" }), note: "Delivery attempts recorded" },
    { label: "RTO initiated", value: shipments.byStatus.RTO_INITIATED, icon: RotateCcw, color: "purple", href: shipmentsPath(from, to, { status: "RTO_INITIATED" }), note: "Returns in progress" },
    { label: "RTO returned", value: shipments.byStatus.RTO_DELIVERED, icon: RotateCcw, color: "red", href: shipmentsPath(from, to, { status: "RTO_DELIVERED" }), note: "Returned to origin" },
    { label: "Average TAT", value: tatText(data.averageTatHours), icon: Clock3, color: "amber", note: "Average booked-to-delivered time" },
  ];
  return <>
    <dl className="dashboard-kpis dashboard-operations-kpis">
      {metrics.map(({ label, value, color, icon: Icon, href, note }) => <div key={label} className="dashboard-kpi portal-card">
        <dt><span className={`dashboard-kpi-icon ${color}`}><Icon size={18} aria-hidden /></span>
          {href ? <MetricLink to={href}>{label}</MetricLink> : label}</dt>
        <dd>{typeof value === "number" ? countText(value) : value}</dd><dd className="dashboard-note">{note}</dd>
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
