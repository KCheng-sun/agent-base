import { createServer } from "node:net";
import { defineConfig } from "@playwright/test";
import { loadDotEnv } from "./e2e/env";

loadDotEnv();

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL 未设置");
// 未指定时自动挑一个空闲端口，多个 worktree 并行跑 e2e 互不干扰
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}
// worker 内部事件流端口/令牌（e2e 专用，playground.spec.ts 启动真实 worker 进程）
const E2E_WORKER_PORT = Number(process.env.E2E_WORKER_PORT ?? 9101);
const E2E_WORKER_TOKEN = "e2e-internal-token";
const PORT = Number(process.env.E2E_PORT ?? (await freePort()));
// 每个 worker 进程会重新 import 本配置：把选定端口写回环境变量，保证 baseURL 与 webServer 一致
process.env.E2E_PORT = String(PORT);

export default defineConfig({
  testDir: "./e2e",
  // compose 用例跑在真实 compose 栈上且会清空栈内数据，只能经 test:e2e:compose 单独跑
  // compose 与截图基线各有独立配置，分别经 test:e2e:compose / test:e2e:visual 单独跑
  testIgnore: ["**/compose/**", "**/visual/**"],
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `pnpm dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/auth/me`,
    reuseExistingServer: true,
    timeout: 180_000,
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      MASTER_KEY: "dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=",
      COOKIE_SECURE: "false",
      NODE_ENV: "development",
      // Playground SSE 代理 → worker 内部事件流（playground.spec.ts 启动 worker）
      WORKER_URL: `http://127.0.0.1:${E2E_WORKER_PORT}`,
      WORKER_INTERNAL_TOKEN: E2E_WORKER_TOKEN,
      // e2e 里的假地址（stub 模型、示例 MCP、不解析的 example.com）走 SSRF 放行名单
      OUTBOUND_ALLOW_PRIVATE_HOSTS: "localhost,127.0.0.1,stub,x,api.example.com,example.com",
    },
  },
  globalSetup: "./e2e/global-setup.ts",
});
