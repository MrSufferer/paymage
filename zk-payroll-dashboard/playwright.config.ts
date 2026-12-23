import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3300";
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 180000,
  expect: { timeout: 45000 },
  use: {
    baseURL,
    channel: "chrome",
    serviceWorkers: "block",
    actionTimeout: 45000,
  },
  webServer: {
    command: "npm run start",
    url: baseURL,
    reuseExistingServer: false,
  },
});
