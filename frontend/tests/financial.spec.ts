import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const run = promisify(execFile);
const fixture = (action: "prepare" | "cleanup" | "legacy-active", id: string, tenant?: string) =>
  run(process.execPath, ["--import", "tsx", "tests/tenant-browser-fixture.ts", action, id, ...(tenant ? [tenant] : [])],
    { cwd: backend, timeout: 50_000 });

test("merchant financial workspace shows persisted COD evidence and safe empty states", async ({ page }) => {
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
    await page.getByLabel("Business name", { exact: true }).fill(`Financial fixture ${id.slice(0, 8)}`);
    await page.getByRole("button", { name: "Create business", exact: true }).click();
    const business = `Financial fixture ${id.slice(0, 8)}`;
    await page.getByRole("button", { name: `Select ${business}` }).click();
    await expect(page).toHaveURL(/\/businesses\/[0-9a-f-]+$/);
    const tenant = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    await fixture("legacy-active", id, tenant);

    await page.goto(`${browserOrigins.built}/app/financial`);
    await expect(page.getByRole("heading", { name: "Financial workspace" })).toBeVisible();
    await expect(page.getByText("Delivery status alone does not mark COD as received.")).toBeVisible();
    await expect(page.getByText("COD expected", { exact: true })).toBeVisible();
    await expect(page.getByText("No COD settlement records are available.")).toBeVisible();
    await expect(page.getByText("No open reconciliation exceptions.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Download statement" })).toHaveAttribute("href", /financial\/statement\.csv/);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await fixture("cleanup", id);
  }
});
