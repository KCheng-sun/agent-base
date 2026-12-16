import AxeBuilder from "@axe-core/playwright";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { createDb } from "@agent-base/db";
import { resetDb } from "../tests/setup";
import { loadDotEnv } from "./env";
import { sseCompletion } from "./stub-chat";

// 对应 openspec/changes/web-ui-redesign/specs/ui-quality-gates/spec.md
const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"];

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);

// 桩模型：openai-compatible /chat/completions 固定回复（SSE），用来造一条真实运行
let stub: Server;
let stubPort = 0;

test.beforeAll(async () => {
  stub = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      req.on("data", () => undefined);
      req.on("end", () => {
        sseCompletion(res, { content: "你好，我是示例智能体。" });
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  stubPort = (stub.address() as AddressInfo).port;
});

test.afterAll(() => {
  stub.closeAllConnections();
  stub.close();
});

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

/** 规格两条：axe 零违规；main 恰一个且不嵌套在其他地标内。 */
async function expectAccessible(page: Page, label: string) {
  expect.soft(await page.getByRole("main").count(), `${label}：main 地标数量`).toBe(1);
  const nested = await page.evaluate(() => !!document.querySelector("main")?.parentElement?.closest("nav, aside, header, footer, form, [role]"));
  expect.soft(nested, `${label}：main 嵌套在其他地标内`).toBe(false);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect.soft(
    results.violations.map((v) => `${v.id}（${v.help}）：${v.nodes.map((n) => n.target.join(" ")).join("，")}`),
    `${label}：axe 违规`,
  ).toEqual([]);
}

test("登录页：axe 零违规且 main 恰一个", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page, "/login");
});

test("后台各页：axe 零违规且 main 恰一个", async ({ page, request }) => {
  // dev 下串行访问 10 个页面，首次访问都要现编译：给足总预算（默认 90 秒不够）
  test.setTimeout(180_000);
  // 造数据：供应商 → 智能体 → 发布 → API key 发起一次运行；另加一个 Skill 与一个 HTTP 工具
  const { provider } = (await request
    .post("/api/model-providers", {
      data: { name: "stub", type: "openai-compatible", baseUrl: `http://127.0.0.1:${stubPort}/v1`, apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] },
    })
    .then((r) => r.json())) as { provider: { id: string } };
  const { agent } = (await request
    .post("/api/agents", { data: { name: "示例智能体", systemPrompt: "你是示例智能体。", providerId: provider.id, model: "chat" } })
    .then((r) => r.json())) as { agent: { id: string } };
  expect((await request.post(`/api/agents/${agent.id}/publish`)).status()).toBe(200);
  const { apiKey } = (await request.post(`/api/agents/${agent.id}/api-key`).then((r) => r.json())) as { apiKey: string };
  const { run_id: runId } = (await request
    .post(`/v1/agents/${agent.id}/runs`, { headers: { authorization: `Bearer ${apiKey}` }, data: { message: "你好" } })
    .then((r) => r.json())) as { run_id: string };
  for (let i = 0; i < 100; i++) {
    const run = (await request.get(`/v1/runs/${runId}`, { headers: { authorization: `Bearer ${apiKey}` } }).then((r) => r.json())) as { status: string };
    if (run.status === "succeeded" || run.status === "failed") break;
    await page.waitForTimeout(300);
  }
  // 这里没有 worker：给这条运行直接落三步（思考 → 工具调用 → 结果）并标为成功，详情页才有流程图可查
  await db.execute(sql`update runs set status = 'succeeded', finished_at = now() where id = ${runId}::uuid`);
  await db.execute(
    sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, tokens, model, input, output)
        values (${runId}::uuid, 1, 'model_call', now(), 100, '{"promptTokens": 10, "completionTokens": 5, "totalTokens": 15}'::jsonb, 'chat', null, '{"reasoning": "想一想", "toolCalls": [{"id": "t1", "name": "echo", "args": {"x": 1}}]}'::jsonb),
              (${runId}::uuid, 2, 'tool_call', now(), 0, null, null, '{"name": "echo", "args": {"x": 1}, "callId": "t1"}'::jsonb, null),
              (${runId}::uuid, 3, 'tool_result', now(), 5, null, null, '{"name": "echo", "args": {"x": 1}, "callId": "t1"}'::jsonb, '{"ok": true}')`,
  );
  expect((await request.post("/api/skills", { data: { name: "问候", body: "友好地打招呼。" } })).ok()).toBe(true);
  expect(
    (
      await request.post("/api/tools", {
        data: { name: "echo", method: "POST", url: "http://127.0.0.1:9099/echo", inputSchema: { type: "object" }, paramLocation: "body" },
      })
    ).ok(),
  ).toBe(true);

  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);

  for (const path of ["/agents", `/agents/${agent.id}`, `/agents/${agent.id}/chat`, "/sessions", "/runs", `/runs/${runId}`, "/evaluations", "/alerts", "/approvals", "/skills", "/model-providers", "/tools"]) {
    await test.step(path, async () => {
      await page.goto(path);
      // 软断言：某一页出问题时其余页面照常检查，报告里逐页列出
      await expect.soft(page.getByRole("main")).toBeVisible();
      // 页面标题恰一个（ui-design-system 标题层级）
      await expect.soft(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await page.waitForLoadState("networkidle");
      await expectAccessible(page, path);
    });
  }

  // 运行详情：流程图 / 列表两种视图与节点抽屉都要过无障碍检查；只用键盘能打开抽屉，Esc 关闭后焦点回到节点
  await page.goto(`/runs/${runId}`);
  const graph = page.getByRole("region", { name: "运行流程图" });
  await expect(graph.locator("[data-node-kind]").first()).toBeVisible({ timeout: 60_000 });
  await expectAccessible(page, `/runs/{id} 流程图`);
  const node = graph.locator("button[data-node-button]").first();
  await node.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expectAccessible(page, "/runs/{id} 节点抽屉");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(node).toBeFocused();
  // 点抽屉外的遮罩同样关闭并回焦
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(node).toBeFocused();
  await page.getByRole("button", { name: "列表" }).click();
  await expect(page.getByRole("button", { name: "列表" })).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page, "/runs/{id} 列表视图");
});
