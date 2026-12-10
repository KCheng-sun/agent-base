import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDb } from "@agent-base/db";
import { resetDb } from "../tests/setup";
import { createCipher } from "@agent-base/core";
import { loadDotEnv } from "./env";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
const cipher = createCipher(process.env.MASTER_KEY!);

const WORKER_EVENTS_PORT = 9101;
const WORKER_INTERNAL_TOKEN = "e2e-internal-token";
const FINAL_TEXT = "退款已完成，共 200 元。";

// --- e2e 内桩服务：openai-compatible 模型 + 退款工具端点 ---
let stubServer: Server;
let stubPort = 0;

function startStub(): Promise<void> {
  stubServer = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/refund") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, echo: body }));
      });
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const msgs = (JSON.parse(body) as { messages: Array<{ role: string; content: unknown }> }).messages;
        // 工具结果已回传 → 出最终文本；否则先发起工具调用
        const toolResultSeen = msgs.some((m) => m.role === "tool");
        const payload = toolResultSeen
          ? { role: "assistant", content: FINAL_TEXT }
          : {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "call_1", type: "function", function: { name: "refund_api", arguments: '{"amount":200}' } }],
            };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: randomUUID(),
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: "chat",
            choices: [{ index: 0, message: payload, finish_reason: toolResultSeen ? "stop" : "tool_calls" }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
      });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
}

// --- 真实 worker 进程 ---
let worker: ChildProcess;

function startWorker(): void {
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
      WORKER_EVENTS_PORT: String(WORKER_EVENTS_PORT),
      WORKER_INTERNAL_TOKEN,
    },
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
}

async function seedAgent(): Promise<void> {
  const providerId = randomUUID();
  const toolId = randomUUID();
  const agentId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', ${`http://127.0.0.1:${stubPort}/v1`}, ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  await db.execute(
    sql`insert into tools (id, name, description, kind, sensitive, input_schema, http_method, http_url, http_param_location)
        values (${toolId}::uuid, 'refund_api', '退款', 'http', false, ${JSON.stringify({ type: "object", properties: { amount: { type: "number" } }, required: ["amount"] })}::jsonb, 'POST', ${`http://127.0.0.1:${stubPort}/refund`}, 'body')`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, system_prompt, policy) values (${agentId}::uuid, '退款客服', ${providerId}::uuid, 'chat', '你是退款专员。', ${JSON.stringify({ maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null })}::jsonb)`,
  );
  await db.execute(sql`insert into agent_tools (agent_id, tool_id) values (${agentId}::uuid, ${toolId}::uuid)`);
}

test.beforeAll(async () => {
  await startStub();
  stubPort = (stubServer.address() as { port: number }).port;
  startWorker();
});

test.afterAll(async () => {
  worker.kill();
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
});

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  await seedAgent();
});

async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

test("Playground：对桩模型对话，流式文本 + 工具折叠项；新对话清空", async ({ page }) => {
  await loginAs(page);
  await page.goto("/playground");
  await page.getByLabel("智能体").selectOption({ label: "退款客服" });
  await page.getByLabel("消息").fill("帮我退款");
  await page.getByRole("button", { name: "发送" }).click();

  // 流式文本出现（worker 轮询 200ms + SSE 代理）
  await expect(page.getByText(FINAL_TEXT)).toBeVisible({ timeout: 30_000 });
  // 步骤折叠项：模型调用 / 工具调用 / 工具结果
  await expect(page.locator('details[data-step-type="tool_call"]')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator('details[data-step-type="tool_result"]')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator('details[data-step-type="model_call"]')).toHaveCount(2, { timeout: 10_000 });

  // 新对话：清空上下文
  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page.getByText("发送消息开始对话。")).toBeVisible();
  await expect(page.getByText(FINAL_TEXT)).toHaveCount(0);
});
