import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/shared-core/tests/**/*.test.ts",
      "apps/windows-desktop/src/**/*.test.ts",
      "apps/web-extension/src/**/*.test.ts",
    ],
    environment: "node",
  },
});
