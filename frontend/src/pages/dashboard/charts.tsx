import { useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardAnalytics, DashboardShipmentStatus } from "@/services/dashboard-api";
import { ShipmentCounts, countText, dayText, statusLabels } from "./metrics";

const volume = [
  { key: "orders", label: "Orders", color: "#237751" }, { key: "bookings", label: "Bookings", color: "#285b8c" },
  { key: "delivered", label: "Delivered", color: "#8b4a8c" },
] as const;
const operations = [
  { key: "exceptions", label: "Tracking exceptions", color: "#af4140" }, { key: "attempts", label: "Delivery attempts", color: "#986019" },
  { key: "rto", label: "Returns initiated", color: "#6e5196" },
] as const;

export function ShipmentTrends({ days }: { days: DashboardAnalytics["trends"] }) {
  const [operational, setOperational] = useState(false);
  const series = operational ? operations : volume;
  const any = days.some((row) => series.some(({ key }) => row[key] > 0));
  return <section className="portal-card dashboard-panel dashboard-trend" aria-labelledby="dashboard-trends-title">
    <div className="dashboard-section-head">
      <div><h2 id="dashboard-trends-title">Shipment trends</h2><p className="dashboard-note">Daily counts · IST</p></div>
      <div className="dashboard-segments" role="group" aria-label="Trend series">
        <button type="button" aria-pressed={!operational} onClick={() => setOperational(false)}>Volume</button>
        <button type="button" aria-pressed={operational} onClick={() => setOperational(true)}>Exceptions &amp; returns</button>
      </div>
    </div>
    {any ? <>
      <div className="dashboard-chart" role="group" aria-label={operational ? "Daily tracking exceptions and returns chart" : "Daily orders, bookings and deliveries chart"}>
        <ResponsiveContainer width="100%" height={245} minWidth={0}>
          <LineChart accessibilityLayer data={days} margin={{ top: 12, right: 13, bottom: 2, left: 0 }}>
            <CartesianGrid stroke="#e4ebe5" vertical={false} />
            <XAxis dataKey="day" tickFormatter={dayText} minTickGap={25} tick={{ fill: "#526257", fontSize: 12 }} tickLine={false} />
            <YAxis allowDecimals={false} width={41} tick={{ fill: "#526257", fontSize: 12 }} tickLine={false} axisLine={false} />
            <Tooltip labelFormatter={(date) => dayText(String(date))} />
            <Legend wrapperStyle={{ fontSize: 12, paddingTop: 10 }} />
            {series.map(({ key, label, color }) => <Line key={key} type="linear" dataKey={key} name={label} stroke={color}
              strokeWidth={2.5} dot={days.length <= 14} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="dashboard-chart-data"><summary>View daily counts</summary>
        <div className="portal-table-wrap" role="region" tabIndex={0} aria-label="Daily trend counts table">
          <table className="portal-table"><thead><tr><th scope="col">Date (IST)</th>{series.map(({ key, label }) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
            <tbody>{days.map((day) => <tr key={day.day}><th scope="row">{dayText(day.day)}</th>
              {series.map(({ key }) => <td key={key}>{countText(day[key])}</td>)}</tr>)}</tbody></table>
        </div>
      </details>
    </> : <p className="dashboard-chart-empty">No {operational ? "tracking exceptions, attempts or returns" : "orders, bookings or deliveries"} in this period.</p>}
    <p className="dashboard-note">{operational ? "Counts use dated tracking events, once per shipment, status and day." :
      "Orders and bookings use creation dates. Deliveries appear on their recorded delivery date."}</p>
  </section>;
}

const statusGroups: { name: string; keys: DashboardShipmentStatus[]; fill: string }[] = [
  { name: "Booked / pickup", keys: ["BOOKED", "PICKUP_SCHEDULED", "PICKED_UP"], fill: "#607c73" },
  { name: "In transit", keys: ["IN_TRANSIT"], fill: "#2b679d" },
  { name: "Out for delivery", keys: ["OUT_FOR_DELIVERY"], fill: "#267f8a" },
  { name: "Delivered", keys: ["DELIVERED"], fill: "#2a8053" },
  { name: "Attempts / exceptions", keys: ["DELIVERY_ATTEMPTED", "EXCEPTION"], fill: "#b06a22" },
  { name: "RTO", keys: ["RTO_INITIATED", "RTO_IN_TRANSIT", "RTO_DELIVERED"], fill: "#855d9a" },
  { name: "Cancelled / unknown", keys: ["CANCELLED", "UNKNOWN"], fill: "#697381" },
];

export function ShipmentDistribution({ data }: { data: DashboardAnalytics }) {
  const groups = statusGroups.map(({ name, keys, fill }) => ({ name, fill,
    value: keys.reduce((count, key) => count + data.shipments.byStatus[key], 0) })).filter((group) => group.value > 0);
  return <section className="portal-card dashboard-panel dashboard-distribution" aria-labelledby="dashboard-status-title">
    <div><h2 id="dashboard-status-title">Shipment status</h2><p className="dashboard-note">Current status of shipments booked in this period</p></div>
    {groups.length ? <div className="dashboard-donut" role="group" aria-label="Shipment status distribution chart">
      <ResponsiveContainer width="100%" height={170} minWidth={0}>
        <PieChart accessibilityLayer><Tooltip formatter={(value) => countText(Number(value))} />
          <Pie data={groups} dataKey="value" nameKey="name" innerRadius={48} outerRadius={77} paddingAngle={groups.length > 1 ? 2 : 0}
            stroke="none" isAnimationActive={false} />
        </PieChart>
      </ResponsiveContainer>
      <ul className="dashboard-distribution-legend" aria-label="Status groups">{groups.map((group) =>
        <li key={group.name}><span aria-hidden style={{ backgroundColor: group.fill }} />{group.name}<b>{countText(group.value)}</b></li>)}</ul>
    </div> : <p className="dashboard-note">No shipments booked in this period.</p>}
    <details className="dashboard-chart-data"><summary>View all {Object.keys(statusLabels).length} statuses</summary><ShipmentCounts data={data} /></details>
  </section>;
}
