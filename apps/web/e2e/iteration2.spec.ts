import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  closeStub,
  loginAs,
  openProcessPanel,
  resetChatBackend,
  seedAgent,
  startStub,
  sayAndWait,
} from "./chat-harness";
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

async function createDataset(
  request: APIRequestContext,
  name: string,
  cases: Array<{ input: string; expected?: string }>,
) {
  const res = await request.post("/api/datasets", {
    data: { name, description: "" },
  });
  expect(res.status()).toBe(201);
  const { dataset } = (await res.json()) as { dataset: { id: string } };
  for (const c of cases) {
    expect(
      (
        await request.post(`/api/datasets/${dataset.id}/cases`, { data: c })
      ).status(),
    ).toBe(201);
  }
  return dataset.id;
}

test("① 用例集 → 离线评测 → 报告含分数对比；运行详情可转为用例", async ({
  page,
  request,
}) => {
  const agentId = await seedAgent("评测助手", false);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(
    200,
  );
  const datasetId = await createDataset(request, "问候集", [
    { input: "你好", expected: "你好！" },
    { input: "在吗" },
  ]);
  const versions = (await (
    await request.get(`/api/agents/${agentId}/versions`)
  ).json()) as { versions: Array<{ id: string }> };
  const providers = (await (
    await request.get("/api/model-providers")
  ).json()) as { providers: Array<{ id: string }> };
  const create = await request.post("/api/evaluations", {
    data: {
      name: "问候评测",
      kind: "offline",
      agentId,
      versionId: versions.versions[0]!.id,
      datasetId,
      judge: { providerId: providers.providers[0]!.id, model: "chat" },
    },
  });
  expect(create.status()).toBe(201);
  const { evaluation } = (await create.json()) as {
    evaluation: { id: string };
  };

  await loginAs(page);
  await page.goto("/evaluations");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("评测");
  await expect(page.getByRole("link", { name: "问候评测" })).toBeVisible();

  // 评测队列由 worker 的评审 tick 消费（默认 15 s 一轮）：等两条用例都有分
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/evaluations/${evaluation.id}`)
          ).json()) as {
            report: { cases: { items: Array<{ score: number | null }> } };
          }
        ).report.cases.items.filter((c) => c.score !== null).length,
      { timeout: 90_000 },
    )
    .toBe(2);
  await page.goto(`/evaluations/${evaluation.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("问候评测");
  // 桩评审固定 4 分：表格里分数列出现 4
  await expect(
    page.getByRole("table").getByText("4", { exact: true }).first(),
  ).toBeVisible();

  // 运行详情页「转为用例」
  const report = (await (
    await request.get(`/api/evaluations/${evaluation.id}`)
  ).json()) as { report: { cases: { items: Array<{ runId: string }> } } };
  await page.goto(`/runs/${report.report.cases.items[0]!.runId}`);
  const toCase = page.getByRole("button", { name: "转为用例" });
  await expect(toCase).toBeVisible({ timeout: 60_000 });
  await toCase.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "转为用例" }),
  ).toBeVisible();
});

test("② 告警规则：列表 → 新建弹窗 → 测试通知结果可见", async ({
  page,
  request,
}) => {
  const created = await request.post("/api/alerts", {
    data: {
      name: "错误率",
      agentId: null,
      metric: "error_rate",
      threshold: 0.5,
      windowMinutes: 60,
      webhookKind: "slack",
      webhookUrl: "http://127.0.0.1:1/hook",
    },
  });
  expect(created.status()).toBe(201);
  const { rule } = (await created.json()) as { rule: { id: string } };

  await loginAs(page);
  await page.goto("/alerts");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("告警");
  await expect(page.getByText("错误率", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "新建告警规则" }),
  ).toBeVisible();

  // 测试通知：桩 webhook 不可达 → 接口 502，页面上点按钮也显示失败 toast（不写触发记录）
  expect((await request.post(`/api/alerts/${rule.id}/test`)).status()).toBe(
    502,
  );
  const testBtn = page.getByRole("button", { name: "发送测试通知" });
  await expect(testBtn).toBeVisible();
  await testBtn.click();
  await expect(
    page.locator("[data-sonner-toast][data-type=error]"),
  ).toContainText(/失败|无法|fetch/i);

  // 待审批运行数：指标可选，时间窗禁用，阈值必须是不小于 0 的整数（-1 就地报错），创建后列表显示指标文案
  await page.getByRole("button", { name: "新建告警规则" }).click();
  await page.getByLabel("规则名称").fill("待审批提醒");
  await page.getByLabel("指标", { exact: true }).click();
  await page.getByRole("option", { name: "待审批运行数" }).click();
  await expect(page.getByLabel("时间窗（分钟）")).toBeDisabled();
  await expect(page.getByLabel("阈值")).toHaveValue("0.2");
  await page.getByLabel("阈值").fill("-1");
  await page.getByLabel("Webhook 地址").fill("http://127.0.0.1:1/hook");
  await page.getByRole("button", { name: "创建" }).click();
  await expect(page.getByRole("alert")).toContainText("不小于 0 的整数");
  await page.getByLabel("阈值").fill("0");
  await page.getByRole("button", { name: "创建" }).click();
  await expect(page.getByText("已创建告警规则「待审批提醒」")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("待审批运行数", { exact: true }).first()).toBeVisible();
});

test("③ 挂子智能体 → 运行 → 运行详情子树可展开 → 从节点重跑得到派生运行", async ({
  page,
  request,
}) => {
  // 子智能体：先建并发布；父智能体挂上它
  const childId = await seedAgent("研究助手", false);
  expect((await request.post(`/api/agents/${childId}/publish`)).status()).toBe(
    200,
  );
  const parentId = await seedAgent("主助手", false);
  const patch = await request.patch(`/api/agents/${parentId}`, {
    data: { subagentIds: [childId] },
  });
  expect(patch.status()).toBe(200);
  expect((await request.post(`/api/agents/${parentId}/publish`)).status()).toBe(
    200,
  );

  await loginAs(page);
  // 编辑页：子智能体复选框已勾选；详情页列出钉住的快照
  await page.goto(`/agents/${parentId}`);
  await expect(page.getByRole("checkbox", { name: /研究助手/ })).toBeChecked();
  await expect(page.getByText("生产版本钉住的子智能体")).toBeVisible();

  // 运行：桩对 run_subagent_* 工具发起一次调用，子运行在进程内完成
  const { runId } = await sayAndWait(request, parentId, "帮我调研一下");
  await page.goto(`/runs/${runId}`);
  const graph = page.getByRole("region", { name: "运行流程图" });
  await expect(graph.locator("[data-node-kind]").first()).toBeVisible();
  await expect(graph.getByText(/^子智能体 · /)).toBeVisible();
  await expect(
    page.getByRole("link", { name: /研究助手（成功）/ }),
  ).toBeVisible();

  // 子智能体容器框默认展开：带标题的框里直接画出子运行流程，框内有「打开子运行」；可收起再展开
  const frame = graph.locator("[data-subagent-frame]");
  await expect(frame).toContainText("子智能体 · ");
  await expect(frame.locator("[data-node-kind]").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(frame.getByRole("link", { name: "打开子运行" })).toBeVisible();
  await frame.getByRole("button", { name: "收起子流程" }).click();
  await expect(frame).toContainText("展开后在这里画出子运行的流程");
  await frame.getByRole("button", { name: "展开子流程" }).click();
  await expect(frame.locator("[data-node-kind]").first()).toBeVisible({
    timeout: 30_000,
  });

  // 点第 1 步（model_call）节点开抽屉，抽屉里「从此处重跑」→ 跳转到新运行，派生自原运行
  await graph
    .getByRole("list", { name: "运行流程", exact: true })
    .locator('[data-node-kind="model"][data-seq="1"] button[data-node-button]')
    .first()
    .click();
  const drawer = page.getByRole("dialog");
  await expect(
    drawer.getByRole("button", { name: /从此处重跑 第 1 步/ }),
  ).toBeVisible();
  const forkRes = page.waitForResponse(
    (r) => r.url().includes("/fork") && r.request().method() === "POST",
  );
  await drawer.getByRole("button", { name: /从此处重跑 第 1 步/ }).click();
  const fork = await forkRes;
  expect(fork.status(), await fork.text()).toBe(201);
  await expect(page).not.toHaveURL(new RegExp(`/runs/${runId}$`), {
    timeout: 30_000,
  });
  await expect(page.getByText(/派生自/)).toBeVisible({ timeout: 30_000 });
  // 原运行详情显示「由此派生的重跑」
  await page.goto(`/runs/${runId}`);
  await expect(page.getByText("由此派生的重跑")).toBeVisible();
});

test("④ 带摘要的会话：记录页回放区与对话弹窗都显示默认折叠的摘要块，展开可读", async ({
  page,
  request,
}) => {
  const agentId = await seedAgent("摘要助手", false);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(
    200,
  );
  const { runId, sessionId } = await sayAndWait(request, agentId, "第一问");
  // 模拟 worker 写回的摘要（窗口 64000 下不会自然触发；摘要生成本身由 worker 单测覆盖）
  const { sql } = await import("drizzle-orm");
  const { createDb } = await import("@agent-base/db");
  const db = createDb(process.env.TEST_DATABASE_URL!);
  await db.execute(
    sql`update conversations set summary = 'stub 摘要：用户叫小明。', summarized_rounds = 1 where id = ${sessionId}`,
  );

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

test("⑤ 对话页的过程面板：节点可展开，且每个模型 / 工具节点都有「从此处重跑」并跳到派生运行", async ({
  page,
  request,
}) => {
  const agentId = await seedAgent("对话重跑助手", false);
  await loginAs(page);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(
    200,
  );
  await page.goto(`/agents/${agentId}/chat`);
  const input = page.getByLabel("输入消息");
  await expect(input).toBeVisible();
  // 不带「直接」→ 桩先调 get_time 再回答：思考 → 工具 → 思考，共 3 步
  await input.fill("现在几点？");
  await input.press("Enter");
  await openProcessPanel(page, 4);
  // 列表视图里 4 行（思考 → 工具 → 思考 → 最终回答），每个模型 / 工具行都有「从此处重跑」
  const panel = page.getByText(/过程 · 4 步/).locator("xpath=ancestor::details[1]");
  await expect(panel.locator("summary").filter({ hasNotText: "过程 ·" })).toHaveCount(4);
  // 展开第 2 步（工具）那一行，行内有「从此处重跑」
  const row = panel.locator("details[data-seq='2']");
  await row.locator(":scope > summary").click();
  const forkRes = page.waitForResponse(
    (r) => r.url().includes("/fork") && r.request().method() === "POST",
  );
  await row.getByRole("button", { name: "从此处重跑 第 2 步" }).click();
  expect((await forkRes).status()).toBe(201);
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]+$/, { timeout: 30_000 });
  await expect(page.getByText(/派生自/)).toBeVisible({ timeout: 30_000 });
});

test("子智能体防环：A 挂 B 后，B 再挂 A 返回 409 并在编辑页就地提示", async ({
  page,
  request,
}) => {
  const aId = await seedAgent("环 A", false);
  const bId = await seedAgent("环 B", false);
  expect((await request.post(`/api/agents/${bId}/publish`)).status()).toBe(200);
  expect(
    (
      await request.patch(`/api/agents/${aId}`, {
        data: { subagentIds: [bId] },
      })
    ).status(),
  ).toBe(200);
  expect((await request.post(`/api/agents/${aId}/publish`)).status()).toBe(200);
  const res = await request.patch(`/api/agents/${bId}`, {
    data: { subagentIds: [aId] },
  });
  expect(res.status()).toBe(409);
  expect(((await res.json()) as { error: string }).error).toMatch(/循环/);
  void page;
});

test("⑥ 编辑评测：在线评测改名称 / 评分标准后列表回读新值；离线评测只能改名（接口 409、弹窗只有名称）", async ({
  page,
  request,
}) => {
  const agentId = await seedAgent("编辑评测助手", false);
  expect((await request.post(`/api/agents/${agentId}/publish`)).status()).toBe(
    200,
  );
  const datasetId = await createDataset(request, "编辑集", [{ input: "你好" }]);
  const versions = (await (
    await request.get(`/api/agents/${agentId}/versions`)
  ).json()) as { versions: Array<{ id: string }> };
  const providers = (await (
    await request.get("/api/model-providers")
  ).json()) as { providers: Array<{ id: string }> };
  const judge = { providerId: providers.providers[0]!.id, model: "chat" };
  const online = await request.post("/api/evaluations", {
    data: {
      name: "在线抽样",
      kind: "online",
      agentId,
      sampleRate: 0.2,
      judge,
      rubric: "旧标准",
    },
  });
  expect(online.status()).toBe(201);
  const offline = await request.post("/api/evaluations", {
    data: {
      name: "离线评测",
      kind: "offline",
      agentId,
      versionId: versions.versions[0]!.id,
      datasetId,
      judge,
    },
  });
  const offlineId = ((await offline.json()) as { evaluation: { id: string } })
    .evaluation.id;

  // 离线：接口改 judge → 409，配置不变
  const conflict = await request.patch(`/api/evaluations/${offlineId}`, {
    data: {
      name: "离线评测",
      judge: { providerId: judge.providerId, model: "judge-2" },
    },
  });
  expect(conflict.status()).toBe(409);
  expect(((await conflict.json()) as { error: string }).error).toBe(
    "离线评测已结束，只能改名",
  );

  await loginAs(page);
  await page.goto("/evaluations");
  await expect(page.getByRole("link", { name: "在线抽样" })).toBeVisible();
  // 在线：编辑弹窗改名称与评分标准 → 列表显示新名称，接口回读到新评分标准
  await page.getByRole("button", { name: "编辑评测 在线抽样" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "编辑评测" })).toBeVisible();
  await dialog.getByLabel("评测名称").fill("在线抽样-改");
  await dialog.getByLabel("评分标准").fill("回答必须引用条款");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("link", { name: "在线抽样-改" })).toBeVisible({
    timeout: 60_000,
  });
  const list = (await (await request.get("/api/evaluations")).json()) as {
    evaluations: Array<{ name: string; rubric: string }>;
  };
  expect(list.evaluations.find((e) => e.name === "在线抽样-改")?.rubric).toBe(
    "回答必须引用条款",
  );

  // 离线：弹窗只有名称字段，并说明只能改名
  await page.getByRole("button", { name: "编辑评测 离线评测" }).click();
  await expect(dialog.getByText("离线评测已结束，只能改名")).toBeVisible();
  await expect(dialog.getByLabel("评分标准")).toHaveCount(0);
});
