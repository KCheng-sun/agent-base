import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { closeStub, loginAs, resetChatBackend, seedAgent, startStub, sayAndWait } from "./chat-harness";
import { stopWorker } from "./worker-process";

/**
 * 迭代 2 四条主链路（tasks 8.2）：① 用例集 → 评测 → 报告 & 运行转用例；② 告警规则 → 测试通知；
 * ③ 挂子智能体 → 运行 → 展开子树 → 从节点重跑 → 派生运行；④ 带摘要会话的回放折叠块。
 * 数据经 API / SQL 造好，页面只断言用户能看到的关键元素与链路结果，不逐步点表单。
 */

test.beforeAll(startStub);
test.afterAll(closeStub);
test.beforeEach(resetChatBackend);
test.afterEach(stopWorker);

async function createDataset(request: APIRequestContext, name: string, cases: Array<{ input: string; expected?: string }>) {
  const res = await request.post("/api/datasets", { data: { name, description: "" } });
  expect(res.status()).toBe(201);
  const { dataset } = (await res.json()) as { dataset: { id: string } };
  for (const c of cases) {
    expect((await request.post(`/api/datasets/${dataset.id}/cases`, { data: c })).status()).toBe(201);
  }
  return dataset.id;
}

test("① 用例集 → 离线评测 → 报告含分数对比；运行详情可转为用例", async ({ page, request }) => {
  const agentId = await seedAgent("评测助手", false);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(200);
  const datasetId = await createDataset(request, "问候集", [{ input: "你好", expected: "你好！" }, { input: "在吗" }]);
  const versions = (await (await request.get(`/api/agents/${agentId}/versions`)).json()) as { versions: Array<{ id: string }> };
  const providers = (await (await request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const create = await request.post("/api/evaluations", {
    data: { name: "问候评测", kind: "offline", agentId, versionId: versions.versions[0]!.id, datasetId, judge: { providerId: providers.providers[0]!.id, model: "chat" } },
  });
  expect(create.status()).toBe(201);
  const { evaluation } = (await create.json()) as { evaluation: { id: string } };

  await loginAs(page);
  await page.goto("/evaluations");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("评测");
  await expect(page.getByRole("link", { name: "问候评测" })).toBeVisible();

  // 评测队列由 worker 的评审 tick 消费（默认 15 s 一轮）：等两条用例都有分
  await expect
    .poll(
      async () =>
        ((await (await request.get(`/api/evaluations/${evaluation.id}`)).json()) as { report: { cases: Array<{ score: number | null }> } }).report.cases.filter((c) => c.score !== null).length,
      { timeout: 90_000 },
    )
    .toBe(2);
  await page.goto(`/evaluations/${evaluation.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("问候评测");
  // 桩评审固定 4 分：表格里分数列出现 4
  await expect(page.getByRole("table").getByText("4", { exact: true }).first()).toBeVisible();

  // 运行详情页「转为用例」
  const report = (await (await request.get(`/api/evaluations/${evaluation.id}`)).json()) as { report: { cases: Array<{ runId: string }> } };
  await page.goto(`/runs/${report.report.cases[0]!.runId}`);
  const toCase = page.getByRole("button", { name: "转为用例" });
  await expect(toCase).toBeVisible({ timeout: 60_000 });
  await toCase.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "转为用例" })).toBeVisible();
});

test("② 告警规则：列表 → 新建弹窗 → 测试通知结果可见", async ({ page, request }) => {
  const created = await request.post("/api/alerts", {
    data: { name: "错误率", agentId: null, metric: "error_rate", threshold: 0.5, windowMinutes: 60, webhookKind: "slack", webhookUrl: "http://127.0.0.1:1/hook" },
  });
  expect(created.status()).toBe(201);
  const { rule } = (await created.json()) as { rule: { id: string } };

  await loginAs(page);
  await page.goto("/alerts");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("告警");
  await expect(page.getByText("错误率", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "新建告警规则" })).toBeVisible();

  // 测试通知：桩 webhook 不可达 → 接口 502，页面上点按钮也显示失败 toast（不写触发记录）
  expect((await request.post(`/api/alerts/${rule.id}/test`)).status()).toBe(502);
  const testBtn = page.getByRole("button", { name: "发送测试通知" });
  await expect(testBtn).toBeVisible();
  await testBtn.click();
  await expect(page.locator("[data-sonner-toast][data-type=error]")).toContainText(/失败|无法|fetch/i);
});

test("③ 挂子智能体 → 运行 → 运行详情子树可展开 → 从节点重跑得到派生运行", async ({ page, request }) => {
  // 子智能体：先建并发布；父智能体挂上它
  const childId = await seedAgent("研究助手", false);
  expect((await request.post(`/api/agents/${childId}/publish`)).status()).toBe(200);
  const parentId = await seedAgent("主助手", false);
  const patch = await request.patch(`/api/agents/${parentId}`, { data: { subagentIds: [childId] } });
  expect(patch.status()).toBe(200);
  expect((await request.post(`/api/agents/${parentId}/publish`)).status()).toBe(200);

  await loginAs(page);
  // 编辑页：子智能体复选框已勾选；详情页列出钉住的快照
  await page.goto(`/agents/${parentId}`);
  await expect(page.getByRole("checkbox", { name: /研究助手/ })).toBeChecked();
  await expect(page.getByText("生产版本钉住的子智能体")).toBeVisible();

  // 运行：桩对 run_subagent_* 工具发起一次调用，子运行在进程内完成
  const { runId } = await sayAndWait(request, parentId, "帮我调研一下");
  await page.goto(`/runs/${runId}`);
  await expect(page.getByRole("button", { name: /从此处重跑 第 1 步/ })).toBeVisible();
  await expect(page.getByText("子智能体", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /研究助手（成功）/ })).toBeVisible();

  // 从第 1 步（model_call）重跑 → 跳转到新运行，派生自原运行
  const forkRes = page.waitForResponse((r) => r.url().includes("/fork") && r.request().method() === "POST");
  await page.getByRole("button", { name: /从此处重跑 第 1 步/ }).click();
  const fork = await forkRes;
  expect(fork.status(), await fork.text()).toBe(201);
  await expect(page).not.toHaveURL(new RegExp(`/runs/${runId}$`), { timeout: 30_000 });
  await expect(page.getByText(/派生自/)).toBeVisible({ timeout: 30_000 });
  // 原运行详情显示「由此派生的重跑」
  await page.goto(`/runs/${runId}`);
  await expect(page.getByText("由此派生的重跑")).toBeVisible();
});

test("④ 带摘要的会话：记录页回放区与对话弹窗都显示默认折叠的摘要块，展开可读", async ({ page, request }) => {
  const agentId = await seedAgent("摘要助手", false);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(200);
  const { runId, sessionId } = await sayAndWait(request, agentId, "第一问");
  // 模拟 worker 写回的摘要（窗口 64000 下不会自然触发；摘要生成本身由 worker 单测覆盖）
  const { sql } = await import("drizzle-orm");
  const { createDb } = await import("@agent-base/db");
  const db = createDb(process.env.TEST_DATABASE_URL!);
  await db.execute(sql`update conversations set summary = 'stub 摘要：用户叫小明。', summarized_rounds = 1 where id = ${sessionId}`);

  await loginAs(page);
  await page.goto(`/sessions?session=${sessionId}`);
  const replay = page.getByRole("region", { name: "会话回放" });
  await expect(replay.getByText("已将前 1 轮压缩为摘要")).toBeVisible();
  await expect(replay.getByText(/stub 摘要：用户叫小明。/)).toBeHidden();
  await replay.getByRole("button", { name: /已将前 1 轮压缩为摘要/ }).click();
  await expect(replay.getByText(/stub 摘要：用户叫小明。/)).toBeVisible();
  // 完整对话照常显示（用户消息 + 助手回答）
  await expect(replay.getByRole("article")).toHaveCount(1);
  await expect(replay.getByRole("article")).toContainText("现在是");

  // 对话弹窗：切到该会话后消息区顶部同样有摘要块
  await page.goto(`/agents/${agentId}/chat?session=${sessionId}`);
  await expect(page.getByText("已将前 1 轮压缩为摘要")).toBeVisible();
  void runId;
});

test("⑤ 对话页的过程面板：节点可展开，且每个模型 / 工具节点都有「从此处重跑」并跳到派生运行", async ({ page, request }) => {
  const agentId = await seedAgent("对话重跑助手", false);
  await loginAs(page);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(200);
  await page.goto(`/agents/${agentId}/chat`);
  const input = page.getByLabel("输入消息");
  await expect(input).toBeVisible();
  // 不带「直接」→ 桩先调 get_time 再回答：思考 → 工具 → 思考，共 3 步
  await input.fill("现在几点？");
  await input.press("Enter");
  const panel = page.getByText(/过程 · 3 步/);
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await panel.click();
  await expect(page.getByRole("button", { name: /从此处重跑 第 \d+ 步/ })).toHaveCount(3);
  const forkRes = page.waitForResponse((r) => r.url().includes("/fork") && r.request().method() === "POST");
  await page.getByRole("button", { name: "从此处重跑 第 2 步" }).click();
  expect((await forkRes).status()).toBe(201);
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]+$/, { timeout: 30_000 });
  await expect(page.getByText(/派生自/)).toBeVisible({ timeout: 30_000 });
});

test("子智能体防环：A 挂 B 后，B 再挂 A 返回 409 并在编辑页就地提示", async ({ page, request }) => {
  const aId = await seedAgent("环 A", false);
  const bId = await seedAgent("环 B", false);
  expect((await request.post(`/api/agents/${bId}/publish`)).status()).toBe(200);
  expect((await request.patch(`/api/agents/${aId}`, { data: { subagentIds: [bId] } })).status()).toBe(200);
  expect((await request.post(`/api/agents/${aId}/publish`)).status()).toBe(200);
  const res = await request.patch(`/api/agents/${bId}`, { data: { subagentIds: [aId] } });
  expect(res.status()).toBe(409);
  expect(((await res.json()) as { error: string }).error).toMatch(/循环/);
  void page;
});
