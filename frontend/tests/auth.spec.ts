import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const testPassword = "Local browser test password";

test("browser registration, protected identity, cookie privacy and sign out work with the built frontend", async ({ page, context }) => {
  test.skip(!process.env.TEST_DATABASE_URL, "Provide a migrated local test database for the authentication flow.");
  const email = `browser-${randomUUID()}@example.test`;
  await page.goto(`${browserOrigins.built}/account`);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Full name").fill("Browser Owner");
  await page.getByLabel("Business name").fill("Browser Fixture Business");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Phone number").fill("+919876543210");
  await page.getByLabel("Password", { exact: true }).fill(testPassword);
  await page.getByLabel("Confirm password").fill(testPassword);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/Your account was created. Email delivery is unavailable/)).toBeVisible();
  await page.getByRole("link", { name: "Go to sign in" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Incorrect fixture password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is incorrect.");
  await page.getByLabel("Password", { exact: true }).fill(testPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(page.getByText("Browser Fixture Business")).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  const cookie = (await context.cookies()).find((value) => value.name === "brajmart_session");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
  expect(await page.evaluate(() => document.cookie)).not.toContain("brajmart_session");
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  await page.reload();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(`${browserOrigins.built}/account`);
  await expect(page).toHaveURL(/\/login$/);
});

test("email and reset routes keep tokens out of navigation and show accessible recovery states", async ({ page }) => {
  await page.goto("/reset-password");
  await expect(page.getByRole("alert")).toHaveText("Verify the code from your email on the forgot password page to continue.");
  await page.getByRole("link", { name: "Request a new reset code" }).click();
  await expect(page.getByRole("heading", { name: "Forgot password?" })).toBeVisible();
  await page.goto("/verify-email#token=local-browser-fixture");
  await expect(page.getByRole("button", { name: "Verify email address" })).toBeVisible();
  await expect(page).toHaveURL(/\/verify-email$/);
});
