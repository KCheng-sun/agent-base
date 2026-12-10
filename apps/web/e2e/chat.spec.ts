import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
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

const FINAL_TEXT = "现在是 **12:00**，通知已发出。\n\n- 已通知 1 人";
const NOTIFY_ARGS = { message: "退款已处理" };

// --- e2e 内桩服务：openai-compatible 模型 + 工具端点（get_time 普通，notify 敏感） ---
// 模型脚本：没调过 get_time → 调 get_time；挂了 notify 且没调过 → 调 notify；否则给最终回答。
// 用户消息里带「慢」字时，模型每次响应延迟 5 秒（用来制造"运行中刷新页面"的场景）。
let stubServer: Server;
let stubPort = 0;

function startStub(): Promise<void> {
  const json = (res: import("node:http").ServerResponse, body: unknown) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  stubServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/get_time") return json(res, { time: "12:00" });
      if (req.method === "POST" && req.url === "/notify") return json(res, { ok: true, echo: body });
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        const parsed = JSON.parse(body) as {
          messages: Array<{ role: string; content: unknown; tool_call_id?: string }>;
          tools?: Array<{ function: { name: string } }>;
        };
        const called = (id: string) => parsed.messages.some((m) => m.role === "tool" && m.tool_call_id === id);
        const hasNotify = parsed.tools?.some((t) => t.function.name === "notify") ?? false;
        const toolCall = (id: string, name: string, args: unknown) => ({
          role: "assistant",
          content: null,
          tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
        });
        const message = !called("call_get_time")
          ? toolCall("call_get_time", "get_time", {})
          : hasNotify && !called("call_notify")
            ? toolCall("call_notify", "notify", NOTIFY_ARGS)
            : { role: "assistant", content: FINAL_TEXT };
        const finishReason = message.content === null ? "tool_calls" : "stop";
        const reply = () =>
          json(res, {
            id: randomUUID(),
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: "chat",
            choices: [{ index: 0, message, finish_reason: finishReason }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          });
        const lastUser = [...parsed.messages].reverse().find((m) => m.role === "user");
        if (typeof lastUser?.content === "string" && lastUser.content.includes("慢")) setTimeout(reply, 5000);
        else reply();
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
}

// --- 真实 worker 进程（消费运行队列 + 内部事件流 9101） ---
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
      WORKER_EVENTS_PORT: "9101",
      WORKER_INTERNAL_TOKEN: "e2e-internal-token",
    },
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
}

test.beforeAll(startStub);
test.afterAll(async () => {
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
});

/** Windows 下 spawn 带 shell，kill() 只结束外层 shell，node 进程会漏下并继续轮询测试库：按进程树结束。 */
function killWorker(): void {
  if (!worker) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(worker.pid), "/T", "/F"], { stdio: "ignore" });
  else worker.kill();
}

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  stubPort = (stubServer.address() as { port: number }).port;
  killWorker();
  startWorker();
});

test.afterEach(killWorker);

/** 落一个智能体草稿：挂 get_time；withNotify 时再挂敏感工具 notify。返回智能体 id。 */
async function seedAgent(name: string, withNotify: boolean): Promise<string> {
  const providerId = randomUUID();
  const timeToolId = randomUUID();
  const notifyToolId = randomUUID();
  const agentId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', ${`http://127.0.0.1:${stubPort}/v1`}, ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  await db.execute(
    sql`insert into tools (id, name, description, kind, sensitive, input_schema, http_method, http_url, http_param_location)
        values (${timeToolId}::uuid, 'get_time', '查询当前时间', 'http', false, '{"type": "object", "properties": {}}'::jsonb, 'GET', ${`http://127.0.0.1:${stubPort}/get_time`}, 'query')`,
  );
  await db.execute(
    sql`insert into tools (id, name, description, kind, sensitive, input_schema, http_method, http_url, http_param_location)
        values (${notifyToolId}::uuid, 'notify', '发送通知（敏感）', 'http', true, ${JSON.stringify({ type: "object", properties: { message: { type: "string" } }, required: ["message"] })}::jsonb, 'POST', ${`http://127.0.0.1:${stubPort}/notify`}, 'body')`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, system_prompt, policy) values (${agentId}::uuid, ${name}, ${providerId}::uuid, 'chat', '你是助手。', ${JSON.stringify({ maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null })}::jsonb)`,
  );
  await db.execute(sql`insert into agent_tools (agent_id, tool_id) values (${agentId}::uuid, ${timeToolId}::uuid)`);
  if (withNotify) await db.execute(sql`insert into agent_tools (agent_id, tool_id) values (${agentId}::uuid, ${notifyToolId}::uuid)`);
  return agentId;
}

async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

test("入口与骨架：未发布没有「使用」；发布后进入整屏聊天页", async ({ page }) => {
  const agentId = await seedAgent("时间助手", false);
  await loginAs(page);

  await page.goto(`/agents/${agentId}`);
  await expect(page.getByRole("heading", { name: "时间助手" })).toBeVisible();
  await expect(page.getByRole("link", { name: "使用" })).toHaveCount(0);

  // 未发布直接访问 → 带回详情页
  await page.goto(`/agents/${agentId}/chat`);
  await expect(page).toHaveURL(new RegExp(`/agents/${agentId}$`));

  // 发布 → 详情页与列表卡片都出现「使用」
  await page.getByRole("button", { name: "发布" }).click();
  const useLink = page.getByRole("link", { name: "使用" });
  await expect(useLink).toBeVisible();
  await page.goto("/agents");
  await expect(page.getByRole("link", { name: "使用" })).toHaveCount(1);

  // 聊天页：整屏布局（没有后台顶栏）、头部带返回 / 生产版本 / 新对话
  await page.goto(`/agents/${agentId}`);
  await useLink.click();
  await expect(page).toHaveURL(new RegExp(`/agents/${agentId}/chat`));
  await expect(page.getByRole("link", { name: "时间助手" })).toBeVisible();
  await expect(page.getByText("生产版本 v1")).toBeVisible();
  await expect(page.getByRole("button", { name: "新对话" })).toBeVisible();
  await expect(page.getByRole("link", { name: "运行记录" })).toHaveCount(0);
  await expect(page.getByLabel("输入消息")).toBeVisible();

  // 不存在 → 404
  const missing = await page.goto(`/agents/${randomUUID()}/chat`);
  expect(missing?.status()).toBe(404);
});

/** 已发布智能体的聊天页。 */
async function openChat(page: Page, agentId: string): Promise<void> {
  await loginAs(page);
  expect((await page.request.post(`/api/agents/${agentId}/publish`)).status()).toBe(200);
  await page.goto(`/agents/${agentId}/chat`);
  await expect(page.getByLabel("输入消息")).toBeVisible();
}

test("对话与过程：发送 → 状态行与过程面板 → Markdown 回答；再问一轮继续追加", async ({ page }) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);

  const input = page.getByLabel("输入消息");
  await input.fill("慢慢告诉我现在几点？");
  await input.press("Enter");

  // 用户消息立即出现；运行中显示状态行且输入框禁用
  await expect(page.getByText("慢慢告诉我现在几点？")).toBeVisible();
  await expect(page.getByText("思考中…")).toBeVisible();
  await expect(input).toBeDisabled();

  // 过程：思考 → 调用工具 get_time → 思考，共 3 步；回答是渲染后的 Markdown
  await expect(page.getByText(/过程 · 3 步/)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toBeVisible({ timeout: 30_000 });
  // Markdown 列表要有圆点：Streamdown 输出的是 Tailwind 工具类，globals.css 必须让它被扫描到
  await expect(page.locator('[data-streamdown="list-item"]', { hasText: "已通知 1 人" })).toHaveCSS("list-style-type", "disc");
  await expect(page.getByText("思考中…")).toHaveCount(0);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("");

  // 展开面板看步骤
  await page.getByText(/过程 · 3 步/).click();
  await expect(page.getByText("调用工具 get_time", { exact: true })).toBeVisible();
  await expect(page.getByText("思考", { exact: true })).toHaveCount(2);

  // 第二轮：追加而不是替换
  await input.fill("再问一次");
  await input.press("Enter");
  await expect(page.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toHaveCount(2, { timeout: 30_000 });
});

test("审批：敏感工具 → 卡片 → 批准后继续并给出回答；拒绝后以失败结束", async ({ page }) => {
  const agentId = await seedAgent("通知助手", true);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");

  // 批准
  await input.fill("发个通知");
  await input.press("Enter");
  const approval = page.getByRole("region", { name: "待批准操作" });
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await expect(approval).toContainText("notify");
  await expect(approval).toContainText(JSON.stringify(NOTIFY_ARGS));
  await expect(input).toBeDisabled();
  await approval.getByRole("button", { name: "批准" }).click();
  await expect(page.getByText("已批准，继续执行…")).toBeVisible();
  await expect(approval).toHaveCount(0);
  await expect(page.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled();

  // 过程面板：思考、get_time、思考、notify（闸门 + 执行 + 返回合并为一条，标注已批准）、思考，共 5 步
  await page.getByText(/过程 · 5 步/).click();
  await expect(page.getByText("敏感 · 已批准")).toBeVisible();
  await expect(page.getByText("调用工具 notify", { exact: true })).toHaveCount(1);

  // 拒绝（第二轮）
  await input.fill("再发一个");
  await input.press("Enter");
  const approval2 = page.getByRole("region", { name: "待批准操作" });
  await expect(approval2).toBeVisible({ timeout: 30_000 });
  await approval2.getByRole("button", { name: "拒绝" }).click();
  await expect(page.getByText(/已拒绝执行 notify/)).toBeVisible();
  await expect(page.getByText(/运行失败/)).toHaveCount(0);
  await expect(input).toBeEnabled();
});

test("会话恢复：会话 id 在网址；运行中刷新能接上；刷新后对话仍在；新对话清空", async ({ page }) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");

  await input.fill("慢一点，现在几点？");
  await input.press("Enter");
  await expect(page).toHaveURL(/session=[0-9a-f-]{36}/);

  // 运行中刷新（等第一步到达，说明运行已创建）：还原出用户消息，重新接上流（状态行出现），回答随后到达
  await expect(page.getByText("调用工具 get_time…")).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByText("慢一点，现在几点？")).toBeVisible();
  await expect(page.getByText(/思考中…|调用工具 get_time…/)).toBeVisible();
  await expect(input).toBeDisabled();
  await expect(page.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled();

  // 完成后刷新：对话与过程都在
  await page.reload();
  await expect(page.getByText("慢一点，现在几点？")).toBeVisible();
  await expect(page.getByText(/过程 · 3 步/)).toBeVisible();
  await expect(page.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toBeVisible();

  // 新对话：清空并去掉 ?session
  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page).not.toHaveURL(/session=/);
  await expect(page.getByText(/开始和「时间助手」对话/)).toBeVisible();
});
