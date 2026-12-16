import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { REASONING, startStub, closeStub, resetChatBackend, seedAgent, loginAs, sayAndWait } from "./chat-harness";
import { stopWorker } from "./worker-process";

test.beforeAll(startStub);
test.afterAll(closeStub);
test.beforeEach(resetChatBackend);
test.afterEach(stopWorker);

/** 两个已发布智能体、三个会话：时间助手两段（「第一次提问」有两轮），翻译助手一段；最后在「第一次提问」里再说一句，让它最近活跃。 */
async function seedSessions(request: APIRequestContext) {
  const time = await seedAgent("时间助手", false);
  const trans = await seedAgent("翻译助手", false);
  expect((await request.post(`/api/agents/${time}/publish`)).status()).toBe(200);
  expect((await request.post(`/api/agents/${trans}/publish`)).status()).toBe(200);
  const first = await sayAndWait(request, time, "第一次提问");
  const second = await sayAndWait(request, time, "第二次提问");
  const foreign = await sayAndWait(request, trans, "翻译需求");
  await sayAndWait(request, time, "再问一次", first.sessionId);
  return { time, trans, first: first.sessionId, second: second.sessionId, foreign: foreign.sessionId };
}

const titles = (page: Page) => page.locator("[data-session-title]");
const replayOf = (page: Page) => page.getByRole("region", { name: "会话回放" });
const filter = async (page: Page, field: "智能体" | "关键词", value: string) => {
  if (field === "智能体") {
    await page.getByLabel("智能体").click();
    await page.getByRole("option", { name: value }).click();
  } else await page.getByLabel("关键词").fill(value);
  await page.getByRole("button", { name: "筛选" }).click();
};

test("列表按最近活跃排序；进入即回放最近的会话", async ({ page, request }) => {
  const { time } = await seedSessions(request);
  await loginAs(page);
  await page.goto("/sessions");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("会话记录");
  await expect(titles(page)).toHaveText(["第一次提问", "翻译需求", "第二次提问"]);

  // 默认选中第一条（最近活跃），右侧回放带标题、所属智能体与模式
  const current = page.getByRole("list", { name: "会话列表" }).getByRole("link", { name: /第一次提问/ });
  await expect(current).toHaveAttribute("aria-current", "true");
  await expect(current).toHaveAttribute("href", /\/sessions\?session=[0-9a-f-]{36}$/);
  const replay = replayOf(page);
  await expect(replay.getByRole("heading", { level: 2 })).toHaveText("第一次提问");
  await expect(replay.getByText("时间助手", { exact: true })).toBeVisible();
  await expect(replay.getByText("对话", { exact: true })).toBeVisible();
  expect((await page.request.get(`/api/sessions?agentId=${time}&pageSize=100`)).status()).toBe(200);
});

test("筛选与搜索：按智能体、按标题或消息关键词", async ({ page, request }) => {
  await seedSessions(request);
  await loginAs(page);
  await page.goto("/sessions");

  await filter(page, "智能体", "翻译助手");
  await expect(titles(page)).toHaveText(["翻译需求"]);
  await filter(page, "智能体", "全部");
  await expect(titles(page)).toHaveText(["第一次提问", "翻译需求", "第二次提问"]);

  // 关键词命中标题，也命中会话里的消息
  await filter(page, "关键词", "第二次");
  await expect(titles(page)).toHaveText(["第二次提问"]);
  await filter(page, "关键词", "再问一次");
  await expect(titles(page)).toHaveText(["第一次提问"]);
  await filter(page, "关键词", "不存在的词");
  await expect(titles(page)).toHaveCount(0);
  await expect(page.getByText("没有匹配的会话")).toBeVisible();
});

test("回放：多轮对话含思考过程与步骤面板，Markdown 回答原样", async ({ page, request }) => {
  await seedSessions(request);
  await loginAs(page);
  await page.goto("/sessions");

  await page.getByRole("list", { name: "会话列表" }).getByRole("link", { name: /第一次提问/ }).click();
  const replay = replayOf(page);
  await expect(replay.getByRole("heading", { level: 2 })).toHaveText("第一次提问");
  await expect(replay.getByRole("article")).toHaveCount(2);
  await expect(replay.locator('details[data-reasoning="done"]')).toHaveCount(2);
  await expect(replay.locator('details[data-reasoning="done"]').first()).toContainText(REASONING.time);
  await expect(replay.locator('details[data-reasoning="done"]').first()).toContainText(REASONING.final);
  await expect(replay.getByText(/过程 · 4 步/)).toHaveCount(2);
  await expect(replay.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toHaveCount(2);
  // 回放是只读的：没有输入框
  await expect(page.getByLabel("输入消息")).toHaveCount(0);
});

test("继续对话：打开对应智能体的对话弹窗并沿用该会话", async ({ page, request }) => {
  const { time, first } = await seedSessions(request);
  await loginAs(page);
  await page.goto("/sessions");

  await page.getByRole("list", { name: "会话列表" }).getByRole("link", { name: /第一次提问/ }).click();
  await replayOf(page).getByRole("link", { name: "继续对话" }).click();
  await expect(page).toHaveURL(new RegExp(`/agents\\?agent=${time}&session=${first}`));

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const aside = dialog.getByRole("complementary", { name: "历史会话" });
  await expect(aside.locator("button[data-session-id]").filter({ hasText: "第一次提问" })).toHaveAttribute("aria-current", "true");
  await expect(dialog.getByRole("main").getByText("再问一次")).toBeVisible();

  // 接着问：仍落在同一个会话
  const input = dialog.getByLabel("输入消息");
  await input.fill("接着问");
  await input.press("Enter");
  await expect(dialog.locator('[data-streamdown="strong"]', { hasText: "12:00" })).toHaveCount(3);
  const { runs } = (await (await page.request.get(`/api/runs?agentId=${time}&sessionId=${first}&pageSize=100`)).json()) as { runs: unknown[] };
  expect(runs).toHaveLength(3);
});

test("删除：取消不变；确认后从列表消失，运行记录仍在", async ({ page, request }) => {
  const { time, second } = await seedSessions(request);
  await loginAs(page);
  await page.goto("/sessions");

  await page.getByRole("list", { name: "会话列表" }).getByRole("link", { name: /第二次提问/ }).click();
  const replay = replayOf(page);
  // 等右侧切到点中的会话再操作（dev 下导航要往返服务端）
  await expect(replay.getByRole("heading", { level: 2 })).toHaveText("第二次提问");
  await replay.getByRole("button", { name: "删除", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByText(/不能恢复/)).toBeVisible();
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(confirm).toBeHidden();
  await expect(titles(page)).toHaveText(["第一次提问", "翻译需求", "第二次提问"]);

  await replay.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(titles(page)).toHaveText(["第一次提问", "翻译需求"]);
  await expect(page.getByText("已删除会话")).toBeVisible();
  // 选中的会话被删后右侧切到剩下的第一条，而不是留着已删内容
  await expect(replay).toHaveText(/第一次提问/);

  const { sessions } = (await (await page.request.get(`/api/sessions?agentId=${time}&pageSize=100`)).json()) as { sessions: Array<{ id: string }> };
  expect(sessions.map((s) => s.id)).not.toContain(second);
  const { runs } = (await (await page.request.get(`/api/runs?agentId=${time}&pageSize=100`)).json()) as { runs: unknown[] };
  expect(runs).toHaveLength(3);
});

test("宽屏：两栏各自滚动、消息列铺满回放栏、整页不滚动；窄屏恢复整页滚动", async ({ page, request }) => {
  await seedSessions(request);
  await loginAs(page);
  // 压矮视口，让两栏都溢出
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto("/sessions");
  await expect(titles(page)).toHaveCount(3);
  const pane = page.getByRole("list", { name: "会话列表" }).locator("xpath=ancestor::aside[1]");
  const replay = replayOf(page);
  const state = (el: Locator) =>
    el.evaluate((node) => ({ overflowY: getComputedStyle(node).overflowY, scrollable: node.scrollHeight > node.clientHeight, top: node.scrollTop }));
  const pageFits = () => page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight);

  // dev 下 DOM 先于样式表就绪：等样式生效再量布局
  await expect(pane).toHaveCSS("overflow-y", "auto");
  await expect(replay).toHaveCSS("overflow-y", "auto");
  // 整页放得下；两栏都有溢出可滚
  expect(await pageFits()).toBe(true);
  for (const region of [pane, replay]) expect((await state(region)).scrollable).toBe(true);
  // 滚列表栏：只有列表栏动
  await pane.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(async () => (await state(pane)).top).toBeGreaterThan(0);
  expect((await state(replay)).top).toBe(0);
  // 筛选栏吸顶：列表滚下去后仍在视口里
  await expect(page.getByRole("button", { name: "筛选" })).toBeInViewport();
  // 滚回放栏：只有回放栏动
  await replay.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await state(replay)).top).toBeGreaterThan(0);

  // 窄屏：单栏、整页滚动，列表栏不再是滚动容器
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(pane).toHaveCSS("overflow-y", "visible");
  expect(await pageFits()).toBe(false);

  // 大屏：消息列铺满回放栏，不被固定宽度截在左侧
  await page.setViewportSize({ width: 1600, height: 900 });
  const slack = () =>
    replay.evaluate((region) => {
      const column = region.querySelector("article")!.parentElement!;
      const cs = getComputedStyle(region);
      return Math.abs(column.getBoundingClientRect().width - (region.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
    });
  await expect.poll(slack).toBeLessThanOrEqual(1);
});
