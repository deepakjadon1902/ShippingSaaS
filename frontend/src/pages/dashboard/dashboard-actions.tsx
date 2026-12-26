import { RefreshCw } from "lucide-react";
import { Link, NavLink } from "react-router";
import { countText } from "./metrics";

export function OperationsHeader({ refreshing, refresh }: { refreshing: boolean; refresh: () => void }) {
  return <section className="dashboard-operations-head">
    <div><p className="dashboard-eyebrow">Delivery Operations</p>
      <h2>Operational overview</h2>
      <p className="dashboard-note">Real-time multi-courier tracking, route progression, delay detection, and delivery metrics.</p></div>
    <div className="dashboard-actions">
      <button type="button" className="shipping-button secondary" onClick={refresh} disabled={refreshing} title="Reload the latest operational data">
        <RefreshCw size={15} aria-hidden />{refreshing ? "Refreshing…" : "Refresh operational data"}</button>
      <Link className="shipping-button secondary" to="/app/labels">Print labels</Link>
      <Link className="shipping-button" to="/app/labels">Create label</Link>
    </div>
  </section>;
}

export function WorkspaceTabs({ today, counts }: { today?: string; counts?: { all: number; today: number; delayed: number; rto: number } }) {
  const todayQuery = today ? `?from=${today}&to=${today}&status=DELIVERED` : "?status=DELIVERED";
  const tabs = [
    ["Overview & matrix", "/app", undefined], ["All shipments", "/app/shipments", counts?.all], ["Today's deliveries", `/app/shipments${todayQuery}`, counts?.today],
    ["Delayed parcels", "/app/shipments?status=EXCEPTION", counts?.delayed], ["RTO hub", "/app/shipments?status=RTO_INITIATED", counts?.rto], ["Daily reports", "/app/reports", undefined],
  ] as const;
  return <nav className="dashboard-workspace-tabs" aria-label="Delivery operations views">
    {tabs.map(([label, to, count], index) => <NavLink key={label} end={index === 0} to={to}>{label}{count !== undefined && <span className="dashboard-tab-count">{countText(count)}</span>}</NavLink>)}
  </nav>;
}
