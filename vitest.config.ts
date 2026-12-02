import { defineConfig } from "vitest/config";
import { resolveTestDatabaseUrl } from "./tests/test-database";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: resolveTestDatabaseUrl(),
      FIREBASE_SERVICE_ACCOUNT: "{}",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
    },
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    fileParallelism: false,
    testTimeout: 20000,
  },
});
