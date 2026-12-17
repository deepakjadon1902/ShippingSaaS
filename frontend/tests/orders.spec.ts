import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const run = promisify(execFile);
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const origin = browserOrigins.built;
const api = `${browserOrigins.api}/api/v1`;
test.skip(!process.env.TEST_DATABASE_URL, "Provide an isolated local MariaDB test database.");
test.use({ actionTimeout: 18_000, acceptDownloads: true });

function fixture(action: string, id: string, tenant?: string) {
  return run(process.execPath, ["--import", "tsx", "tests/tenant-browser-fixture.ts", action, id, ...(tenant ? [tenant] : [])], { cwd: backend, timeout: 45000 });
}
async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
}
async function selectBusiness(page: Page, name: string) {
  await page.goto(`${origin}/businesses`);
  await page.getByRole("button", { name: `Select ${name}` }).click();
  await expect(page).toHaveURL(/\/businesses\/[0-9a-f-]+$/);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  if (!id) throw new Error("Business creation failed.");
  return id;
}
async function activeBusiness(page: Page, id: string) {
  const name = `Order workspace ${id.slice(0, 8)}`;
  await signIn(page, `owner-${id}@example.test`);
  await page.goto(`${origin}/businesses`);
  await page.getByText("Create a business", { exact: true }).click();
  await page.getByLabel("Business name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create business", exact: true }).click();
  await expect(page.getByRole("button", { name: `Select ${name}` })).toBeVisible();
  const tenant = await selectBusiness(page, name);
  await fixture("legacy-active", id, tenant);
  return { tenant, name };
}

test("owner creates a multi-item draft, edits and confirms it, and filters results while a viewer is denied mutations", async ({ browser, page }) => {
  test.setTimeout(120_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    const { name, tenant } = await activeBusiness(page, id);
    await page.goto(`${origin}/app/orders`);
    await page.getByRole("link", { name: "Create order", exact: true }).click();
    await page.getByLabel("Merchant order number", { exact: true }).fill("WEB-ORD-1");
    await page.getByLabel("Customer name", { exact: true }).fill("Local Example Customer");
    await page.getByLabel("Customer phone", { exact: true }).fill("+919876543210");
    await page.getByLabel("Address line 1", { exact: true }).fill("42 Local Fixture Street");
    await page.getByLabel("City", { exact: true }).fill("Pune");
    await page.getByLabel("State or region", { exact: true }).fill("Maharashtra");
    await page.getByLabel("Postal code", { exact: true }).fill("411001");
    const first = page.getByRole("group", { name: "Item 1" });
    await first.getByLabel("Product name").fill("Fixture carton");
    await first.getByLabel("Quantity").fill("2");
    await first.getByLabel("Unit price (INR)").fill("100.50");
    await page.getByRole("button", { name: "Add item" }).click();
    const second = page.getByRole("group", { name: "Item 2" });
    await second.getByLabel("Product name").fill("Fixture packing");
    await second.getByLabel("Unit price (INR)").fill("24");
    await expect(page.getByText("₹225.00", { exact: true }).last()).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("heading", { name: "Order WEB-ORD-1" })).toBeVisible();
    const detail = page.url();
    await page.getByRole("link", { name: "Edit draft" }).click();
    await page.getByLabel("Customer name", { exact: true }).fill("Updated Example Customer");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Updated Example Customer", { exact: true })).toHaveCount(2);
    await page.getByRole("button", { name: "Confirm order", exact: true }).click();
    await page.getByRole("button", { name: "Apply change", exact: true }).click();
    await expect(page.getByText("Order status updated.")).toBeVisible();
    await page.getByRole("link", { name: "Back to orders" }).click();
    await page.getByLabel("Search orders").fill("Updated Example");
    await page.getByRole("combobox", { name: "Order status" }).selectOption("CONFIRMED");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByRole("link", { name: "WEB-ORD-1" })).toBeVisible();
    await page.getByRole("combobox", { name: "Order status" }).selectOption("DRAFT");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByText("No orders match these filters.")).toBeVisible();

    await fixture("order-viewer", id, tenant);
    const context = await browser.newContext();
    try {
      const viewer = await context.newPage();
      await signIn(viewer, `invitee-${id}@example.test`);
      await selectBusiness(viewer, name);
      await viewer.goto(detail);
      await expect(viewer.getByRole("heading", { name: "Order WEB-ORD-1" })).toBeVisible();
      await expect(viewer.getByRole("button", { name: "Cancel order", exact: true })).toHaveCount(0);
      await viewer.goto(`${origin}/app/orders/new`);
      await expect(viewer.getByRole("heading", { name: "Access denied" })).toBeVisible();
      await viewer.goto(`${origin}/app/imports`);
      await expect(viewer.getByRole("heading", { name: "Access denied" })).toBeVisible();
      expect((await viewer.request.get(`${api}/tenants/${tenant}/orders/export`)).status()).toBe(403);
    } finally { await context.close(); }
  } finally { await fixture("cleanup", id); }
});

test("Excel preview, confirm, failed-row download and history use the real API", async ({ page }) => {
  test.setTimeout(110_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    await activeBusiness(page, id);
    await page.goto(`${origin}/app/imports`);
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Excel template" }).click();
    expect((await event).suggestedFilename()).toBe("order-import-template.xlsx");
    const generated = await run(process.execPath, ["--import", "tsx", "tests/orders-browser-workbook.ts"], { cwd: backend, timeout: 45000 });
    await page.getByLabel("Excel workbook").setInputFiles({ name: "local-order-fixture.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(generated.stdout, "base64") });
    await page.getByRole("button", { name: "Preview workbook" }).click();
    await expect(page.getByRole("heading", { name: "local-order-fixture.xlsx" })).toBeVisible();
    await expect(page.getByText(/Enter a six-digit Indian PIN code/)).toBeVisible();
    const failed = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download failed rows" }).click();
    expect((await failed).suggestedFilename()).toBe("failed-order-rows.xlsx");
    await page.getByRole("button", { name: "Import valid orders" }).click();
    await page.getByRole("button", { name: "Confirm valid rows" }).click();
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "EXCEL-GOOD" }).click();
    await expect(page.getByRole("heading", { name: "Order EXCEL-GOOD" })).toBeVisible();
    await expect(page.getByText("Additional item", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Imports", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Import history" })).toBeVisible();
    await expect(page.getByRole("link", { name: "local-order-fixture.xlsx" })).toBeVisible();
  } finally { await fixture("cleanup", id); }
});
