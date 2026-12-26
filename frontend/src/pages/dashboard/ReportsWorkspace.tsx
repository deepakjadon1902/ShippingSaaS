import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { useState } from "react";
import { dashboardApi, type DashboardFilter } from "@/services/dashboard-api";
import type { TenantContext } from "@/services/tenant-api";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure } from "../portal/PortalShell";
import { ShipmentDistribution, ShipmentTrends } from "./charts";
import { CourierPerformance, countText, dayText, tatText } from "./metrics";
import { DashboardDateFilter } from "./dashboard-filters";
import "./dashboard.css";

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function exportReport(data: Awaited<ReturnType<typeof dashboardApi.analytics>>) {
  const rows = [
    ["Date", "Orders", "Dispatches", "Deliveries", "Exceptions", "Delivery attempts", "RTO initiated"],
    ...data.trends.map((row) => [row.day, row.orders, row.bookings, row.delivered, row.exceptions, row.attempts, row.rto]),
  ];
  const blob = new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `brajmart-operational-report-${data.window.from}-to-${data.window.to}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function ReportsWorkspace({ context }: { context: TenantContext }) {
  const [filter, setFilter] = useState<DashboardFilter>({ period: "all" });
  const report = useQuery({
    queryKey: ["businesses", "reports", context.tenant.id, filter],
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => dashboardApi.analytics(context.tenant.id, filter, signal),
  });
  if (isUnauthorized(report.error)) return <Navigate to="/login" replace />;
  if (report.error) return <PortalFailure error={report.error} retry={() => { void report.refetch(); }} />;
  if (report.isPending) return <div className="portal-card dashboard-skeleton" role="status" aria-label="Loading reports"><span /><span /><span /></div>;
  const data = report.data;
  const delivered = data.shipments.byStatus.DELIVERED;
  const exceptionCount = data.shipments.byStatus.EXCEPTION + data.shipments.byStatus.DELIVERY_ATTEMPTED;
  return <div className="dashboard reports-workspace">
    <section className="portal-card dashboard-toolbar" aria-label="Report filters">
      <div className="dashboard-section-head">
        <div><p className="dashboard-eyebrow">Reports &amp; Analytics</p><h2>Daily operational reports</h2>
          <p className="dashboard-note">Review dispatch volume, delivery outcomes, exceptions, returns, and courier performance for the selected window.</p></div>
        <div className="dashboard-report-actions"><p className="dashboard-note">{dayText(data.window.from)}{data.window.from !== data.window.to ? ` – ${dayText(data.window.to)}` : ""} · IST</p>
          <button className="shipping-button secondary" type="button" onClick={() => exportReport(data)}>Export CSV</button></div>
      </div>
      <DashboardDateFilter selected={filter} change={setFilter} today={data.window.today} />
    </section>
    <dl className="dashboard-kpis dashboard-report-kpis">
      <div className="dashboard-kpi portal-card"><dt>Orders created</dt><dd>{countText(data.orders.total)}</dd><dd className="dashboard-note">In the selected window</dd></div>
      <div className="dashboard-kpi portal-card"><dt>Shipments booked</dt><dd>{countText(data.shipments.total)}</dd><dd className="dashboard-note">In the selected window</dd></div>
      <div className="dashboard-kpi portal-card"><dt>Delivered</dt><dd>{countText(delivered)}</dd><dd className="dashboard-note">Current delivered status</dd></div>
      <div className="dashboard-kpi portal-card"><dt>Exceptions / NDR</dt><dd>{countText(exceptionCount)}</dd><dd className="dashboard-note">Current exception statuses</dd></div>
      <div className="dashboard-kpi portal-card"><dt>Average TAT</dt><dd>{tatText(data.averageTatHours)}</dd><dd className="dashboard-note">Booked to delivered</dd></div>
    </dl>
    <div className="dashboard-visuals"><ShipmentTrends days={data.trends} /><ShipmentDistribution data={data} /></div>
    <CourierPerformance couriers={data.couriers} truncated={data.couriersTruncated} />
  </div>;
}
