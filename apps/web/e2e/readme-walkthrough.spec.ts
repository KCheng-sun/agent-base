import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDb } from "@agent-base/db";
import { resetDb } from "../tests/setup";
import { createCipher } from "@agent-base/core";
import { seedExampleData } from "../../../apps/worker/src/seed";
import { loadDotEnv } from "./env";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
const cipher = createCipher(process.env.MASTER_KEY!);

const FINAL_TEXT = "你好，我是示例智能体。";

// 桩模型：openai-compatible /chat/completions 固定回复
let stubServer: Server;
let stubPort = 0;

test.beforeAll(async () => {
  stubServer = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        void body;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: randomUUID(),
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: "chat",
            choices: [{ index: 0, message: { role: "assistant", content: FINAL_TEXT }, finish_reason: "stop" }],
            usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
          }),
        );
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
  stubPort = (stubServer.address() as { port: number }).port;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
});

// 真实 worker 进程（消费运行队列 + 内部事件流 9101）
let worker: ChildProcess;

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  // 首启种子（同 compose 的 seed 一次性服务）
  await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
  worker?.kill();
  worker = spawn("pnpm", ["exec", "tsx", "src/index.ts"], {
    cwd: path.resolve(import.meta.dirname, "../../../apps/worker"),
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL!,
      MASTER_KEY: process.env.MASTER_KEY!,
      WORKER_POLL_INTERVAL_MS: "200",
      WORKER_HEARTBEAT_INTERVAL_MS: "1000",
      WORKER_RECLAIM_THRESHOLD_MS: "30000",
      WORKER_CONCURRENCY: "1",
      WORKER_EVENTS_PORT: "9101",
      WORKER_INTERNAL_TOKEN: "e2e-internal-token",
    },
    stdio: "ignore",
    shell: process.platform === "win32",
  });
});

test.afterEach(() => {
  worker?.kill();
});

async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

test("README 最短路径：种子就位 → 建供应商 → 编辑示例智能体 → 发布 → API key 发起运行并查询", async ({ page, request }) => {
  await loginAs(page);

  // 1) 首启种子：智能体列表存在示例智能体草稿
  await expect(page.getByRole("link", { name: "示例智能体" })).toBeVisible({ timeout: 60_000 });

  // 2) 配模型供应商（页面表单，指向桩模型）
  await page.getByRole("link", { name: "模型供应商" }).click();
  await page.waitForLoadState("networkidle"); // dev 模式 hydration 会重挂载表单，填值前等它完成
  await page.getByLabel("名称").fill("stub-llm");
  await page.getByLabel("类型").selectOption("openai-compatible");
  await page.getByLabel("Base URL").fill(`http://127.0.0.1:${stubPort}/v1`);
  await page.getByLabel("API Key").fill("sk-readme-walkthrough");
  await page.getByLabel("模型 ID").fill("chat");
  await page.getByLabel("上下文窗口").fill("64000");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("heading", { name: "stub-llm" })).toBeVisible({ timeout: 60_000 });

  // 3) 编辑示例智能体：切换供应商与模型
  await page.getByRole("link", { name: "智能体" }).click();
  await page.getByRole("link", { name: "示例智能体" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });
  await page.locator("#edit-provider").selectOption({ label: "stub-llm" });
  await page.locator("#edit-model").selectOption("chat");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });

  // 4) 发布 v1
  await page.getByRole("button", { name: "发布" }).first().click();
  await expect(page.getByText("生产版本 v1")).toBeVisible({ timeout: 60_000 });

  // 5) 生成 API key（页面显示一次）
  await page.getByRole("button", { name: /生成|签发/ }).click();
  const keyText = await page.getByText(/^ak_/).first().textContent({ timeout: 60_000 });
  const apiKey = (keyText ?? "").trim();
  expect(apiKey).toMatch(/^ak_/);

  // 6) 外部调用：POST /v1 发起运行 → 轮询 GET /v1 查询结果
  const agentId = /\/agents\/([0-9a-f-]{36})$/.exec(page.url())![1]!;
  const startRes = await request.post(`/v1/agents/${agentId}/runs`, {
    headers: { authorization: `Bearer ${apiKey}` },
    data: { message: "你好" },
  });
  expect(startRes.status()).toBe(201);
  const { run_id: runId } = (await startRes.json()) as { run_id: string };

  let status = "";
  let finalOutput = "";
  for (let i = 0; i < 100; i++) {
    const res = await request.get(`/v1/runs/${runId}`, { headers: { authorization: `Bearer ${apiKey}` } });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { status: string; final_output: string | null };
    status = body.status;
    finalOutput = body.final_output ?? "";
    if (status === "succeeded" || status === "failed") break;
    await page.waitForTimeout(500);
  }
  expect(status).toBe("succeeded");
  expect(finalOutput).toContain(FINAL_TEXT);
});
