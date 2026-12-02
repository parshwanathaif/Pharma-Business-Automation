import { defineConfig } from "vitest/config";

const root = new URL(".", import.meta.url).pathname;
const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgresql://pls:pls_dev_password@localhost:5432/pls_test?schema=public";

export default defineConfig({
  resolve: { alias: { "@": root + "src", "server-only": root + "tests/support/empty.ts" } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 120000,
    fileParallelism: false,
    globalSetup: ["tests/support/global-setup.ts"],
    env: {
      DATABASE_URL: TEST_DB,
      APP_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      STORAGE_LOCAL_DIR: "/tmp/pls-test-storage",
      ANTHROPIC_API_KEY: "",
      CLAMAV_HOST: "",
    },
  },
});
