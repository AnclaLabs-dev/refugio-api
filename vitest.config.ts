import { defineConfig } from "vitest/config";
import { resolveTestDatabaseUrl } from "./tests/test-database";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: resolveTestDatabaseUrl(),
      FIREBASE_SERVICE_ACCOUNT: "{}",
    },
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    fileParallelism: false,
    testTimeout: 20000,
  },
});
