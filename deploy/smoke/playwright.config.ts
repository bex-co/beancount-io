import { defineConfig, devices } from "@playwright/test";
import { env } from "./lib/env.ts";

export default defineConfig({
  testDir: "./tests",
  forbidOnly: !!process.env.CI,
  // Every test signs an account up, and the API allows one address 10 an hour.
  retries: 0,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: env.baseUrl,
    // Caddy signs a *.localhost name with its own authority.
    ignoreHTTPSErrors: new URL(env.baseUrl).hostname.endsWith(".localhost"),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
