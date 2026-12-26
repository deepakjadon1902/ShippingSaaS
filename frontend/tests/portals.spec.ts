import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const origin = browserOrigins.built;
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const run = promisify(execFile);

function fixture(action: "prepare" | "cleanup" | "expire" | "legacy-active", id: string, tenantId?: string) {
  return run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/tenant-browser-fixture.ts", action, id, ...(tenantId ? [tenantId] : [])],
    { cwd: backend, timeout: 45_000 });
}

async function login(page: Page, email: string) {
  await page.goto(origin + "/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
}

async function createBusiness(page: Page, name: string, email: string) {
  await page.goto(origin + "/businesses");
  await page.getByText("Create a business", { exact: true }).click();
  await page.getByLabel("Business name", { exact: true }).fill(name);
  await page.getByLabel("Contact email").fill(email);
  await page.getByRole("button", { name: "Create business", exact: true }).click();
  await expect(page.getByRole("button", { name: `Select ${name}` })).toBeVisible();
}

test("public pages and keyboard-friendly mobile navigation load without authentication or runtime errors", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1050 });
  const routes = [
    ["/", /Get your shipping/], ["/features", "Tools for your dispatch team"],
    ["/how-it-works", "Set up your shipping workspace"], ["/pricing", "Pricing"],
    ["/about", "About BrajMart Shipping"], ["/contact", "Contact BrajMart"],
    ["/faq", "Frequently asked questions"], ["/privacy", "Privacy Policy"], ["/terms", "Terms and Conditions"],
  ] as const;
  for (const [path, name] of routes) {
    const document = await (await page.request.get(origin + (path === "/" ? "/" : `${path}/`))).text();
    expect(document).toContain(`data-public-path="${path}"`);
    await page.goto(origin + path);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://shipping.brajmart.com${path}`);
    if (path === "/") {
      const hero = page.getByRole("img", { name: /labeling a parcel/ });
      await expect(hero).toBeVisible();
      await expect.poll(() => hero.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
      await page.screenshot({ path: info.outputPath("public-desktop.png"), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "/");
  await page.screenshot({ path: info.outputPath("public-mobile.png"), fullPage: true });
  const menu = page.getByText("Menu", { exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("link", { name: "Features" }).click();
  await expect(page.getByRole("heading", { name: "Tools for your dispatch team" })).toBeVisible();
  await expect(navigation).toBeHidden();
  await page.goto(origin + "/faq");
  await page.getByText("Can I manage more than one business?", { exact: true }).click();
  await expect(page.getByText(/Your account can belong to multiple businesses/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("anonymous deep links into both portals redirect to sign-in", async ({ page }) => {
  for (const [path, loginPath, heading] of [["/app/shipments", "/login", "Sign in"], ["/admin/audit", "/admin/login", "Platform sign in"]] as const) {
    await page.goto(origin + path);
    await expect(page).toHaveURL(new RegExp(`${loginPath.replace("/", "\\/")}$`));
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});

test("client portal uses server selection, withholds prior tenant content, and handles expiry and logout", async ({ browser, page }, info) => {
  test.skip(!process.env.TEST_DATABASE_URL, "Provide a migrated local test database.");
  test.setTimeout(120_000);
  const id = randomUUID();
  const email = `owner-${id}@example.test`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixture("prepare", id);
  try {
    await login(page, email);
    await page.goto(origin + "/app");
    // The app may restore a previously selected tenant before the fixture creates
    // its businesses. The test only needs a signed-in workspace before creating
    // and switching tenants, so do not require the transient empty-state chooser.
    await expect(page).toHaveURL(/\/app$/);
    await createBusiness(page, "Cedar Dispatch", "cedar@example.test");
    await createBusiness(page, "Lotus Packing", "lotus@example.test");
    await page.goto(origin + "/app/settings");
    const switcher = page.getByRole("combobox", { name: "Business" });
    const selection = page.waitForResponse((response) => response.url().endsWith("/tenants/select") && response.ok());
    await switcher.selectOption({ label: "Cedar Dispatch" });
    const selected = await (await selection).json();
    expect(selected.data.tenant.name).toBe("Cedar Dispatch");
    await expect(page.getByLabel("Contact email", { exact: true })).toHaveValue("cedar@example.test");
    await switcher.selectOption({ label: "Lotus Packing" });
    await expect(page.getByLabel("Contact email", { exact: true })).toHaveValue("lotus@example.test");
    await page.reload();
    await expect(page.getByLabel("Contact email", { exact: true })).toHaveValue("lotus@example.test");
    await expect(page.getByRole("link", { name: "Orders", exact: true })).toHaveCount(0);
    await page.goto(origin + "/app/orders");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
    await page.goto(origin + "/admin");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();

    await page.goto(origin + "/app");
    const current = await (await page.request.get(`${browserOrigins.api}/api/v1/tenants/active`)).json();
    const admin = await browser.newContext();
    try {
      const adminPage = await admin.newPage();
      await login(adminPage, `super-${id}@example.test`);
      const csrf = await (await adminPage.request.get(`${browserOrigins.api}/api/v1/auth/csrf`)).json();
      const activation = await adminPage.request.patch(
        `${browserOrigins.api}/api/v1/platform/tenants/${current.data.tenant.id}/status`,
        { headers: { Origin: origin, "X-CSRF-Token": csrf.data.csrfToken }, data: { status: "ACTIVE" } },
      );
      expect(activation.status()).toBe(409);
      expect((await activation.json()).error.code).toBe("PAYMENT_REQUIRED");
    } finally {
      await admin.close();
    }
    await fixture("legacy-active", id, current.data.tenant.id);
    await page.reload();
    await page.goto(origin + "/app/settings");
    await expect(page.getByRole("heading", { name: "Business profile", exact: true })).toBeVisible();
    await page.getByLabel("Business display name", { exact: true }).fill("Lotus Settings Store");
    await page.getByRole("button", { name: "Save business profile", exact: true }).click();
    await expect(page.getByText("Business profile saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Business display name", { exact: true })).toHaveValue("Lotus Settings Store");
    await page.goto(origin + "/app/support");
    await expect(page.getByRole("heading", { name: "Open a support request" })).toBeVisible();
    await page.getByLabel("Subject", { exact: true }).fill("Browser support check");
    await page.getByLabel("Description", { exact: true }).fill("The browser fixture needs a support workflow check.");
    await page.getByRole("button", { name: "Open request", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Browser support check", exact: true })).toBeVisible();
    await page.getByLabel("Reply", { exact: true }).fill("Thanks for checking this request.");
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByText("Thanks for checking this request.", { exact: true })).toBeVisible();
    await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Shipments", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Shipment list" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("client-desktop.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + "/app");
    await expect(page.getByRole("heading", { name: "Lotus Settings Store" })).toBeVisible();
    await page.getByLabel("Open workspace navigation").click();
    await page.getByRole("navigation", { name: "Mobile portal navigation" }).getByRole("link", { name: "Team" }).click();
    await expect(page.getByText(email, { exact: true })).toBeVisible();
    await expect(page.getByText("No invitations have been created.")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Mobile portal navigation" })).toBeHidden();
    await page.screenshot({ path: info.outputPath("client-mobile.png"), fullPage: true });

    await fixture("expire", id);
    await page.reload();
    await expect(page).toHaveURL(/\/login$/);
    await login(page, email);
    await page.goto(origin + "/app/profile");
    await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto(origin + "/app/profile");
    await expect(page).toHaveURL(/\/login$/);
    expect(errors).toEqual([]);
  } finally {
    await fixture("cleanup", id);
  }
});

test("platform portal renders role-specific navigation and live protected records", async ({ browser, page }, info) => {
  test.skip(!process.env.TEST_DATABASE_URL, "Provide a migrated local test database.");
  test.setTimeout(120_000);
  const id = randomUUID();
  await fixture("prepare", id);
  try {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page, `super-${id}@example.test`);
    await page.goto(origin + "/admin/audit");
    await expect(page.getByRole("heading", { name: "Audit logs" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Platform audit events" })).toBeVisible();
    await page.getByRole("navigation", { name: "Platform navigation" }).getByRole("link", { name: "Businesses" }).click();
    await expect(page.getByRole("heading", { name: "Businesses", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Business approvals" })).toBeVisible();
    await page.getByRole("navigation", { name: "Platform navigation" }).getByRole("link", { name: "Access management" }).click();
    await expect(page.getByRole("heading", { name: "Access management", exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "Platform users and business access" })).toBeVisible();
    await page.goto(origin + "/admin/support");
    await expect(page.getByRole("heading", { name: "Support queue", exact: true })).toBeVisible();
    await page.goto(origin + "/admin/settings");
    await expect(page.getByRole("heading", { name: "Platform settings", level: 2, exact: true })).toBeVisible();
    await page.goto(origin + "/admin/jobs");
    await expect(page.getByRole("heading", { name: "Operations", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recurring schedules", exact: true })).toBeVisible();
    await expect(page.getByText("No jobs match these filters.", { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("admin-desktop.png"), fullPage: true });
    const support = await browser.newContext();
    try {
      const supportPage = await support.newPage();
      await login(supportPage, `support-${id}@example.test`);
      await supportPage.goto(origin + "/admin");
      await expect(supportPage.getByRole("heading", { name: "Platform overview" })).toBeVisible();
      await expect(supportPage.getByRole("link", { name: "Business approvals" })).toHaveCount(0);
      await supportPage.goto(origin + "/admin/access");
      await expect(supportPage.getByRole("heading", { name: "Access management", exact: true })).toBeVisible();
      await expect(supportPage.locator("select")).toHaveCount(0);
      await supportPage.goto(origin + "/admin/audit");
      await expect(supportPage.getByRole("heading", { name: "Access denied" })).toBeVisible();
      await supportPage.goto(origin + "/admin/settings");
      await expect(supportPage.getByText("Support administrators can view platform defaults but cannot change them.", { exact: true })).toBeVisible();
      await supportPage.goto(origin + "/admin/jobs");
      await expect(supportPage.getByRole("heading", { name: "Operations", exact: true })).toBeVisible();
      await expect(supportPage.getByRole("heading", { name: "Recurring schedules", exact: true })).toBeVisible();
      await expect(supportPage.getByRole("button", { name: /Retry|Requeue|Cancel/ })).toHaveCount(0);
    } finally {
      await support.close();
    }
    expect(errors).toEqual([]);
  } finally {
    await fixture("cleanup", id);
  }
});
