import { expect, test } from "@playwright/test";
import { browserOrigins } from "./browser-servers";

const { api, development, built, unavailableFrontend } = browserOrigins;
const databaseConfigured = Boolean(process.env.TEST_DATABASE_URL);

test("the real frontend API client uses Vite proxy and refreshes live status", async ({ page }) => {
  const live = page.waitForResponse((response) => response.url() === `${development}/api/v1/health/live` && response.ok());
  await page.goto("/status");
  await expect(page.getByRole("heading", { name: "Service status" })).toBeVisible();
  expect(await (await live).json()).toEqual({ data: { status: "ok" } });
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  await expect(page.getByText(databaseConfigured ? "Ready" : "Unavailable", { exact: true })).toBeVisible();

  const refreshed = page.waitForResponse((response) => response.url() === `${development}/api/v1/health/live` && response.ok());
  await page.getByRole("button", { name: "Check again" }).click();
  await refreshed;
});

test("the built frontend targets an environment-selected API and reads credentialed CORS", async ({ page }) => {
  const ready = page.waitForResponse((response) => response.url() === `${api}/api/v1/health/ready` &&
    response.status() === (databaseConfigured ? 200 : 503));
  await page.goto(`${built}/status`);
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  const response = await ready;
  expect(await response.headerValue("access-control-allow-origin")).toBe(built);
  expect(await response.headerValue("access-control-allow-credentials")).toBe("true");
  await expect(page.getByText(databaseConfigured ? "Ready" : "Unavailable", { exact: true })).toBeVisible();
});

test("an unavailable database produces a sanitized 503 and the browser remains online", async ({ page }) => {
  const ready = page.waitForResponse((response) => response.url() === `${unavailableFrontend}/api/v1/health/ready` &&
    response.status() === 503);
  await page.goto(`${unavailableFrontend}/status`);
  const response = await ready;
  const id = await response.headerValue("x-request-id");
  expect(await response.json()).toEqual({ error: {
    code: "DATABASE_UNAVAILABLE",
    message: "The database or required schema is unavailable.",
    requestId: id,
  } });
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  await expect(page.getByText("Unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText(`Request ${id}`)).toBeVisible();
});

test("the running Express app rejects invalid origin and anonymous protected requests", async ({ request, page }) => {
  const rejected = await request.get(`${api}/api/v1/health/live`, {
    headers: { Origin: "https://unapproved.example.test" },
  });
  expect(rejected.status()).toBe(403);
  expect(rejected.headers()["access-control-allow-origin"]).toBeUndefined();
  expect((await rejected.json()).error.code).toBe("ORIGIN_FORBIDDEN");

  await page.goto(`${built}/status`);
  const denied = await page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: "include" });
    return { status: response.status, body: await response.json(), cookie: response.headers.get("set-cookie") };
  }, `${api}/api/v1/auth/session`);
  expect(denied.status).toBe(401);
  expect(denied.body.error.code).toBe("AUTH_REQUIRED");
  expect(denied.cookie).toBeNull();
});
