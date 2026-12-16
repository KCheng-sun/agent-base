import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createCipher } from "@agent-base/core";
import { createDb } from "@agent-base/db";
import { loadDotEnv } from "./env";
import { resetDb } from "../tests/setup";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
const cipher = createCipher(process.env.MASTER_KEY);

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

  // 编辑页：只有草稿配置与版本历史，没有「发布」「使用」「API key」（都收口到列表卡片）
  await page.getByRole("link", { name: "退款客服" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 2, name: "API key" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "版本" })).toBeVisible();
  for (const name of ["发布", "使用", "API key", "签发 API key", "重置 API key"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  }

  // 回列表，在卡片上发布 v1：不跳转，提示成功，徽标变「已发布」
  await page.getByRole("link", { name: "返回列表" }).click();
  const cards = page.getByRole("list", { name: "智能体列表" });
  const card = cards.getByRole("listitem").filter({ has: page.getByRole("link", { name: "退款客服" }) });
  await expect(card.getByText("草稿", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "发布", exact: true }).click();
  await expect(page.getByText("已发布「退款客服」v1")).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText("已发布", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/agents$/);

  // 修改提示并保存后，卡片上发布 v2
  await card.getByRole("link", { name: "退款客服" }).click();
  await expect(page).toHaveURL(/\/agents\/[0-9a-f-]+$/, { timeout: 60_000 });
  await page.getByLabel("系统提示").fill("你是退款专员 v2");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "返回列表" }).click();
  await card.getByRole("button", { name: "发布", exact: true }).click();
  await expect(page.getByText("已发布「退款客服」v2")).toBeVisible({ timeout: 60_000 });

  // 回滚到 v1（编辑页的版本历史）
  await card.getByRole("link", { name: "退款客服" }).click();
  await expect(page.getByText("生产版本 v2")).toBeVisible({ timeout: 60_000 });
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

test("智能体页：卡片底部左「使用 / 调试」「API key」右「发布」（边框按钮）；导航栏高亮当前页", async ({ page }) => {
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

  // 卡片式：三列网格；已发布和草稿都能「使用 / 调试」（弹窗里再选目标）
  await expect(cards).toHaveCSS("grid-template-columns", /^(\S+ ){2}\S+$/);
  const cardOf = (name: string) => cards.getByRole("listitem").filter({ has: page.getByRole("link", { name }) });
  for (const [name, badge] of [
    ["上线助手", "已发布"],
    ["草稿助手", "草稿"],
  ] as const) {
    await expect(cardOf(name).getByText(badge, { exact: true })).toBeVisible();
    await expect(cardOf(name).getByRole("button", { name: `使用 / 调试 ${name}` })).toBeVisible();
  }
  // 按钮排布：左「使用 / 调试」「API key」，「发布」靠右且为边框按钮（不实心）
  for (const name of ["上线助手", "草稿助手"]) {
    const card = cardOf(name);
    await expect(card.getByRole("button")).toHaveText(["使用 / 调试", "API key", "发布"]);
    const box = async (n: string | RegExp) => (await card.getByRole("button", { name: n }).boundingBox())!;
    const [use, key, pub, whole] = [await box(`使用 / 调试 ${name}`), await box("API key"), await box("发布"), (await card.boundingBox())!];
    expect(key.x).toBeGreaterThan(use.x + use.width);
    expect(pub.x).toBeGreaterThan(key.x + key.width);
    expect(pub.x + pub.width / 2).toBeGreaterThan(whole.x + whole.width / 2);
    await expect(card.getByRole("button", { name: "发布", exact: true })).toHaveCSS("border-top-style", "solid");
  }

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

  const sessionsLink = nav.getByRole("link", { name: "会话记录" });
  await sessionsLink.click();
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(sessionsLink).toHaveAttribute("aria-current", "page");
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
  await page.goto("/agents");
  const publish = page.getByRole("list", { name: "智能体列表" }).getByRole("button", { name: "发布", exact: true });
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
  for (const title of ["基本信息", "版本"]) {
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
  }
  const versions = page.getByRole("table");
  await expect(versions.getByRole("columnheader")).toHaveText(["版本", "发布时间", "状态", "操作"]);
  await expect(versions.getByRole("row").filter({ hasText: "v1" })).toContainText("生产版本 v1");

  // 表单：中文标签（是否用了原生下拉由源码约定测试把关：Radix Select 在表单内会自带隐藏 select）
  await expect(page.getByLabel("最大步数")).toHaveValue(String(agent.policy.maxSteps));
  // 运行策略的审批超时（分钟）：默认 60，清空 = 不限（null），保存后回显
  await expect(page.getByLabel("审批超时（分钟）")).toHaveValue(String(agent.policy.approvalTimeoutMinutes));
  await expect(page.getByLabel("供应商")).toHaveText(providers[0].name);
  await page.getByLabel("供应商").click();
  await page.getByRole("option", { name: "第二供应商" }).click();
  await expect(page.getByLabel("模型", { exact: true })).toHaveText("chat2");

  // 保存后仍是受控值落库
  await page.getByLabel("描述").fill("改一下描述");
  await page.getByLabel("审批超时（分钟）").fill("");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已保存" })).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.getByLabel("描述")).toHaveValue("改一下描述", { timeout: 60_000 });
  await expect(page.getByLabel("供应商")).toHaveText("第二供应商");
  await expect(page.getByLabel("模型", { exact: true })).toHaveText("chat2");
  await expect(page.getByLabel("审批超时（分钟）")).toHaveValue("");
  const saved = await page.request.get(`/api/agents/${agent.id}`).then((r) => r.json());
  expect(saved.agent.policy.approvalTimeoutMinutes).toBeNull();
});

test("API key：卡片弹窗签发 → 关闭重开默认掩码 → 切换明文 → 复制 → 确认重置（旧 key 立即失效）；仅存哈希的旧 key 提示重置", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const { agent } = (await page.request
    .post("/api/agents", { data: { name: "密钥助手", systemPrompt: "x", providerId: providers[0]!.id, model: "chat" } })
    .then((r) => r.json())) as { agent: { id: string } };
  expect((await page.request.post(`/api/agents/${agent.id}/publish`)).ok()).toBe(true);

  await page.goto("/agents");
  const card = page.getByRole("list", { name: "智能体列表" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "密钥助手" }) });
  const open = card.getByRole("button", { name: "API key", exact: true });
  const dialog = page.getByRole("dialog", { name: "「密钥助手」的 API key" });
  const keyText = dialog.locator("code[data-api-key]");

  // 查询失败不能装作「尚未签发」：这时点「签发」会把线上 key 顶掉。显示加载失败 + 重试，不给签发 / 重置入口
  let failNextLoad = true;
  await page.route(/\/api\/agents\/[^/]+\/api-key$/, async (route) => {
    if (route.request().method() === "GET" && failNextLoad) {
      failNextLoad = false;
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      return;
    }
    await route.continue();
  });
  await open.click();
  await expect(dialog.getByText("加载失败")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "签发 API key" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "重置 API key" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "重试" }).click();

  // 未签发 → 签发后直接显示明文
  await expect(dialog.getByText("还没有 API key")).toBeVisible();
  await dialog.getByRole("button", { name: "签发 API key" }).click();
  await expect(keyText).toHaveText(/^ak_[A-Za-z0-9_-]+$/);
  const key1 = (await keyText.innerText()).trim();
  await expect(page.getByText("已签发 API key")).toBeVisible();

  // 关闭重开：默认掩码，只露末 4 位；可切换明文 / 隐藏
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await open.click();
  await expect(keyText).toHaveText(new RegExp(`^••••${key1.slice(-4)}$`));
  await dialog.getByRole("button", { name: "显示 API key" }).click();
  await expect(keyText).toHaveText(key1);
  await dialog.getByRole("button", { name: "隐藏 API key" }).click();
  await expect(keyText).toHaveText(/••••/);

  // 复制的是完整 key
  await dialog.getByRole("button", { name: "复制", exact: true }).click();
  await expect(page.getByText("已复制 API key")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key1);

  // 重置：二次确认（取消不变）；确认后弹窗换成新 key，旧 key 立即失效
  const reset = dialog.getByRole("button", { name: "重置 API key" });
  const confirm = page.getByRole("alertdialog");
  await reset.click();
  await expect(confirm.getByText(/旧 key 立即失效/)).toBeVisible();
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(confirm).toBeHidden();
  await expect(keyText).toHaveText(/••••/);
  await reset.click();
  await confirm.getByRole("button", { name: "重置" }).click();
  await expect(page.getByText("已重置 API key")).toBeVisible();
  await expect(keyText).toHaveText(/^ak_[A-Za-z0-9_-]+$/);
  const key2 = (await keyText.innerText()).trim();
  expect(key2).not.toBe(key1);
  const external = (key: string) =>
    page.request.post(`/v1/agents/${agent.id}/runs`, { headers: { authorization: `Bearer ${key}` }, data: { message: "hi" } });
  expect((await external(key1)).status()).toBe(401);
  expect((await external(key2)).status()).toBe(201);

  // 迁移前只存哈希的旧 key：提示无法查看原文，重置后可查看
  await page.keyboard.press("Escape");
  await db.execute(sql`update agents set api_key_enc = null where id = ${agent.id}::uuid`);
  await open.click();
  await expect(dialog.getByText(/无法查看原文/)).toBeVisible();
  await expect(keyText).toHaveCount(0);
  await dialog.getByRole("button", { name: "重置 API key" }).click();
  await confirm.getByRole("button", { name: "重置" }).click();
  await expect(keyText).toHaveText(/^ak_[A-Za-z0-9_-]+$/);
  expect((await keyText.innerText()).trim()).not.toBe(key2);
});

test("API key：浏览器不允许写剪贴板时（内网 http 访问），点「复制」提示失败而不是没反应", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const { agent } = (await page.request
    .post("/api/agents", { data: { name: "剪贴板助手", systemPrompt: "x", providerId: providers[0]!.id, model: "chat" } })
    .then((r) => r.json())) as { agent: { id: string } };
  await page.goto("/agents");
  const card = page.getByRole("list", { name: "智能体列表" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "剪贴板助手" }) });
  await card.getByRole("button", { name: "API key", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "「剪贴板助手」的 API key" });
  await dialog.getByRole("button", { name: "签发 API key" }).click();
  await expect(dialog.locator("code[data-api-key]")).toHaveText(/^ak_[A-Za-z0-9_-]+$/);
  await dialog.getByRole("button", { name: "复制", exact: true }).click();
  await expect(page.getByText("复制失败，请手动选中后复制")).toBeVisible();
});

/** 一个草稿智能体，工具库和 Skill 库各有 20 项。 */
async function seedAgentWithMounts(): Promise<string> {
  const providerId = randomUUID();
  const agentId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-mounts', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id":"chat","contextWindow":64000}]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '挂载很多', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  for (let i = 0; i < 20; i++) {
    await db.execute(
      sql`insert into tools (id, name, input_schema, kind) values (${randomUUID()}::uuid, ${`tool-${String(i).padStart(2, "0")}`}, '{}'::jsonb, 'http')`,
    );
    await db.execute(sql`insert into skills (id, name, body) values (${randomUUID()}::uuid, ${`skill-${String(i).padStart(2, "0")}`}, '# 示例')`);
  }
  return agentId;
}

test("智能体详情：挂载的工具 / Skills 很多时，两块各自在固定高度内滚动", async ({ page }) => {
  const agentId = await seedAgentWithMounts();
  await login(page);
  await page.goto(`/agents/${agentId}`);
  for (const [first, last] of [
    ["tool-00", "tool-19"],
    ["skill-00", "skill-19"],
  ]) {
    const first_ = page.getByRole("checkbox", { name: first, exact: true });
    // 复选框所在的行外面包的那层就是滚动容器
    const scroller = first_.locator("xpath=ancestor::div[2]");
    await expect(first_).toBeVisible({ timeout: 60_000 });
    await scroller.scrollIntoViewIfNeeded();
    await expect(scroller).toHaveCSS("overflow-y", "auto");
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // 高度封顶（18rem），最后一项要先滚动才看得到
    expect((await scroller.boundingBox())!.height).toBeLessThanOrEqual(18 * 16 + 1);
    await expect(page.getByRole("checkbox", { name: last, exact: true })).not.toBeInViewport();
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(page.getByRole("checkbox", { name: last, exact: true })).toBeInViewport();
  }
});

test("API key 弹窗附接入说明：可复制的 curl 片段带本智能体 id；「完整接入文档」打开 /docs/api", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await prepareAgentViaApi(page);
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const { agent } = (await page.request
    .post("/api/agents", { data: { name: "接入助手", systemPrompt: "x", providerId: providers[0]!.id, model: "chat" } })
    .then((r) => r.json())) as { agent: { id: string } };
  await page.goto("/agents");
  const card = page.getByRole("list", { name: "智能体列表" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "接入助手" }) });
  await card.getByRole("button", { name: "API key", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "「接入助手」的 API key" });

  // 光给 key 不知道怎么接：弹窗里要有带本智能体 id 的 curl 示例，可一键复制
  const snippet = dialog.locator("pre code");
  await expect(snippet).toContainText(`POST https://example.com/v1/agents/${agent.id}/runs`);
  await expect(snippet).toContainText("Authorization: Bearer <API_KEY>");
  await dialog.getByRole("button", { name: "复制 curl 示例" }).click();
  await expect(page.getByText("已复制 curl 示例")).toBeVisible();

  // 完整接入文档：站内页面，不依赖外网
  const link = dialog.getByRole("link", { name: "完整接入文档" });
  await expect(link).toHaveAttribute("href", "/docs/api");
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: "API 接入文档" })).toBeVisible();
  await expect(page.getByText("POST {BASE}/v1/agents/{agent_id}/runs").first()).toBeVisible();
  await expect(page.getByText("GET {BASE}/v1/runs/{run_id}/events").first()).toBeVisible();
});
