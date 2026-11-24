import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const password = "Local browser tenant fixture password";
const origin = browserOrigins.built;

function fixture(action: "prepare" | "cleanup", runId: string) {
  return promisify(execFile)(process.execPath, [
    "node_modules/tsx/dist/cli.mjs", "tests/tenant-browser-fixture.ts", action, runId,
  ], { cwd: backend, timeout: 30_000 });
}

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "Your businesses" }).click();
  await expect(page.getByRole("heading", { name: "Your businesses" })).toBeVisible();
}

async function createBusiness(page: Page, name: string) {
  await page.getByText("Create a business", { exact: true }).click();
  await page.getByLabel("Business name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create business", exact: true }).click();
  await expect(page.getByRole("button", { name: `Select ${name}` })).toBeVisible();
  await page.getByText("Create a business", { exact: true }).click();
  await page.getByRole("button", { name: `Select ${name}` }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  return page.url();
}

test("browser creates and switches businesses, shares an invitation, and handles unauthorized access", async ({ browser, page }) => {
  test.skip(!process.env.TEST_DATABASE_URL, "A migrated local test database is required.");
  test.setTimeout(100_000);
  const runId = randomUUID();
  const invitee = `invitee-${runId}@example.test`;
  await fixture("prepare", runId);
  try {
    await signIn(page, `owner-${runId}@example.test`);
    const alpha = await createBusiness(page, "North Trading");
    await expect(page.getByText("Active business · Pending activation · Owner")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Team members" })).toBeVisible();
    await page.getByLabel("Invitee email").fill(invitee);
    await page.getByRole("button", { name: "Create invitation" }).click();
    const link = await page.getByLabel("Invitation link").inputValue();
    await page.getByRole("link", { name: "Switch business" }).click();
    const gamma = await createBusiness(page, "South Trading");
    await page.getByRole("link", { name: "Switch business" }).click();
    await expect(page.getByRole("link", { name: "Active business · South Trading" })).toBeVisible();
    const stale = page.waitForResponse((response) => response.url().endsWith(new URL(alpha).pathname.replace("/businesses", "/tenants")) &&
      response.status() === 404);
    await page.goto(alpha);
    await stale;
    await expect(page.getByRole("alert")).toContainText("You don’t have access");
    await page.getByRole("link", { name: "Choose another business" }).click();
    await page.getByRole("button", { name: "Select North Trading" }).click();
    await expect(page.getByRole("heading", { name: "North Trading" })).toBeVisible();
    await expect(page.getByLabel("Invitation link")).toHaveCount(0);

    const guestContext = await browser.newContext();
    try {
      const guest = await guestContext.newPage();
      await signIn(guest, invitee);
      await guest.goto(link);
      await guest.getByRole("button", { name: "Accept invitation" }).click();
      await guest.getByRole("button", { name: "Select North Trading" }).click();
      await expect(guest.getByText("Active business · Pending activation · Viewer")).toBeVisible();
      await expect(guest.getByRole("heading", { name: "Team members" })).toBeVisible();
      await expect(guest.getByRole("heading", { name: "Invitations" })).toHaveCount(0);
      await expect(guest.getByRole("button", { name: "Archive business" })).toHaveCount(0);
      await guest.goto(gamma);
      await expect(guest.getByRole("alert")).toContainText("You don’t have access");
      await expect(guest.getByRole("heading", { name: "South Trading" })).toHaveCount(0);
    } finally {
      await guestContext.close();
    }
  } finally {
    await fixture("cleanup", runId);
  }
});
