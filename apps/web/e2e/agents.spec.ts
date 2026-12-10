import { expect, test, type Locator, type Page } from "@playwright/test";
import { resetDb } from "../tests/setup";

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function prepareAgentViaApi(page: Page) {
  // 供应商 + 工具 + skill 走 API 建好，页面测试聚焦草稿→发布→回滚链路
  const ctx = await page.request;
  await ctx.post("/api/model-providers", {
    data: { name: "stub", type: "openai-compatible", baseUrl: "http://localhost:9099/v1", apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] },
  });
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

test("创建草稿 → 发布 v1 → 修改后发布 v2 → 回滚到 v1", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  await page.goto("/agents");
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });

  // 创建草稿：走弹窗；Esc 关闭后焦点回到触发按钮
  const trigger = page.getByRole("button", { name: "新建智能体" });
  const dialog = page.getByRole("dialog", { name: "新建智能体" });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("名称").fill("退款客服");
  await dialog.getByLabel("系统提示").fill("你是退款专员 v1");
  await dialog.getByLabel("模型").click();
  await page.getByRole("option", { name: "chat" }).click();
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(dialog).toBeHidden();
  // 成功提示 + 列表出现新卡片
  await expect(page.getByText("已创建「退款客服」")).toBeVisible();
  await expect(page.getByRole("link", { name: "退款客服" })).toBeVisible({ timeout: 60_000 });

  // 进入编辑页
  await page.getByRole("link", { name: "退款客服" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });

  // 发布 v1
  await page.getByRole("button", { name: "发布" }).first().click();
  await expect(page.getByText("生产版本 v1")).toBeVisible({ timeout: 60_000 });

  // 修改提示后发布 v2
  await page.getByLabel("系统提示").fill("你是退款专员 v2");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "发布" }).first().click();
  await expect(page.getByText("生产版本 v2")).toBeVisible({ timeout: 60_000 });

  // 回滚到 v1
  await page.getByRole("button", { name: "回滚到此" }).first().click();
  await expect(page.getByText("生产版本 v1")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("生产版本 v2")).toBeHidden();
});

test("进行中：连点「创建」只发出一次请求，请求期间按钮禁用", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  await page.goto("/agents");
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
  await page.getByRole("button", { name: "新建智能体" }).click();
  const dialog = page.getByRole("dialog", { name: "新建智能体" });
  await dialog.getByLabel("名称").fill("连点");
  await dialog.getByLabel("系统提示").fill("你是连点测试。");
  await dialog.getByLabel("模型").click();
  await page.getByRole("option", { name: "chat" }).click();

  // 拦住创建请求，确认期间按钮禁用后再放行：连点不会发出第二个请求
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let posts = 0;
  await page.route("**/api/agents", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts += 1;
    await gate;
    await route.continue();
  });
  const create = dialog.getByRole("button", { name: "创建" });
  await create.dblclick();
  await expect(create).toBeDisabled();
  release();
  await expect(dialog).toBeHidden();
  expect(posts).toBe(1);
  await expect(page.getByText("已创建「连点」")).toBeVisible();
});

test("智能体页：卡片网格，仅已发布有「使用」；导航栏高亮当前页", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const create = (name: string) =>
    page.request
      .post("/api/agents", { data: { name, systemPrompt: `你是${name}。`, providerId: providers[0]!.id, model: "chat" } })
      .then((r) => r.json())
      .then((b: { agent: { id: string } }) => b.agent);
  await create("草稿助手");
  const live = await create("上线助手");
  expect((await page.request.post(`/api/agents/${live.id}/publish`)).ok()).toBe(true);

  await page.goto("/agents");
  const nav = page.getByRole("navigation");
  const cards = page.getByRole("list", { name: "智能体列表" });
  await expect(cards.getByRole("link", { name: "上线助手" })).toBeVisible({ timeout: 60_000 });

  // 卡片式：三列网格；已发布才有「使用」
  await expect(cards).toHaveCSS("grid-template-columns", /^(\S+ ){2}\S+$/);
  const cardOf = (name: string) => cards.getByRole("listitem").filter({ has: page.getByRole("link", { name }) });
  await expect(cardOf("上线助手").getByText("已发布", { exact: true })).toBeVisible();
  await expect(cardOf("上线助手").getByRole("link", { name: "使用" })).toBeVisible();
  await expect(cardOf("草稿助手").getByText("草稿", { exact: true })).toBeVisible();
  await expect(cardOf("草稿助手").getByRole("link", { name: "使用" })).toHaveCount(0);

  // 导航：当前页高亮（aria-current，且颜色区别于未选中项）
  const agentsLink = nav.getByRole("link", { name: "智能体" });
  const runsLink = nav.getByRole("link", { name: "运行记录" });
  const color = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color);
  await expect(agentsLink).toHaveAttribute("aria-current", "page");
  await expect(runsLink).not.toHaveAttribute("aria-current", "page");
  expect(await color(agentsLink)).not.toBe(await color(runsLink));

  // 详情页仍属于「智能体」；其它页面各自高亮
  await cardOf("上线助手").getByRole("link", { name: "上线助手" }).click();
  await expect(page).toHaveURL(new RegExp(`/agents/${live.id}$`));
  await expect(agentsLink).toHaveAttribute("aria-current", "page");

  await runsLink.click();
  await expect(page).toHaveURL(/\/runs$/);
  await expect(runsLink).toHaveAttribute("aria-current", "page");
  await expect(agentsLink).not.toHaveAttribute("aria-current", "page");

  const playgroundLink = nav.getByRole("link", { name: "Playground" });
  await playgroundLink.click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(playgroundLink).toHaveAttribute("aria-current", "page");
  await expect(runsLink).not.toHaveAttribute("aria-current", "page");
});

test("智能体页：已发布为成功色、草稿为中性色；卡片等宽，390px 下每行一张", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const create = (name: string) =>
    page.request
      .post("/api/agents", { data: { name, systemPrompt: `你是${name}。`, providerId: providers[0]!.id, model: "chat" } })
      .then((r) => r.json())
      .then((b: { agent: { id: string } }) => b.agent);
  for (const name of ["甲", "乙"]) {
    const a = await create(`上线${name}`);
    expect((await page.request.post(`/api/agents/${a.id}/publish`)).ok()).toBe(true);
  }
  await create("草稿丙");
  await create("草稿丁");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/agents");
  const cards = page.getByRole("list", { name: "智能体列表" });
  await expect(cards.getByRole("link", { name: "草稿丁" })).toBeVisible({ timeout: 60_000 });

  // 语义色：已发布 = 成功色，草稿 = 中性色
  await expect(cards.getByText("已发布", { exact: true }).first()).toHaveClass(/text-success/);
  await expect(cards.getByText("草稿", { exact: true }).first()).toHaveClass(/text-secondary-foreground/);

  // 等宽卡片
  const widths = await cards.getByRole("listitem").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  expect(widths).toHaveLength(4);
  expect(new Set(widths).size).toBe(1);

  // 390px：每行一张
  await page.setViewportSize({ width: 390, height: 844 });
  const tops = await cards.getByRole("listitem").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(4);
});

test("智能体页：空列表显示空状态，全页只有一个「新建智能体」入口", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  await page.goto("/agents");
  const empty = page.locator("[data-slot=empty]");
  await expect(empty).toBeVisible({ timeout: 60_000 });
  await expect(empty.getByText("还没有智能体")).toBeVisible();
  const create = page.getByRole("button", { name: "新建智能体" });
  await expect(create).toHaveCount(1);
  await expect(empty.getByRole("button", { name: "新建智能体" })).toBeVisible();
  await create.click();
  await expect(page.getByRole("dialog", { name: "新建智能体" })).toBeVisible();
});

test("智能体页：没有模型供应商时，空状态引导管理员去添加，且没有「新建智能体」", async ({ page }) => {
  await login(page);
  await page.goto("/agents");
  const empty = page.locator("[data-slot=empty]");
  await expect(empty).toBeVisible({ timeout: 60_000 });
  await expect(empty.getByRole("link", { name: "模型供应商" })).toHaveAttribute("href", "/model-providers");
  await expect(page.getByRole("button", { name: "新建智能体" })).toHaveCount(0);
});

test("删除智能体：确认弹窗里取消不删，确认后回到列表并出现提示", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = await page.request.get("/api/model-providers").then((r) => r.json());
  await page.request.post("/api/agents", { data: { name: "待删除", systemPrompt: "x", providerId: providers[0].id, model: "chat" } });
  await page.goto("/agents");
  await page.getByRole("link", { name: "待删除" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });

  await page.getByRole("button", { name: "删除" }).click();
  const dialog = page.getByRole("alertdialog", { name: /删除智能体「待删除」/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "删除" }).click();
  await dialog.getByRole("button", { name: "删除" }).click();
  await expect(page).toHaveURL(/\/agents$/);
  await expect(page.getByText("已删除「待删除」")).toBeVisible();
  await expect(page.getByRole("link", { name: "待删除" })).toHaveCount(0);
});

test("发布失败：页内提示服务端返回的原因，按钮恢复可用", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = await page.request.get("/api/model-providers").then((r) => r.json());
  const { agent } = await page.request
    .post("/api/agents", { data: { name: "发布失败", systemPrompt: "x", providerId: providers[0]!.id, model: "chat" } })
    .then((r) => r.json());
  await page.goto(`/agents/${agent.id}`);
  const publish = page.getByRole("button", { name: "发布" }).first();
  await expect(publish).toBeVisible({ timeout: 60_000 });

  await page.route(`**/api/agents/${agent.id}/publish`, (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "并发发布冲突，请重试" }) }),
  );
  await publish.click();
  await expect(page.getByText("并发发布冲突，请重试")).toBeVisible();
  await expect(publish).toBeEnabled();
});

test("智能体详情：分区标题、两栏表单（中文标签、无原生下拉），切换供应商后模型跟着变，版本列表是表格", async ({ page }) => {
  await login(page);
  await prepareAgentViaApi(page);
  await page.request.post("/api/model-providers", {
    data: { name: "第二供应商", type: "openai-compatible", baseUrl: "http://localhost:9099/v1", apiKey: "sk-x", models: [{ id: "chat2", contextWindow: 64000 }] },
  });
  const { providers } = await page.request.get("/api/model-providers").then((r) => r.json());
  const { agent } = await page
    .request
    .post("/api/agents", { data: { name: "详情", systemPrompt: "x", providerId: providers[0].id, model: "chat" } })
    .then((r) => r.json());
  await page.request.post(`/api/agents/${agent.id}/publish`);
  await page.goto(`/agents/${agent.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "详情" })).toBeVisible({ timeout: 60_000 });

  // 分区标题 + 版本表格
  for (const title of ["基本信息", "API key", "版本"]) {
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
  }
  const versions = page.getByRole("table");
  await expect(versions.getByRole("columnheader")).toHaveText(["版本", "发布时间", "状态", "操作"]);
  await expect(versions.getByRole("row").filter({ hasText: "v1" })).toContainText("生产版本 v1");

  // 表单：中文标签（是否用了原生下拉由源码约定测试把关：Radix Select 在表单内会自带隐藏 select）
  await expect(page.getByLabel("最大步数")).toHaveValue(String(agent.policy.maxSteps));
  await expect(page.getByLabel("供应商")).toHaveText(providers[0].name);
  await page.getByLabel("供应商").click();
  await page.getByRole("option", { name: "第二供应商" }).click();
  await expect(page.getByLabel("模型", { exact: true })).toHaveText("chat2");

  // 保存后仍是受控值落库
  await page.getByLabel("描述").fill("改一下描述");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.getByLabel("描述")).toHaveValue("改一下描述", { timeout: 60_000 });
  await expect(page.getByLabel("供应商")).toHaveText("第二供应商");
  await expect(page.getByLabel("模型", { exact: true })).toHaveText("chat2");
});
