import { defineConfig, devices } from "@playwright/test";

const ci = !!process.env.CI;
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  // The first start of a browser can be slow.
  timeout: 60_000,
  retries: ci ? 1 : 0,
  use: {
    ...devices["iPhone 15"],
    // Chromium at iPhone size. Real Safari behaviour still needs a real iPhone.
    browserName: "chromium",
    channel: ci ? undefined : "chrome",
    baseURL: "http://localhost:3100",
  },
  webServer: { command: "npm run start -- -p 3100", url: "http://localhost:3100", reuseExistingServer: !ci },
});
