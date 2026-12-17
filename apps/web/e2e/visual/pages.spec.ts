import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createDb } from "@agent-base/db";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { resetDb } from "../../tests/setup";
import { loadDotEnv } from "../env";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
// 注册 MCP 源会真的去连地址做工具发现：和 tools.spec 一样起一个真实的示例 MCP 服务。
// 端口写死：地址会出现在页面上，随机端口会让基线每次都不同
const MCP_PORT = 9555;
const mcp = createExampleMcpServer();

test.beforeAll(async () => {
  await new Promise<void>((resolve) => mcp.listen(MCP_PORT, "127.0.0.1", resolve));
});
test.afterAll(() => {
  mcp.closeAllConnections();
  mcp.close();
});
const mcpUrl = `http://127.0.0.1:${MCP_PORT}/mcp`;
// 基线要可重复：页面上出现的每个时间都写死成同一刻
const T = new Date("2026-01-15T08:30:00Z");
const STUB = { name: "stub-llm", type: "openai-compatible", baseUrl: "http://127.0.0.1:9099/v1", apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] };

// toHaveScreenshot 只等字体不等图片：品牌图首次请求时 dev 还在编译路由，截图会拍到裂图，先等所有图片加载完
const shot = async (page: Page, name: string) => {
  await page.waitForFunction(() => [...document.images].every((img) => img.complete && img.naturalWidth > 0));
  return expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
};

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

/** 等到真实内容出现（而不是骨架屏）且网络空闲再返回。只认可见元素：隐藏的原生 <option> 等也可能包含同样的文字。 */
async function open(page: Page, path: string, ready: string) {
  await page.goto(path);
  await expect(page.getByText(ready).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

async function postJson(request: APIRequestContext, path: string, data: unknown) {
  return (await request.post(path, { data }).then((r) => r.json())) as Record<string, unknown>;
}

/** 造一套有代表性的数据：供应商、一个已发布 + 一个草稿智能体、Skill、HTTP 工具、MCP 源、三条不同状态的运行。 */
async function seed(request: APIRequestContext) {
  const { provider } = (await postJson(request, "/api/model-providers", STUB)) as { provider: { id: string } };
  const { agent } = (await postJson(request, "/api/agents", {
    name: "退款客服", description: "处理 7 天内的退款申请", systemPrompt: "你是退款客服。", providerId: provider.id, model: "chat",
  })) as { agent: { id: string } };
  await request.post(`/api/agents/${agent.id}/publish`);
  await request.post("/api/agents", {
    data: { name: "周报助手", description: "根据本周运行记录生成周报草稿", systemPrompt: "你是周报助手。", providerId: provider.id, model: "chat" },
  });
  await request.post("/api/skills", { data: { name: "refund_policy", body: "# 退款政策\n\n7 天内可退。" } });
  await request.post("/api/tools", {
    data: { name: "查订单", method: "GET", url: "http://127.0.0.1:9099/orders", inputSchema: { type: "object" }, paramLocation: "query" },
  });
  await request.post("/api/tool-sources", { data: { name: "example-mcp", transport: "http", url: mcpUrl } });
  await db.execute(sql`update agent_versions set created_at = ${T}`);
  const [okId, failedId, runningId] = [randomUUID(), randomUUID(), randomUUID()];
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, token_usage, execution_ms, created_at, finished_at)
        values (${okId}::uuid, ${agent.id}::uuid, 'api', 'succeeded', '{}'::jsonb, '帮我退款', '退款已完成。', '{"totalTokens": 45}'::jsonb, 150, ${T}, ${T}),
               (${runningId}::uuid, ${agent.id}::uuid, 'api', 'running', '{}'::jsonb, '查一下订单', null, '{}'::jsonb, 0, ${T}, null)`,
  );
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, failure_reason, token_usage, execution_ms, created_at, finished_at)
        values (${failedId}::uuid, ${agent.id}::uuid, 'playground', 'failed', '{}'::jsonb, '帮我退款', 'timeout', '{"totalTokens": 5}'::jsonb, 30000, ${T}, ${T})`,
  );
  await db.execute(
    sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, tokens, model, input)
        values (${failedId}::uuid, 1, 'model_call', ${T}, 100, '{"promptTokens": 3, "completionTokens": 2, "totalTokens": 5}'::jsonb, 'chat', '{"messages": 1}'::jsonb),
               (${failedId}::uuid, 2, 'tool_call', ${T}, 30000, null, null, '{"name": "查订单", "args": {"orderId": "A-1024"}}'::jsonb)`,
  );
  return { agentId: agent.id as string, failedRunId: failedId };
}

test.describe("空状态", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetDb();
    await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
    await login(page);
  });

  test("模型供应商为空", async ({ page }) => {
    await open(page, "/model-providers", "还没有供应商");
    await shot(page, "model-providers-empty");
  });

  test("Skill 库为空", async ({ page }) => {
    await open(page, "/skills", "还没有 Skill");
    await shot(page, "skills-empty");
  });

  test("评测与告警为空", async ({ page }) => {
    await open(page, "/evaluations", "评测");
    await shot(page, "evaluations-empty");
    await open(page, "/alerts", "告警");
    await shot(page, "alerts-empty");
  });

  test("智能体为空（已有供应商）", async ({ page, request }) => {
    await postJson(request, "/api/model-providers", STUB);
    await open(page, "/agents", "还没有智能体");
    await shot(page, "agents-empty");
  });

  test("工具库为空", async ({ page }) => {
    await open(page, "/tools", "还没有工具");
    await shot(page, "tools-empty");
  });
});

test.describe("登录页与各后台页", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetDb();
    await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  });

  test("登录页", async ({ page }) => {
    await open(page, "/login", "登录");
    await shot(page, "login");
  });

  test("智能体列表、详情、对话页、运行记录与详情、Skill、供应商、工具库", async ({ page, request }) => {
    const { agentId, failedRunId } = await seed(request);
    await login(page);
    for (const [path, ready, name] of [
      ["/agents", "退款客服", "agents"],
      [`/agents/${agentId}`, "基本信息", "agent-detail"],
      [`/agents/${agentId}/chat`, "退款客服", "chat"],
      ["/runs", "退款客服", "runs"],
      [`/runs/${failedRunId}`, "运行失败", "run-detail"],
      ["/skills", "refund_policy", "skills"],
      ["/model-providers", "stub-llm", "model-providers"],
      ["/tools", "查订单", "tools"],
    ] as const) {
      await test.step(name, async () => {
        await open(page, path, ready);
        await shot(page, name);
      });
    }
  });

  test("会话记录", async ({ page, request }) => {
    const { agentId } = await seed(request);
    // 一段两轮的对话：时间同样写死；在其它基线拍完后单独造，不影响运行记录页的基线
    const sessionId = randomUUID();
    await db.execute(
      sql`insert into conversations (id, agent_id, title, mode, created_at, updated_at) values (${sessionId}::uuid, ${agentId}::uuid, '7 天前的订单能退吗', 'chat', ${T}, ${T})`,
    );
    await db.execute(
      sql`insert into runs (id, agent_id, session_id, mode, status, policy, input, final_output, token_usage, execution_ms, created_at, finished_at)
        values (${randomUUID()}::uuid, ${agentId}::uuid, ${sessionId}::uuid, 'chat', 'succeeded', '{}'::jsonb, '7 天前的订单能退吗', '7 天内的订单可以退款，需要提供订单号。', '{"totalTokens": 45}'::jsonb, 420, ${T}, ${T}),
               (${randomUUID()}::uuid, ${agentId}::uuid, ${sessionId}::uuid, 'chat', 'succeeded', '{}'::jsonb, '订单号 A-1024', '已为你提交退款申请。', '{"totalTokens": 60}'::jsonb, 510, ${T}, ${T})`,
    );
    await login(page);
    await open(page, "/sessions", "7 天前的订单能退吗");
    await shot(page, "sessions");
  });
});
