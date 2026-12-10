import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { resetDb } from "../tests/setup";

// 对应 openspec/changes/web-ui-redesign/specs/ui-quality-gates/spec.md
const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"];

// 桩模型：openai-compatible /chat/completions 固定回复，用来造一条真实运行
let stub: Server;
let stubPort = 0;

test.beforeAll(async () => {
  stub = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      req.on("data", () => undefined);
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `chatcmpl-${randomUUID()}`,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: "chat",
            choices: [{ index: 0, message: { role: "assistant", content: "你好，我是示例智能体。" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
          }),
        );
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
  // dev 下串行访问 9 个页面，首次访问都要现编译：给足总预算（默认 90 秒不够）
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

  for (const path of ["/agents", `/agents/${agent.id}`, `/agents/${agent.id}/chat`, "/runs", `/runs/${runId}`, "/playground", "/skills", "/model-providers", "/tools"]) {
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
});
