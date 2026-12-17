import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const run = promisify(execFile);
const fixture = (action: "prepare" | "cleanup" | "legacy-active" | "notifications-ready", id: string, tenant?: string) =>
  run(process.execPath, ["--import", "tsx", "tests/tenant-browser-fixture.ts", action, id, ...(tenant ? [tenant] : [])],
    { cwd: backend, timeout: 50_000 });

test("merchant notification bell shows a delivered in-app alert and read transition", async ({ page }) => {
  test.skip(!process.env.TEST_DATABASE_URL, "A migrated local test database is required.");
  test.setTimeout(120_000);
  const id = randomUUID();
  try {
    await fixture("prepare", id);
    await page.goto(`${browserOrigins.built}/login`);
    await page.getByLabel("Email address").fill(`owner-${id}@example.test`);
    await page.getByLabel("Password", { exact: true }).fill("Local browser tenant fixture password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/account$/);
    await page.goto(`${browserOrigins.built}/businesses`);
    await page.getByText("Create a business", { exact: true }).click();
    const business = `Notification fixture ${id.slice(0, 8)}`;
    await page.getByLabel("Business name", { exact: true }).fill(business);
    await page.getByRole("button", { name: "Create business", exact: true }).click();
    await page.getByRole("button", { name: `Select ${business}` }).click();
    await expect(page).toHaveURL(/\/businesses\/[0-9a-f-]+$/);
    const tenant = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    await fixture("legacy-active", id, tenant);
    await fixture("notifications-ready", id, tenant);
    await page.goto(`${browserOrigins.built}/app`);
    const bell = page.getByRole("button", { name: /Notifications, 1 unread/ });
    await expect(bell).toBeVisible();
    await bell.click();
    await expect(page.getByText("Your browser fixture shipment is ready.")).toBeVisible();
    await expect(page.getByText("1 unread")).toBeVisible();
    await page.getByRole("button", { name: "Mark all read" }).click();
    await expect(page.getByText("0 unread")).toBeVisible();
  } finally {
    await fixture("cleanup", id);
  }
});
