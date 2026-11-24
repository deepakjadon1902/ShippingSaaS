import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const run = promisify(execFile);
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const api = `${browserOrigins.api}/api/v1`;
const origin = browserOrigins.built;
test.skip(process.env.BILLING_BROWSER_FIXTURE !== "1" || !process.env.TEST_DATABASE_URL,
  "Run with the isolated checkout contract fixture and a local test database.");
test.use({ actionTimeout: 15_000 });

function fixture(action: "billing" | "cleanup", id: string) {
  return run(process.execPath, ["--import", "tsx", "tests/tenant-browser-fixture.ts", action, id], { cwd: backend, timeout: 45_000 });
}

type CheckoutResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
}

async function selectBusiness(page: Page, id: string, tenant: string) {
  await signIn(page, `owner-${id}@example.test`);
  await page.goto(`${origin}/businesses`);
  await page.getByRole("button", { name: `Select Billing fixture ${id.slice(0, 24)}` }).click();
  await expect(page).toHaveURL(`${origin}/businesses/${tenant}`);
  await page.goto(`${origin}/app/billing`);
  await expect(page.getByRole("heading", { name: "Current subscription" })).toBeVisible();
  await expect(page.getByText("Razorpay Test Mode")).toBeVisible();
}

async function interceptCheckout(page: Page) {
  // The local contract fixture replaces only the external browser script. The built app, Express and MariaDB are real.
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({ contentType: "application/javascript", body: `
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      on(_, handleFailed) { this.handleFailed = handleFailed; }
      open() {
        const dialog = document.createElement('aside');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-label', 'Local checkout fixture');
        dialog.dataset.order = this.options.order_id;
        const close = document.createElement('button');
        close.textContent = 'Close fixture checkout';
        close.onclick = () => { dialog.remove(); this.options.modal.ondismiss(); };
        const fail = document.createElement('button');
        fail.textContent = 'Report fixture failure';
        fail.onclick = () => { this.handleFailed(); };
        window.__deliverCheckoutResult = (result) => { dialog.remove(); this.options.handler(result); };
        dialog.append(close, fail);
        document.body.prepend(dialog);
      }
    };
  ` }));
}

async function observe(page: Page, order: string, status: "captured" | "failed", deliver: boolean) {
  const response = await page.request.post(`${browserOrigins.api}/__fixtures/billing/observe`, { headers: { "X-Phase6-Fixture": "local-checkout-test" },
    data: { order, status, deliver } });
  expect(response.ok()).toBeTruthy();
  return await response.json() as CheckoutResponse;
}

test("interrupted checkout resumes the same order and activates only on authoritative confirmation", async ({ page }) => {
  test.setTimeout(120_000);
  const id = randomUUID();
  try {
    const tenant = (await fixture("billing", id)).stdout.trim();
    await interceptCheckout(page);
    await selectBusiness(page, id, tenant);
    await page.getByRole("button", { name: "Continue to Razorpay" }).click();
    const dialog = page.getByRole("dialog", { name: "Local checkout fixture" });
    await expect(dialog).toBeVisible();
    const order = await dialog.getAttribute("data-order");
    expect(order).toMatch(/^order_/);
    if (!order) throw new Error("Fixture checkout did not provide an order.");
    await dialog.getByRole("button", { name: "Close fixture checkout" }).click();
    await expect(page.getByText(/Checkout closed/)).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Resume checkout" }).click();
    await expect(dialog).toHaveAttribute("data-order", order);
    const result = await observe(page, order, "captured", false);
    await page.evaluate((payload) => {
      const deliver = (window as Window & { __deliverCheckoutResult?: (result: CheckoutResponse) => void }).__deliverCheckoutResult;
      if (!deliver) throw new Error("The local checkout is unavailable.");
      deliver(payload);
    }, result);
    await expect(page.getByText("Payment confirmation pending.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Shipments", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Download invoice record" })).toHaveCount(0);
    await observe(page, order, "captured", true);
    await page.getByRole("button", { name: "Refresh payment status" }).click();
    await expect(page.getByRole("link", { name: "Download invoice record" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Shipments", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Current subscription" }).locator("..").getByText("Active", { exact: true })).toBeVisible();

    const admin = await page.context().browser()?.newContext();
    if (!admin) throw new Error("A browser context is required.");
    try {
      const support = await admin.newPage();
      await signIn(support, `support-${id}@example.test`);
      await support.goto(`${origin}/admin/subscriptions/${tenant}`);
      await expect(support.getByRole("heading", { name: "Access denied" })).toBeVisible();
      expect((await support.request.get(`${api}/platform/billing/subscriptions/${tenant}`)).status()).toBe(403);
    } finally { await admin.close(); }
  } finally { await fixture("cleanup", id); }
});

test("failed checkout shows verified failure and leaves the business pending", async ({ page }) => {
  test.setTimeout(100_000);
  const id = randomUUID();
  try {
    const tenant = (await fixture("billing", id)).stdout.trim();
    await interceptCheckout(page);
    await selectBusiness(page, id, tenant);
    await page.getByRole("button", { name: "Continue to Razorpay" }).click();
    const dialog = page.getByRole("dialog", { name: "Local checkout fixture" });
    await expect(dialog).toBeVisible();
    const order = await dialog.getAttribute("data-order");
    if (!order) throw new Error("Fixture checkout did not provide an order.");
    await observe(page, order, "failed", true);
    await dialog.getByRole("button", { name: "Report fixture failure" }).click();
    await expect(page.getByText("Payment failed. You can retry using the same checkout.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close fixture checkout" }).click();
    await expect(page.getByRole("button", { name: "Resume checkout" })).toBeEnabled();
    await expect(page.getByRole("link", { name: "Download invoice record" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Shipments", exact: true })).toHaveCount(0);
  } finally { await fixture("cleanup", id); }
});
