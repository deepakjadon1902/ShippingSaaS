import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDay, dashboardPeriod, dateWindow } from "../src/modules/dashboard/period.js";

test("business midnight converts to half-open UTC intervals", () => {
  const before = new Date("2026-03-01T18:29:59.999Z");
  const at = new Date("2026-03-01T18:30:00.000Z");
  assert.equal(calendarDay(before), "2026-03-01");
  assert.equal(calendarDay(at), "2026-03-02");
  const period = dashboardPeriod({ period: "today" }, at);
  assert.equal(period.start.toISOString(), at.toISOString());
  assert.equal(period.end.toISOString(), "2026-03-02T18:30:00.000Z");
  assert.deepEqual(dateWindow(period.from, period.to, true), { gte: period.start, lt: period.end });
  assert.equal(dateWindow(period.from, period.to, false).gte!.toISOString(), "2026-03-02T00:00:00.000Z");
});

test("presets honor month, leap-year and inclusive last-N-day boundaries", () => {
  const stamp = new Date("2024-02-29T18:30:00.000Z");
  const parse = (period: "yesterday" | "last7" | "last30" | "thisMonth" | "previousMonth") => dashboardPeriod({ period }, stamp);
  assert.equal(parse("yesterday").from, "2024-02-29");
  assert.equal(parse("last7").from, "2024-02-24");
  assert.equal(parse("last7").days.length, 7);
  assert.equal(parse("last30").days.length, 30);
  assert.equal(parse("thisMonth").from, "2024-03-01");
  assert.equal(parse("previousMonth").from, "2024-02-01");
  assert.equal(parse("previousMonth").to, "2024-02-29");
});

test("all-time aggregates keep the trend series bounded to the rolling week", () => {
  const period = dashboardPeriod({ period: "all" }, new Date("2026-12-17T18:30:00.000Z"));
  assert.equal(period.from, "2000-01-01");
  assert.equal(period.to, "2026-12-18");
  assert.equal(period.days.length, 7);
  assert.equal(period.days.at(0), "2026-12-12");
});

test("custom calendar periods enforce both endpoints, order and maximum range", () => {
  const now = new Date("2026-11-24T07:00:00.000Z");
  assert.equal(dashboardPeriod({ period: "custom", from: "2026-08-24", to: "2026-11-24" }, now).days.length, 93);
  for (const params of [{ period: "custom" as const, from: "2026-08-23", to: "2026-11-24" },
    { period: "custom" as const, from: "2026-11-25", to: "2026-11-25" }, { period: "custom" as const, from: "2026-11-24" },
    { period: "custom" as const, from: "2026-11-24", to: "2026-11-23" }, { period: "today" as const, from: "2026-11-24" }]) {
    assert.throws(() => dashboardPeriod(params, now), { code: "DASHBOARD_DATE_RANGE" });
  }
});
