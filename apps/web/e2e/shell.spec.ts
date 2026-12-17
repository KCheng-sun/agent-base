import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createDb } from "@agent-base/db";
import { resetDb } from "../tests/setup";
import { loadDotEnv } from "./env";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);

// 对应 openspec/changes/web-ui-redesign/specs/ui-app-shell/spec.md
test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

const nav = (page: Page) => page.getByRole("navigation");
const centerY = async (el: Locator) => {
  const box = await el.boundingBox();
  return box!.y + box!.height / 2;
};

test("外壳：侧边栏按角色分两组，页头有标题、切换按钮与主操作，详情页所属栏目高亮", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.request.post("/api/model-providers", {
    data: { name: "stub", type: "openai-compatible", baseUrl: "http://localhost:9099/v1", apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] },
  });
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  const { agent } = (await page.request
    .post("/api/agents", { data: { name: "外壳", systemPrompt: "你是外壳。", providerId: providers[0]!.id, model: "chat" } })
    .then((r) => r.json())) as { agent: { id: string } };
  // 页头的主操作只在列表非空时出现（空列表时入口在空状态里）
  await page.request.post("/api/agents", { data: { name: "甲", systemPrompt: "你是甲。", providerId: providers[0]!.id, model: "chat" } });
  // 登录时页面已按空列表渲染过，API 造完数据要刷新
  await page.reload();

  // 两组：常用六项 + 「资源与配置」三项（admin 看到全部）
  await expect(nav(page).getByRole("link")).toHaveText(["智能体", "会话记录", "运行记录", "评测", "告警", "审批", "Skill 库", "工具库", "模型供应商"]);
  await expect(nav(page).getByText("资源与配置", { exact: true })).toBeVisible();

  // 品牌标识：侧栏用的图与 favicon 是同一个文件 /icon.svg
  await expect(page.getByRole("complementary", { name: "侧边栏" }).locator('img[src="/icon.svg"]')).toBeVisible();
  expect((await page.request.get("/icon.svg")).status()).toBe(200);

  // 页头：恰一个一级标题；切换按钮与标题、主操作在同一行，主操作在右侧
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("智能体");
  await expect(h1).toHaveCount(1);
  const trigger = page.getByRole("button", { name: "切换侧边栏" });
  await expect(trigger).toBeVisible();
  expect(Math.abs((await centerY(trigger)) - (await centerY(h1)))).toBeLessThan(6);
  const create = page.getByRole("button", { name: "新建智能体" });
  expect(Math.abs((await centerY(create)) - (await centerY(h1)))).toBeLessThan(6);
  expect((await create.boundingBox())!.x).toBeGreaterThan((await h1.boundingBox())!.x + (await h1.boundingBox())!.width);

  // 侧边栏底部：当前用户与退出
  await expect(page.getByText("admin@example.com")).toBeVisible();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();

  // 详情页仍属于「智能体」
  await page.goto(`/agents/${agent.id}`);
  await expect(nav(page).getByRole("link", { name: "智能体" })).toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByRole("link", { name: "运行记录" })).not.toHaveAttribute("aria-current", "page");
});

test("外壳：独立 Playground 页已移除，/playground 重定向到智能体", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.goto("/playground");
  await expect(page).toHaveURL(/\/agents$/);
  await expect(nav(page).getByRole("link", { name: "Playground" })).toHaveCount(0);
});

test("外壳：member 的侧边栏「资源与配置」组只有 Skill 库", async ({ page, request }) => {
  await request.post("/api/users", { data: { email: "m@example.com", password: "member-password" } });
  await loginAs(page, "m@example.com", "member-password");
  await expect(nav(page).getByRole("link")).toHaveText(["智能体", "会话记录", "运行记录", "评测", "告警", "审批", "Skill 库"]);
  await expect(nav(page).getByText("资源与配置", { exact: true })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "工具库" })).toHaveCount(0);
  await expect(nav(page).getByRole("link", { name: "模型供应商" })).toHaveCount(0);
});

/** sensitive 工具触发的待批准运行（审批角标用） */
async function seedWaitingRun(): Promise<string> {
  const runId = randomUUID();
  const pending = { stepSeq: 1, toolCalls: [{ call: { id: "call_1", name: "send_notification", args: { to: "boss@example.com" } }, sensitive: true }] };
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, pending_approval, worker_id, claim_token)
        select ${runId}::uuid, a.id, 'api', 'waiting_approval', '{}'::jsonb, '角标', ${JSON.stringify(pending)}::jsonb, 'w-1', 'tok-1' from agents a limit 1`,
  );
  return runId;
}

test("外壳：侧边栏「审批」显示待审批数角标，逐条处理完后消失", async ({ page, request }) => {
  await request.post("/api/model-providers", {
    data: { name: "stub", type: "openai-compatible", baseUrl: "http://localhost:9099/v1", apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] },
  });
  const { providers } = await request.get("/api/model-providers").then((r) => r.json());
  await request.post("/api/agents", { data: { name: "角标", systemPrompt: "你是角标。", providerId: providers[0]!.id, model: "chat" } });
  const ids = [await seedWaitingRun(), await seedWaitingRun()];
  await loginAs(page, "admin@example.com", "admin-password");
  const item = nav(page).locator("[data-slot=sidebar-menu-item]").filter({ hasText: "审批" });
  await expect(item.locator("[data-slot=sidebar-menu-badge]")).toHaveText("2");
  expect((await page.request.post(`/api/runs/${ids[0]}/approve`)).status()).toBe(200);
  await page.reload();
  await expect(item.locator("[data-slot=sidebar-menu-badge]")).toHaveText("1");
  expect((await page.request.post(`/api/runs/${ids[1]}/reject`)).status()).toBe(200);
  await page.reload();
  await expect(item.locator("[data-slot=sidebar-menu-badge]")).toHaveCount(0);
});

const card = (page: Page) => page.locator("[data-slot=card]");
const panel = (page: Page) => page.locator("[data-slot=login-panel]");

test("登录页：桌面端分栏，产品名可见，面板与表单卡片并排且底色不同", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await expect(page.getByText("Agent Base", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("登录 Agent Base");
  const [p, c] = await Promise.all([panel(page).boundingBox(), card(page).boundingBox()]);
  expect(p!.x + p!.width).toBeLessThanOrEqual(c!.x);
  expect(p!.y).toBeLessThan(c!.y + c!.height);
  expect(p!.y + p!.height).toBeGreaterThan(c!.y);
  const colors = await page.evaluate(() => {
    const bg = (el: Element) => getComputedStyle(el).backgroundColor;
    return { panel: bg(document.querySelector("[data-slot=login-panel]")!), card: bg(document.querySelector("[data-slot=card]")!) };
  });
  expect(colors.panel).not.toBe(colors.card);
  expect(colors.panel).not.toBe("rgb(255, 255, 255)");
});

test("登录页：手机端上下堆叠，产品名仍可见", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(page.getByText("Agent Base", { exact: true })).toBeVisible();
  await expect(panel(page)).toBeHidden();
  await expect(card(page)).toBeVisible();
});

test("外壳：桌面端折叠侧边栏后刷新仍保持折叠", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  const sidebar = page.getByRole("complementary", { name: "侧边栏" });
  await expect(sidebar).toBeVisible({ timeout: 60_000 });
  expect((await sidebar.boundingBox())!.width).toBeGreaterThan(200);

  await page.getByRole("button", { name: "切换侧边栏" }).click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBeLessThan(100);

  // 折叠后品牌区跟着收起：文字不露出，标志完整留在图标栏内
  await expect(page.getByText("Agent Base", { exact: true })).toBeHidden();
  const rail = (await sidebar.boundingBox())!;
  const logo = (await sidebar.locator('a[href="/agents"] span[aria-hidden="true"]').boundingBox())!;
  expect(logo.x).toBeGreaterThanOrEqual(rail.x);
  expect(logo.x + logo.width).toBeLessThanOrEqual(rail.x + rail.width);
  // 标志与导航图标同轴：都居中于图标栏
  const logoBox = sidebar.locator('a[href="/agents"] span[aria-hidden="true"]');
  const firstIcon = sidebar.getByRole("navigation", { name: "主导航" }).locator("svg").first();
  await expect.poll(async () => {
    const [l, i] = await Promise.all([logoBox, firstIcon].map((loc) => loc.boundingBox()));
    return Math.abs(l!.x + l!.width / 2 - (i!.x + i!.width / 2));
  }).toBeLessThan(1);

  await page.reload();
  await expect(sidebar).toBeVisible({ timeout: 60_000 });
  expect(Math.round((await sidebar.boundingBox())!.width)).toBeLessThan(100);
  await expect(page.getByText("Agent Base", { exact: true })).toBeHidden();
});

test("外壳：手机端点切换按钮弹出侧边栏，点导航项后抽屉关闭并跳转", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, "admin@example.com", "admin-password");
  await page.getByRole("button", { name: "切换侧边栏" }).click({ timeout: 60_000 });
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "运行记录" }).click();
  await expect(page).toHaveURL(/\/runs$/);
  await expect(drawer).toBeHidden();
});
