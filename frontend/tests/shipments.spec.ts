import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const run = promisify(execFile);
const origin = browserOrigins.built;
const api = `${browserOrigins.api}/api/v1`;
test.skip(process.env.COURIER_BROWSER_FIXTURE !== "1" || process.env.BILLING_BROWSER_FIXTURE !== "1" || !process.env.TEST_DATABASE_URL,
  "Enable the dedicated loopback adapter fixture.");
test.use({ actionTimeout: 18_000 });
function fixture(action: string, id: string, tenant?: string) {
  return run(process.execPath, ["--import", "tsx", "tests/tenant-browser-fixture.ts", action, id, ...(tenant ? [tenant] : [])],
    { cwd: backend, timeout: 45_000 });
}
async function signIn(page: Page, email: string) {
  await page.goto(origin + "/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
}
async function selectNew(page: Page, name: string) {
  await page.goto(origin + "/businesses");
  await page.getByText("Create a business", { exact: true }).click();
  await page.getByLabel("Business name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create business", exact: true }).click();
  await page.getByRole("button", { name: `Select ${name}` }).click();
  await expect(page).toHaveURL(/\/businesses\/[0-9a-f-]+$/);
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}
function datetimeLocal(value: number) {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

test("the portal checks assigned couriers, compares rates and displays confirmed and uncertain shipment operations", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const id = randomUUID();
  const foreignId = randomUUID();
  await fixture("prepare", id);
  try {
    await signIn(page, `owner-${id}@example.test`);
    const tenantId = await selectNew(page, `Shipping fixture ${id.slice(0, 8)}`);
    await fixture("legacy-active", id, tenantId);
    const { ready, unassigned } = JSON.parse((await fixture("courier-ready", id, tenantId)).stdout) as { ready: [string, string]; unassigned: string };
    await page.goto(origin + "/app/create-shipment");
    const first = page.getByRole("listitem").filter({ hasText: "WEB-SHIP-ONE" });
    await first.getByRole("link", { name: "Check courier services" }).click();
    const verified = page.getByRole("listitem").filter({ hasText: "Local courier contract" });
    const timeout = page.getByRole("listitem").filter({ hasText: "Local timeout contract" });
    const unverified = page.getByRole("listitem").filter({ hasText: "Unverified courier fixture" });
    await expect(unverified.getByText("Unavailable for shipment operations")).toBeVisible();
    await expect(unverified.getByRole("button")).toHaveCount(0);
    await expect(page.getByText("TrackCourier", { exact: true })).toHaveCount(0);
    const csrf = (await (await page.request.get(api + "/auth/csrf")).json()).data.csrfToken as string;
    const forbidden = await page.request.post(`${api}/tenants/${tenantId}/shipping/serviceability`, {
      data: { orderId: ready[0], providerId: unassigned }, headers: { Origin: origin, "X-CSRF-Token": csrf },
    });
    expect(forbidden.status()).toBe(404);
    await verified.getByRole("button", { name: "Check serviceability" }).click();
    await expect(verified.getByText("Serviceable", { exact: true })).toBeVisible();
    await verified.getByRole("button", { name: "Get courier rate" }).click();
    await timeout.getByRole("button", { name: "Get courier rate" }).click();
    await expect(page.getByRole("button", { name: "Select Local timeout contract rate" })).toBeVisible();
    await page.getByRole("button", { name: "Select Local courier contract rate" }).click();
    await page.getByRole("button", { name: "Confirm shipment booking" }).click();
    await expect(page.getByRole("heading", { name: "Booking status" })).toBeVisible();
    await page.getByRole("link", { name: "View shipment" }).click();
    await expect(page.getByRole("heading", { name: "Shipment for WEB-SHIP-ONE" })).toBeVisible();
    await expect(page.getByText(/^FIXTURE-/)).toBeVisible();
    const shipmentUrl = page.url();
    const shipment = new URL(shipmentUrl).pathname.split("/").at(-1);
    await page.getByRole("button", { name: "Request pickup", exact: true }).click();
    await page.getByLabel("Pickup from (local time)").fill(datetimeLocal(Date.now() + 3_600_000));
    await page.getByLabel("Pickup through (local time)").fill(datetimeLocal(Date.now() + 7_200_000));
    await page.getByRole("button", { name: "Confirm pickup request" }).click();
    await expect(page.getByText("Courier reference fixture-pickup")).toBeVisible();
    await page.getByRole("link", { name: "View shipment" }).click();
    await page.getByRole("button", { name: "Cancel shipment", exact: true }).click();
    await page.getByRole("button", { name: "Send cancellation request" }).click();
    await expect(page.getByRole("heading", { name: "Cancellation status" })).toBeVisible();
    await page.getByRole("link", { name: "View shipment" }).click();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();

    await page.goto(origin + "/app/create-shipment");
    const next = page.getByRole("listitem").filter({ hasText: "WEB-SHIP-TIMEOUT" });
    await next.getByRole("link", { name: "Check courier services" }).click();
    await timeout.getByRole("button", { name: "Get courier rate" }).click();
    await page.getByRole("button", { name: "Select Local timeout contract rate" }).click();
    await page.getByRole("button", { name: "Confirm shipment booking" }).click();
    await expect(page.getByText(/The courier did not give a confirmed result/)).toBeVisible();
    await expect(page.getByRole("link", { name: "View shipment" })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to booking history" }).click();
    await expect(page.getByRole("link", { name: "Booking · Local timeout contract" })).toBeVisible();
    await expect(page.getByText("Uncertain · Timeout")).toBeVisible();

    const platform = await browser.newContext();
    try {
      const admin = await platform.newPage();
      await signIn(admin, `super-${id}@example.test`);
      await admin.goto(origin + "/admin/shipments");
      await admin.getByRole("combobox", { name: "Operation status" }).selectOption("UNCERTAIN");
      await admin.getByRole("button", { name: "Apply filters" }).click();
      await expect(admin.getByRole("button", { name: "Queue reconciliation lookup" })).toBeVisible();
      await admin.goto(`${origin}/admin/couriers/credentials/${tenantId}`);
      await expect(admin.getByRole("heading", { name: "Local courier contract" })).toBeVisible();
      await expect(admin.getByText("Credential configured", { exact: true }).first()).toBeVisible();
      await admin.goto(`${origin}/admin/couriers`);
      const shadowfax = admin.getByRole("listitem").filter({ has: admin.getByText("Shadowfax", { exact: true }) });
      await shadowfax.getByText("Capability evidence", { exact: true }).click();
      const tracking = shadowfax.getByRole("listitem").filter({ has: admin.getByText("Tracking", { exact: true }) });
      await expect(tracking.getByText("Simulated contract test passed", { exact: true })).toBeVisible();
      await expect(tracking.getByText("Sandbox unverified · Live account unverified", { exact: true })).toBeVisible();
      await expect(tracking.getByText(/Live disabled/)).toBeVisible();
    } finally { await platform.close(); }

    const other = await browser.newContext();
    try {
      await fixture("prepare", foreignId);
      const outsider = await other.newPage();
      await signIn(outsider, `owner-${foreignId}@example.test`);
      const otherTenant = await selectNew(outsider, `Second shipping fixture ${foreignId.slice(0, 8)}`);
      await fixture("legacy-active", foreignId, otherTenant);
      expect((await outsider.request.get(`${api}/tenants/${otherTenant}/shipments/${shipment}`)).status()).toBe(404);
      await outsider.goto(shipmentUrl);
      await expect(outsider.getByText(/This business resource was not found/)).toBeVisible();
    } finally { await other.close(); }
  } finally {
    await fixture("cleanup", foreignId);
    await fixture("cleanup", id);
  }
});

test("the tracking portal shows durable timeline updates, unavailable states and authorized monitoring", async ({ page, browser }) => {
  test.skip(process.env.TRACKING_BROWSER_FIXTURE !== "1", "Enable the dedicated tracking adapter fixture.");
  test.setTimeout(180_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    await signIn(page, `owner-${id}@example.test`);
    const tenant = await selectNew(page, `Tracking fixture ${id.slice(0, 8)}`);
    await fixture("legacy-active", id, tenant);
    const { orders, providers } = JSON.parse((await fixture("tracking-ready", id, tenant)).stdout) as {
      orders: [string, string]; providers: [string, string];
    };
    const csrf = (await (await page.request.get(api + "/auth/csrf")).json()).data.csrfToken as string;
    const post = (path: string, data: unknown) => page.request.post(`${api}/tenants/${tenant}${path}`, {
      data, headers: { Origin: origin, "X-CSRF-Token": csrf, "Idempotency-Key": randomUUID() },
    });
    const bookings = [];
    for (const [index, orderId] of orders.entries()) {
      const providerId = providers[index];
      const quote = await post("/shipping/quotes", { providerId, orderId });
      expect(quote.status()).toBe(201);
      const booking = await post("/shipping/bookings", { providerId, orderId, quoteId: (await quote.json()).data.id });
      expect(booking.status()).toBe(202);
      const result = (await booking.json()).data;
      expect(result.state).toBe("CONFIRMED");
      bookings.push(result.shipmentId as string);
    }
    const [shipment, other] = bookings;
    await page.goto(origin + "/app/tracking");
    await expect(page.getByText("Provider tracking integration is unverified.")).toBeVisible();
    await expect(page.getByText("Synchronization pending.")).toBeVisible();
    await page.getByRole("listitem").filter({ hasText: "Local tracking contract" }).getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Tracking timeline" })).toBeVisible();
    await expect(page.getByText("Awaiting first sync")).toBeVisible();
    await page.getByRole("button", { name: "Request refresh" }).click();
    await expect(page.getByText("Refresh requested.")).toBeVisible();
    await fixture("tracking-run", id, shipment);
    await page.reload();
    await expect(page.getByText("Synchronization succeeded with new events.")).toBeVisible();
    await expect(page.getByText("Scanned at sorting hub", { exact: true })).toBeVisible();
    await expect(page.getByText("Local sorting hub", { exact: true })).toBeVisible();
    await expect(page.getByText("Courier code MOVE")).toBeVisible();
    await expect(page.getByText("In transit", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Courier code MOVE" }).locator("img")).toHaveCount(0);
    await expect(page.getByText("Awaiting first sync")).toHaveCount(0);

    await page.goto(`${origin}/app/tracking/${other}`);
    await expect(page.getByText("Provider tracking integration is unverified.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Request refresh" })).toHaveCount(0);
    const cancellation = await post(`/shipments/${other}/cancel`, { reason: "OTHER" });
    expect((await cancellation.json()).data.state).toBe("CONFIRMED");
    await page.reload();
    await expect(page.getByText("Tracking is unavailable for this shipment.")).toBeVisible();

    const platform = await browser.newContext();
    try {
      const admin = await platform.newPage();
      await signIn(admin, `super-${id}@example.test`);
      await admin.goto(origin + "/admin/tracking");
      await expect(admin.getByRole("heading", { name: "Synchronization overview" })).toBeVisible();
      const capability = admin.getByRole("listitem").filter({ hasText: "Local tracking contract" });
      await expect(capability.getByText("Polling verified · Webhooks verified")).toBeVisible();
      await expect(capability.getByText(/1 successful/)).toBeVisible();
      await expect(admin.getByText("Pending jobs", { exact: true })).toBeVisible();
      await admin.getByLabel("Tracking job state").selectOption("dead");
      await expect(admin.getByRole("heading", { name: "Tracking jobs" })).toBeVisible();
    } finally { await platform.close(); }
    await page.goto(origin + "/admin/tracking");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  } finally {
    await fixture("cleanup", id);
  }
});

test("merchant can reopen a ready order and follow its persisted booking and tracking state from the dashboard", async ({ page }) => {
  test.skip(process.env.TRACKING_BROWSER_FIXTURE !== "1", "Enable the dedicated tracking adapter fixture.");
  test.setTimeout(180_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    await signIn(page, `owner-${id}@example.test`);
    const tenant = await selectNew(page, `Workflow fixture ${id.slice(0, 8)}`);
    await fixture("legacy-active", id, tenant);
    const { orders } = JSON.parse((await fixture("tracking-ready", id, tenant)).stdout) as { orders: [string, string] };
    const orderPath = `${origin}/app/orders/${orders[0]}`;
    await page.goto(orderPath);
    await page.getByRole("button", { name: "Reopen as draft" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply change" }).click();
    await expect(page).toHaveURL(`${orderPath}/edit`);
    await page.getByLabel("Weight (kg)").fill("1.5");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(orderPath);
    await page.getByRole("button", { name: "Confirm order" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply change" }).click();
    await page.getByRole("link", { name: "Choose courier service" }).click();
    await page.getByRole("listitem").filter({ hasText: "Local tracking contract" }).getByRole("button", { name: "Get courier rate" }).click();
    await page.getByRole("button", { name: "Select Local tracking contract rate" }).click();
    await page.getByRole("button", { name: "Confirm shipment booking" }).click();
    await expect(page.getByRole("link", { name: "Open shipping labels" })).toBeVisible();
    await page.getByRole("link", { name: "View shipment" }).click();
    await expect(page.getByRole("heading", { name: "Shipment for WEB-TRACK-VERIFIED" })).toBeVisible();
    const shipmentUrl = page.url();
    const shipment = new URL(shipmentUrl).pathname.split("/").at(-1);
    await page.getByRole("link", { name: "View tracking" }).click();
    await page.getByRole("button", { name: "Request refresh" }).click();
    await expect(page.getByText("Refresh requested.")).toBeVisible();
    await fixture("tracking-run", id, shipment);
    await page.goto(shipmentUrl);
    await expect(page.getByText("In transit", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Request pickup", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel shipment", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "View order" }).click();
    await expect(page).toHaveURL(orderPath);
    await expect(page.getByText(/Local tracking contract · In transit/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Reopen as draft" })).toHaveCount(0);
    await page.goto(origin + "/app");
    await page.getByText("View all 13 statuses", { exact: true }).click();
    await page.getByRole("link", { name: "In transit", exact: true }).click();
    await expect(page).toHaveURL(/status=IN_TRANSIT/);
    await page.getByRole("link", { name: "WEB-TRACK-VERIFIED", exact: true }).click();
    await expect(page).toHaveURL(shipmentUrl);
  } finally { await fixture("cleanup", id); }
});

test("merchant labels can be created, downloaded, opened for print and generated in bulk", async ({ page, browser }) => {
  test.skip(process.env.LABEL_BROWSER_FIXTURE !== "1", "Enable isolated loopback label fixtures.");
  test.setTimeout(180_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    await signIn(page, `owner-${id}@example.test`);
    const tenant = await selectNew(page, `Print fixture ${id.slice(0, 8)}`);
    await fixture("legacy-active", id, tenant);
    const { orders, provider } = JSON.parse((await fixture("label-ready", id, tenant)).stdout) as { orders: string[]; provider: string };
    const tenantApi = `${api}/tenants/${tenant}`;
    const csrf = (await (await page.request.get(api + "/auth/csrf")).json()).data.csrfToken as string;
    const post = (path: string, data: unknown) => page.request.post(tenantApi + path, {
      data, headers: { Origin: origin, "X-CSRF-Token": csrf, "Idempotency-Key": randomUUID() },
    });
    for (const orderId of orders) {
      const quote = await post("/shipping/quotes", { orderId, providerId: provider });
      expect(quote.status()).toBe(201);
      const booking = await post("/shipping/bookings", { orderId, providerId: provider, quoteId: (await quote.json()).data.id });
      expect((await booking.json()).data.state).toBe("CONFIRMED");
    }
    await page.goto(origin + "/app/labels");
    const first = page.getByRole("checkbox", { name: /WEB-LABEL-ONE/ });
    const second = page.getByRole("checkbox", { name: /WEB-LABEL-TWO/ });
    const results = page.locator(".onboarding-card").filter({ has: page.getByRole("heading", { name: "Batch results", exact: true }) });
    async function generate(name: string) {
      const submitted = page.waitForResponse((response) => response.url() === tenantApi + "/labels/batches" && response.request().method() === "POST");
      await page.getByRole("button", { name, exact: true }).click();
      const response = await submitted;
      expect(response.status()).toBe(202);
      const batch = (await response.json()).data.id as string;
      await fixture("label-run", id, batch);
      return batch;
    }
    const type = page.getByRole("combobox", { name: "Label type", exact: true });
    await type.selectOption("OFFICIAL_COURIER");
    await expect(first).toBeDisabled();
    await expect(page.getByText("Official labels are unverified for this courier account.").first()).toBeVisible();
    await type.selectOption("MERCHANT_BRANDED");
    await first.check();
    const single = await generate("Generate label");
    await expect(results.getByText("1 ready · 0 pending · 0 unsuccessful")).toBeVisible();
    const download = page.waitForEvent("download");
    await results.getByRole("button", { name: "Download PDF", exact: true }).click();
    const pdf = await download;
    expect(pdf.suggestedFilename()).toMatch(/^merchant-label-.+\.pdf$/);
    expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe("%PDF-");
    const opened = page.waitForEvent("popup");
    await results.getByRole("button", { name: "Print PDF", exact: true }).click();
    const print = await opened;
    await print.waitForURL(/^blob:/);
    await expect(results.getByText(/PDF opened for printing/)).toBeVisible();
    await print.close();
    const singleDetail = (await (await page.request.get(`${tenantApi}/labels/batches/${single}`)).json()).data;

    await page.getByRole("combobox", { name: "Paper size", exact: true }).selectOption("THERMAL_100X150");
    await first.check();
    await second.check();
    await generate("Generate 2 labels");
    await expect(results.getByText("2 ready · 0 pending · 0 unsuccessful")).toBeVisible();
    const zip = page.waitForEvent("download");
    await results.getByRole("button", { name: "Download batch ZIP", exact: true }).click();
    expect((await readFile(await (await zip).path())).subarray(0, 2).toString()).toBe("PK");
    await page.getByRole("combobox", { name: "Generation status", exact: true }).selectOption("READY");
    const history = page.locator(".onboarding-card").filter({ has: page.getByRole("heading", { name: "Label history", exact: true }) });
    await expect(history.getByText(/Thermal · 100 × 150 mm/)).toHaveCount(2);
    await expect(history.getByText(/A4 · 210 × 297 mm/)).toHaveCount(1);

    const platform = await browser.newContext();
    try {
      const admin = await platform.newPage();
      await signIn(admin, `super-${id}@example.test`);
      await admin.goto(origin + "/admin/labels");
      await expect(admin.getByRole("heading", { name: "Label operations" })).toBeVisible();
      await expect(admin.getByRole("heading", { name: "Courier label capabilities" })).toBeVisible();
      await expect(admin.getByText("Local Example Recipient")).toHaveCount(0);
    } finally { await platform.close(); }

    const observers = await browser.newContext();
    try {
      await fixture("order-viewer", id, tenant);
      const viewer = await observers.newPage();
      await signIn(viewer, `invitee-${id}@example.test`);
      const selected = await viewer.request.get(api + "/auth/csrf");
      const viewerCsrf = (await selected.json()).data.csrfToken;
      expect((await viewer.request.post(api + "/tenants/select", { data: { tenantId: tenant },
        headers: { Origin: origin, "X-CSRF-Token": viewerCsrf } })).status()).toBe(200);
      await viewer.goto(origin + "/app/labels");
      await expect(viewer.getByRole("heading", { name: "Label history" })).toBeVisible();
      await expect(viewer.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
      expect((await viewer.request.get(`${tenantApi}/labels/${singleDetail.items[0].label.id}/file`)).status()).toBe(403);
    } finally { await observers.close(); }
  } finally {
    await fixture("cleanup", id);
  }
});
