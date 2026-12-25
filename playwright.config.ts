import { defineConfig, devices } from "@playwright/test";

const ci = !!process.env.CI;
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  // The first start of a browser can be slow.
  timeout: 60_000,
  retries: ci ? 1 : 0,
  // Which test failed also shows on the page of the run, which anyone can read. The log asks for a login.
  reporter: ci ? [["list"], ["github"]] : "list",
  // The build server is small, and one test measures time.
  fullyParallel: !ci,
  workers: ci ? 1 : 4,
  use: {
    // A step that cannot be done fails soon, instead of using up the time of the whole test.
    actionTimeout: 15_000,
    ...devices["iPhone 15"],
    // Chromium at iPhone size. Real Safari behaviour still needs a real iPhone.
    browserName: "chromium",
    channel: ci ? undefined : "chrome",
    baseURL: "http://localhost:3100",
    // Tests replace answers of the server, which a service worker would hide. Only the offline tests allow it.
    serviceWorkers: "block",
  },
  webServer: [
    // The app without keys, as anyone who copies the project gets it.
    {
      command: "npm run start -- -p 3100",
      url: "http://localhost:3100",
      env: { CR_API_KEY: "", APP_PIN: "", GEMINI_API_KEY: "" },
      reuseExistingServer: !ci,
    },
    // The app with keys, connected to a local stand-in for the game API.
    { command: "node tests/e2e/mock-api.ts", url: "http://localhost:3199/stats.json", reuseExistingServer: !ci },
    {
      command: "npm run start -- -p 3101",
      url: "http://localhost:3101",
      env: {
        CR_API_KEY: "e2e-key",
        APP_PIN: "e2e-test-pin",
        CR_API_BASE: "http://localhost:3199/v1",
        GEMINI_API_KEY: "e2e-gemini-key",
        GEMINI_API_BASE: "http://localhost:3199/gemini",
        STATS_URL: "http://localhost:3199/stats.json",
      },
      reuseExistingServer: !ci,
    },
  ],
});
