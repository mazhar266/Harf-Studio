import { defineConfig } from "vitest/config";

// tests/e2e belongs to Playwright and is deliberately not matched here.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "packages",
          environment: "node",
          include: ["packages/*/test/**/*.test.{ts,tsx}"],
        },
      },
      {
        // Matches the "react-jsx" setting in apps/studio-web/tsconfig.json.
        test: {
          name: "apps",
          environment: "jsdom",
          include: ["apps/*/test/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
});
