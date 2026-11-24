import { defineConfig } from "@playwright/test";
import { browserOrigins } from "./tests/browser-servers";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  globalSetup: "./tests/browser-servers.ts",
  use: { browserName: "chromium", channel: process.env.PLAYWRIGHT_CHANNEL, baseURL: browserOrigins.development },
});
