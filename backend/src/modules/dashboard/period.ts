import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";

export const businessTimeZone = "Asia/Kolkata";
export const businessOffsetMinutes = 330;
const dayMs = 86_400_000;
const offsetMs = businessOffsetMinutes * 60_000;
export const maximumDashboardDays = 93;
export const dashboardPeriodQuery = z.strictObject({
  period: z.enum(["today", "yesterday", "last7", "last30", "thisMonth", "previousMonth", "all", "custom"]).default("last7"),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
});
type PeriodQuery = z.output<typeof dashboardPeriodQuery>;

const dayString = (day: number) => new Date(day).toISOString().slice(0, 10);
const midnight = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

export function calendarDay(value: Date) {
  return dayString(value.valueOf() + offsetMs);
}

export function dateWindow(from: string | undefined, to: string | undefined, inBusinessZone: boolean) {
  const offset = inBusinessZone ? offsetMs : 0;
  return {
    ...(from && { gte: new Date(midnight(from) - offset) }),
    ...(to && { lt: new Date(midnight(to) + dayMs - offset) }),
  };
}

export function dashboardPeriod(query: PeriodQuery, now = new Date()) {
  const today = calendarDay(now);
  const current = midnight(today);
  const first = midnight(`${today.slice(0, 7)}-01`);
  let start = current;
  let last = current;
  let trendStart = current;
  if (query.period !== "custom" && (query.from || query.to)) {
    throw new ApiError(422, "DASHBOARD_DATE_RANGE", "Choose Custom range to enter start and end dates.");
  }
  switch (query.period) {
    case "yesterday": start = last = current - dayMs; break;
    case "last7": start = current - 6 * dayMs; break;
    case "last30": start = current - 29 * dayMs; break;
    case "thisMonth": start = first; break;
    case "previousMonth":
      last = first - dayMs;
      start = midnight(`${dayString(last).slice(0, 7)}-01`);
      break;
    case "all":
      start = midnight("2000-01-01");
      // Keep the chart bounded to the rolling week while aggregate cards cover the full history.
      trendStart = current - 6 * dayMs;
      break;
    case "custom":
      start = query.from ? midnight(query.from) : NaN;
      last = query.to ? midnight(query.to) : NaN;
      if (!Number.isFinite(start) || !Number.isFinite(last) || start > last || last > current ||
        start < midnight("2000-01-01") || (last - start) / dayMs >= maximumDashboardDays) {
        throw new ApiError(422, "DASHBOARD_DATE_RANGE", `Choose a date range of up to ${maximumDashboardDays} days ending today or earlier.`);
      }
      break;
  }
  return {
    start: new Date(start - offsetMs), end: new Date(last + dayMs - offsetMs), now, today,
    from: dayString(start), to: dayString(last), timeZone: businessTimeZone,
    days: Array.from({ length: (last - (query.period === "all" ? trendStart : start)) / dayMs + 1 }, (_, index) =>
      dayString((query.period === "all" ? trendStart : start) + index * dayMs)),
  };
}

export type DashboardPeriod = ReturnType<typeof dashboardPeriod>;
