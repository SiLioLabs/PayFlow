import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    exclude: ["node_modules/**", "dist/**", "e2e/**"],
    setupFiles: ["./src/setupTests.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.d.ts", "src/**/__tests__/**", "src/setupTests.ts"],
      reporter: ["text", "html", "lcov"],
      reportOnFailure: true,
      thresholds: {
        lines: 20,
        functions: 15,
        branches: 10,
        statements: 20,
        "src/hooks/**": {
          lines: 25,
          functions: 15,
          branches: 10,
          statements: 25,
        },
        "src/utils/**": {
          lines: 35,
          functions: 25,
          branches: 15,
          statements: 35,
        },
      },
    },
    environmentMatchGlobs: [
      // Conformance tests that read the filesystem run in Node, not jsdom.
      ["src/utils/*.test.ts", "node"],
      // Wallet adapter contract tests run in Node so they don't depend on
      // browser globals (window, localStorage) being present.
      ["src/services/wallets/**/*.test.ts", "node"],
      ["src/__tests__/errorCodes.test.ts", "node"],
    ],
    poolOptions: {
      threads: {
        maxThreads: undefined,
        minThreads: 1,
      },
      forks: {
        maxForks: undefined,
        minForks: 1,
      },
    },
  },
});