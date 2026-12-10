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

  // 创建草稿：走弹窗
  await page.getByRole("button", { name: "新建智能体" }).click();
  const dialog = page.getByRole("dialog", { name: "新建智能体" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("名称").fill("退款客服");
  await dialog.getByLabel("系统提示").fill("你是退款专员 v1");
  await dialog.getByLabel("模型").selectOption("chat");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(dialog).toBeHidden();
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
