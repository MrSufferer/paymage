import { defineConfig } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3300";
const baseURL = "http://127.0.0.1:" + port;
// Uses Playwright's own Chromium. Installed Chrome starts an updater that can
// keep the test run from exiting.
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 180000,
  expect: { timeout: 45000 },
  use: {
    baseURL,
    serviceWorkers: "block",
    actionTimeout: 45000,
  },
  webServer: {
    command: "npx next start -p " + port,
    url: baseURL,
    reuseExistingServer: false,
    // An empty value beats .env.local, so tests can never reach the real relayer.
    env: { RELAYER_API_KEY: "" },
  },
});
