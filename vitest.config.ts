import { defineConfig } from "vitest/config";

export default defineConfig({ test: {
  include: ["tests/*.test.ts"],
  // Only there to stop a test that hangs. A busy computer can take several times as long as a quiet one.
  testTimeout: 30_000,
} });
