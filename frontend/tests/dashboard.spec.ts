import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const fixture = (action: "prepare" | "cleanup", id: string) => promisify(execFile)(process.execPath,
  ["node_modules/tsx/dist/cli.mjs", "tests/dashboard-browser-fixture.ts", action, id], { cwd: backend, timeout: 50_000 });

test("merchant dashboard filters persisted counts, shows charts and activity, and keeps tenant data isolated after a retry", async ({ page }, info) => {
  test.skip(!process.env.TEST_DATABASE_URL, "A migrated local test database is required.");
  test.setTimeout(140_000);
  const run = randomUUID();
  try {
    const { stdout } = await fixture("prepare", run);
    const data = JSON.parse(stdout) as { active: string; empty: string; from: string; orderId: string };
    await page.goto(`${browserOrigins.built}/login`);
    await page.getByLabel("Email address").fill(`dashboard-${run}@example.test`);
    await page.getByLabel("Password", { exact: true }).fill("Isolated dashboard browser fixture password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("link", { name: "Open workspace" }).click();
    const switcher = page.getByLabel("Business", { exact: true });
    await switcher.selectOption(data.active);
    await expect(page.getByRole("heading", { name: "Dashboard North Fixture" })).toBeVisible();
    const period = page.getByLabel("Date range");
    await period.selectOption("yesterday");
    const card = (name: string) => page.getByRole("link", { name, exact: true }).locator("../..").locator("dd").first();
    await expect(card("Total orders")).toHaveText("16");
    await expect(card("Total shipments")).toHaveText("13");
    await expect(page.getByRole("group", { name: "Daily orders, bookings and deliveries chart" }).locator("svg.recharts-surface").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Shipment status distribution chart" }).locator("svg.recharts-surface").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("dashboard-desktop.png"), fullPage: true });
    await page.getByRole("button", { name: "Exceptions & returns" }).click();
    await expect(page.getByRole("button", { name: "Exceptions & returns" })).toHaveAttribute("aria-pressed", "true");
    await page.getByText("View daily counts", { exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Tracking exceptions" })).toBeVisible();
    await page.getByText("View all 13 statuses", { exact: true }).click();
    await expect(page.getByText("RTO in transit", { exact: true }).first()).toBeVisible();
    const couriers = page.getByRole("region", { name: "Courier performance table" });
    await expect(couriers.getByText("50%", { exact: true })).toBeVisible();
    await expect(couriers.getByRole("row", { name: /Idle Courier/ }).getByText("—")).toBeVisible();
    await page.getByRole("button", { name: "Load more activity" }).click();
    await expect(page.getByText("Shipment booked", { exact: true }).first()).toBeVisible();

    await period.selectOption("today");
    await expect(card("Total shipments")).toHaveText("0");
    await expect(page.getByText("No shipments booked in this period.")).toBeVisible();
    await period.selectOption("custom");
    await page.getByLabel("Start date").fill(data.from);
    await page.getByLabel("End date").fill(data.from);
    await page.getByRole("button", { name: "Apply dates" }).click();
    await expect(card("Total shipments")).toHaveText("13");

    const analytics = "**/dashboard/analytics?*";
    await page.route(analytics, (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: "Refresh data" }).click();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(card("Total shipments")).toHaveText("13");

    const attention = page.locator("section").filter({ has: page.getByRole("heading", { name: "Attention required" }) });
    await attention.getByRole("link", { name: /AWAITING/ }).click();
    await expect(page).toHaveURL(new RegExp(`/app/orders/${data.orderId}$`));
    await page.goto(`${browserOrigins.built}/app`);
    await period.selectOption("yesterday");
    await page.getByRole("link", { name: "Awaiting shipment", exact: true }).click();
    await expect(page).toHaveURL(/awaitingShipment=true/);
    await expect(page.getByLabel("Created from (IST)")).toHaveValue(data.from);
    await expect(page.getByRole("link", { name: /AWAITING/ })).toBeVisible();
    await page.goto(`${browserOrigins.built}/app`);
    await period.selectOption("yesterday");
    await expect(card("Total shipments")).toHaveText("13");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("dashboard-mobile.png"), fullPage: true });
    await switcher.selectOption(data.empty);
    await expect(page.getByRole("heading", { name: "Dashboard Empty Fixture" })).toBeVisible();
    await expect(card("Total orders")).toHaveText("0");
    await expect(page.getByText(/Dashboard Courier/)).toHaveCount(0);
    await expect(page.getByText("No activity in this period.")).toBeVisible();
  } finally { await fixture("cleanup", run); }
});
