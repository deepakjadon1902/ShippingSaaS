import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const origin = browserOrigins.built;
const api = `${browserOrigins.api}/api/v1`;
const run = promisify(execFile);
test.use({ actionTimeout: 12000 });

function fixture(action: "prepare" | "cleanup", id: string) {
  return run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/tenant-browser-fixture.ts", action, id],
    { cwd: backend, timeout: 45000 });
}

async function signIn(page: Page, email: string) {
  await page.goto(origin + "/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
}

test("owner and administrator use live approval, rejection, plan and service workflows", async ({ browser, page }, info) => {
  test.skip(!process.env.TEST_DATABASE_URL, "Provide a migrated local test database.");
  test.setTimeout(150_000);
  const id = randomUUID();
  const code = `browser-${id.slice(0, 8)}`;
  const business = `Onboarding Dispatch ${id.slice(0, 8)}`;
  const provider = `Local verification fixture ${id.slice(0, 8)}`;
  await fixture("prepare", id);
  const admin = await browser.newContext();
  const support = await browser.newContext();
  try {
    await signIn(page, `owner-${id}@example.test`);
    await page.goto(origin + "/businesses");
    await page.getByText("Create a business", { exact: true }).click();
    await page.getByLabel("Business name", { exact: true }).fill(business);
    await page.getByRole("button", { name: "Create business", exact: true }).click();
    await page.getByRole("button", { name: `Select ${business}` }).click();
    await expect(page).toHaveURL(/\/businesses\/[0-9a-f-]+$/);
    const tenantId = new URL(page.url()).pathname.split("/").at(-1);
    await page.goto(origin + "/app/onboarding");
    await expect(page.getByRole("heading", { name: "Onboarding status" })).toBeVisible();
    await page.getByLabel("Business phone").fill("+919876543210");
    await page.getByLabel("Business address").fill("42 Dispatch Road, Local Test City");
    await page.getByLabel("Estimated shipments per month").fill("40");
    await page.getByLabel("Requested plan").selectOption({ label: "Basic · up to 2 services" });
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page.getByText("A platform administrator will review your application.")).toBeVisible();
    expect((await page.request.get(`${api}/platform/applications/${tenantId}`)).status()).toBe(403);
    await page.goto(`${origin}/admin/approvals/${tenantId}`);
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();

    const supportPage = await support.newPage();
    await signIn(supportPage, `support-${id}@example.test`);
    expect((await supportPage.request.get(`${api}/platform/applications/${tenantId}`)).status()).toBe(403);
    await supportPage.goto(`${origin}/admin/approvals/${tenantId}`);
    await expect(supportPage.getByRole("heading", { name: "Access denied" })).toBeVisible();

    const reviewer = await admin.newPage();
    await signIn(reviewer, `super-${id}@example.test`);
    await reviewer.goto(origin + "/admin/approvals");
    await reviewer.getByLabel("Search applications").fill(business);
    await reviewer.getByLabel("Application status").selectOption("PENDING_APPROVAL");
    await reviewer.getByRole("button", { name: "Apply filters" }).click();
    await reviewer.getByRole("link", { name: business }).click();
    await expect(reviewer.getByRole("heading", { name: "Latest submission" })).toBeVisible();
    await reviewer.getByLabel("Review decision").selectOption("REJECT");
    await reviewer.getByLabel("Message to owner").fill("Please provide the registered dispatch address.");
    await reviewer.getByRole("button", { name: "Record decision" }).click();
    await expect(reviewer.getByRole("heading", { name: "Review application" })).toHaveCount(0);

    await page.goto(origin + "/app/onboarding");
    await expect(page.getByText("Please provide the registered dispatch address.", { exact: true })).toBeVisible();
    await page.getByLabel("Business address").fill("52 Registered Dispatch Road, Local Test City");
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page.getByText("A platform administrator will review your application.")).toBeVisible();

    await reviewer.reload();
    await reviewer.getByRole("button", { name: "Record decision" }).click();
    await expect(reviewer.getByRole("heading", { name: "Plan assignment" })).toBeVisible();
    await reviewer.getByRole("combobox", { name: "Plan", exact: true }).selectOption({ label: "Basic · up to 2 services" });
    await reviewer.getByRole("button", { name: "Assign plan" }).click();
    await expect(reviewer.getByRole("heading", { name: "Courier service assignment" })).toBeVisible();
    const reviewUrl = reviewer.url();
    await reviewer.getByRole("link", { name: "Courier providers", exact: true }).click();
    await reviewer.getByRole("button", { name: "Add provider" }).click();
    await reviewer.getByRole("textbox", { name: "Provider code" }).fill(code);
    await reviewer.getByRole("textbox", { name: "Provider name" }).fill(provider);
    await reviewer.getByRole("checkbox", { name: "Enable for assignment" }).check();
    await reviewer.getByRole("button", { name: "Create provider" }).click();
    await expect(reviewer.getByRole("heading", { name: provider })).toBeVisible();
    await reviewer.goto(reviewUrl);
    await reviewer.getByRole("combobox", { name: "Courier provider", exact: true }).selectOption({ label: provider });
    await reviewer.getByRole("button", { name: "Assign courier" }).click();
    await expect(reviewer.getByText("1 of 2 plan slots assigned.")).toBeVisible();
    await reviewer.getByRole("button", { name: "Mark payment pending" }).click();
    await expect(reviewer.getByRole("heading", { name: "Payment handoff" })).toHaveCount(0);
    await expect(reviewer.getByText("Payment pending", { exact: true }).first()).toBeVisible();
    await reviewer.screenshot({ path: info.outputPath("admin-onboarding.png"), fullPage: true });

    await page.reload();
    await expect(page.getByText("Your business remains pending until payment is verified.")).toBeVisible();
    await expect(page.getByText(provider, { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Shipments", exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("owner-onboarding.png"), fullPage: true });
  } finally {
    await admin.close();
    await support.close();
    await fixture("cleanup", id);
  }
});
