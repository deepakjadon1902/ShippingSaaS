import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { ShipmentDistribution, ShipmentTrends } from "../src/pages/dashboard/charts";
import { CourierPerformance, DashboardMetrics, statusLabels } from "../src/pages/dashboard/metrics";
import type { DashboardAnalytics, DashboardShipmentStatus } from "../src/services/dashboard-api";

const byStatus = Object.fromEntries(Object.keys(statusLabels).map((status) => [status, 0])) as Record<DashboardShipmentStatus, number>;
const data: DashboardAnalytics = {
  window: { from: "2026-11-23", to: "2026-11-23", today: "2026-11-24", timeZone: "Asia/Kolkata", asOf: "2026-11-24T01:00:00.000Z" },
  orders: { total: 2, awaiting: 1, cancelled: 1, confirmed: 0, today: null, importRows: 0 },
  shipments: { total: 0, byStatus, attention: 0, stale: 0, failedLabels: 0, failedTracking: 0 },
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

test("courier table handles zero and nonzero denominators without inventing success", () => {
  const base = { id: "fixture", name: "Local courier", assigned: true, volume: 5, delivered: 0, exceptions: 0, resolved: 0 };
  const html = renderToStaticMarkup(<CourierPerformance couriers={[base, { ...base, id: "second", delivered: 2, resolved: 4 }]} truncated={false} />);
  assert.match(html, /No delivered or returned shipments/);
  assert.match(html, />50%</);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test("empty trend and distribution views provide readable empty states", () => {
  const html = renderToStaticMarkup(<MemoryRouter><ShipmentTrends days={data.trends} /><ShipmentDistribution data={data} /></MemoryRouter>);
  assert.match(html, /No orders, bookings or deliveries in this period/);
  assert.match(html, /No shipments booked in this period/);
  assert.match(html, /View all 13 statuses/);
});
