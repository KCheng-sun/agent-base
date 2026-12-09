import { defineConfig } from "@playwright/test";
import { loadDotEnv } from "./e2e/env";

loadDotEnv();

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL 未设置");

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: "http://localhost:3100" },
  webServer: {
    command: "pnpm dev -p 3100",
    url: "http://localhost:3100/api/auth/me",
    reuseExistingServer: true,
    timeout: 180_000,
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      MASTER_KEY: "dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=",
      COOKIE_SECURE: "false",
      NODE_ENV: "development",
    },
  },
  globalSetup: "./e2e/global-setup.ts",
});
