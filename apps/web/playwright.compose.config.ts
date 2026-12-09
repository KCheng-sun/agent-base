import { defineConfig } from "@playwright/test";
import { loadDotEnv } from "./e2e/env";

loadDotEnv();

/**
 * 14.1 全链路 e2e：跑在真实 docker compose 栈上（postgres / phoenix / migrate / seed /
 * web / worker / example-mcp / stub-model）。启动慢（含镜像构建），与常规 dev-server
 * e2e 分开：`pnpm --filter @agent-base/web test:e2e:compose`。
 */
export default defineConfig({
  testDir: "./e2e/compose",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: process.env.COMPOSE_WEB_URL ?? "http://localhost:3000" },
  globalSetup: "./e2e/compose/global-setup.ts",
  globalTeardown: "./e2e/compose/global-teardown.ts",
});
