import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { ShipmentDistribution, ShipmentTrends } from "../src/pages/dashboard/charts";
import { CourierPerformance, DashboardMetrics, statusLabels, tatText } from "../src/pages/dashboard/metrics";
import { OperationsHeader, WorkspaceTabs } from "../src/pages/dashboard/dashboard-actions";
import type { DashboardAnalytics, DashboardShipmentStatus } from "../src/services/dashboard-api";

const byStatus = Object.fromEntries(Object.keys(statusLabels).map((status) => [status, 0])) as Record<DashboardShipmentStatus, number>;
const data: DashboardAnalytics = {
  window: { from: "2026-11-23", to: "2026-11-23", today: "2026-11-24", timeZone: "Asia/Kolkata", asOf: "2026-11-24T01:00:00.000Z" },
  orders: { total: 2, awaiting: 1, cancelled: 1, confirmed: 0, today: null, importRows: 0 },
  shipments: { total: 0, byStatus, attention: 0, stale: 0, failedLabels: 0, failedTracking: 0 },
  averageTatHours: null,
  operations: { reconciliation: 0, pendingJobs: 0 }, couriers: [], couriersTruncated: false,
  trends: [{ day: "2026-11-23", orders: 0, bookings: 0, delivered: 0, attempts: 0, exceptions: 0, rto: 0 }],
};

test("dashboard metric cards show scoped drill-down ranges and distinguish today outside the period", () => {
  const html = renderToStaticMarkup(<MemoryRouter><DashboardMetrics data={data} /></MemoryRouter>);
  assert.match(html, /Created today/);
  assert.match(html, /Today is outside the selected period/);
  assert.match(html, /zone=Asia%2FKolkata&amp;awaitingShipment=true/);
  assert.match(html, /\/app\/shipments\?from=2026-11-23&amp;to=2026-11-23/);
});

test("tenant operations cards expose the delivery workspace states without inventing TAT", () => {
  const html = renderToStaticMarkup(<MemoryRouter><DashboardMetrics data={{
    ...data,
    window: { ...data.window, from: "2026-11-23", to: "2026-11-24", today: "2026-11-24" },
    shipments: { ...data.shipments, total: 12, byStatus: { ...byStatus, IN_TRANSIT: 3, OUT_FOR_DELIVERY: 2, DELIVERED: 4, EXCEPTION: 1, RTO_INITIATED: 1, RTO_DELIVERED: 1 } },
    trends: [...data.trends, { day: "2026-11-24", orders: 2, bookings: 5, delivered: 2, attempts: 1, exceptions: 0, rto: 0 }],
  }} /></MemoryRouter>);
  for (const label of ["Total shipments", "Delivered today", "In transit", "Out for delivery", "Ready to pick", "Delayed", "Failed / NDR", "RTO initiated", "RTO returned", "Average TAT"]) {
    assert.match(html, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(html, /Today(?:&#x27;|')s shipments/);
  assert.match(html, />12</);
  assert.match(html, /Average booked-to-delivered time/);
  assert.match(html, /status=RTO_INITIATED/);
});

test("TAT formatting stays readable for empty, hourly, and multi-day values", () => {
  assert.equal(tatText(null), "—");
  assert.equal(tatText(8.4), "8h");
  assert.equal(tatText(104), "4d 8h");
});

test("tenant operations shortcuts point to real workspace routes", () => {
  const html = renderToStaticMarkup(<MemoryRouter><OperationsHeader refreshing={false} refresh={() => undefined} /><WorkspaceTabs today="2026-11-24" /></MemoryRouter>);
  assert.match(html, /Refresh operational data/);
  assert.match(html, /href="\/app\/labels"/);
  assert.match(html, /Create label/);
  assert.match(html, /from=2026-11-24&amp;to=2026-11-24&amp;status=DELIVERED/);
  assert.match(html, /Delayed parcels/);
  assert.match(html, /RTO hub/);
});

test("courier table handles zero and nonzero denominators without inventing success", () => {
  const base = { id: "fixture", name: "Local courier", assigned: true, volume: 5, delivered: 0, exceptions: 0, resolved: 0 };
  const html = renderToStaticMarkup(<CourierPerformance couriers={[base, { ...base, id: "second", delivered: 2, resolved: 4 }]} truncated={false} />);
  assert.match(html, /No delivered or returned shipments/);
  assert.match(html, />50%</);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test("empty trend and distribution views provide readable empty states", () => {
  const html = renderToStaticMarkup(<MemoryRouter><ShipmentTrends days={data.trends} /><ShipmentDistribution data={data} /></MemoryRouter>);
  assert.match(html, /No dispatches or deliveries in this period/);
  assert.match(html, /No shipments booked in this period/);
  assert.match(html, /View all 13 statuses/);
});
