import { useState, type FormEvent } from "react";
import { periods, type DashboardFilter } from "@/services/dashboard-api";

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
  const quickPeriods = ["today", "yesterday", "last7", "last30", "all"] as const;
  return <form className="dashboard-filters" onSubmit={apply}>
    <div className="dashboard-period-tabs" role="group" aria-label="Date range">
      {quickPeriods.map((value) => <button key={value} type="button" aria-pressed={period === value} onClick={() => {
        setPeriod(value); setError(""); change({ period: value });
      }}>{periods[value]}</button>)}
      <label className="dashboard-period-more"><span className="sr-only">More date ranges</span><select value={quickPeriods.includes(period as typeof quickPeriods[number]) ? "" : period} onChange={(event) => {
        const next = event.target.value as keyof typeof periods;
        setPeriod(next); setError("");
        if (next !== "custom") change({ period: next });
      }}><option value="" disabled>More</option>{Object.entries(periods).filter(([value]) => !quickPeriods.includes(value as typeof quickPeriods[number])).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
    </div>
    {period === "custom" && <>
      <label>Start date<input type="date" name="from" min="2000-01-01" max={today} required defaultValue={selected.period === "custom" ? selected.from : ""} /></label>
      <label>End date<input type="date" name="to" min="2000-01-01" max={today} required defaultValue={selected.period === "custom" ? selected.to : ""} /></label>
      <button className="shipping-button" type="submit">Apply dates</button>
    </>}
    {error && <p className="portal-error" role="alert">{error}</p>}
  </form>;
}
