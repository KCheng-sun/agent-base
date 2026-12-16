import { expect, test } from "@playwright/test";
import { startStub, closeStub, resetChatBackend, seedAgent, seedRuns, loginAs } from "./chat-harness";
import { stopWorker } from "./worker-process";

test.beforeAll(startStub);
test.afterAll(closeStub);
test.beforeEach(resetChatBackend);
test.afterEach(stopWorker);

const pager = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "分页" });

test("运行列表：21 条 → 第 1 页 20 条 + 分页器；带筛选翻页时 URL 保留筛选；一页以内不渲染分页器", async ({ page }) => {
  const many = await seedAgent("分页助手", false);
  const few = await seedAgent("少量助手", false);
  await seedRuns(many, 21);
  await seedRuns(few, 3);
  await loginAs(page);

  await page.goto(`/runs?agentId=${many}`);
  await expect(pager(page)).toContainText("第 1 / 2 页 · 共 21 条");
  await expect(page.locator("table tbody tr")).toHaveCount(20);
  await page.getByRole("link", { name: "下一页" }).click();
  await expect(page).toHaveURL(new RegExp(`agentId=${many}&page=2$`));
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(pager(page)).toContainText("第 2 / 2 页 · 共 21 条");

  // 筛选 + 页码同时存在：翻页链接保留 status 筛选，第 1 页不带 page
  await page.goto(`/runs?agentId=${many}&status=succeeded&page=2`);
  await expect(page.getByLabel("状态")).toHaveText("成功");
  await expect(page.getByRole("link", { name: "上一页" })).toHaveAttribute("href", `/runs?agentId=${many}&status=succeeded`);

  // 只有一页：没有分页器
  await page.goto(`/runs?agentId=${few}`);
  await expect(page.locator("table tbody tr")).toHaveCount(3);
  await expect(pager(page)).toHaveCount(0);
});

test("会话回放：一页 20 轮，翻页走 ?runPage= 且保留会话与筛选", async ({ page, request }) => {
  const agent = await seedAgent("长会话助手", false);
  expect((await request.post(`/api/agents/${agent}/publish`)).status()).toBe(200);
  const first = await request.post(`/api/agents/${agent}/chat/runs`, { data: { message: "开场", sessionId: crypto.randomUUID(), target: "production" } });
  const { runId } = (await first.json()) as { runId: string };
  await expect.poll(async () => ((await (await request.get(`/api/runs/${runId}`)).json()) as { run: { status: string } }).run.status).toBe("succeeded");
  await request.get(`/api/sessions?agentId=${agent}&pageSize=100`).then(async (r) => {
    const { sessions } = (await r.json()) as { sessions: Array<{ id: string }> };
    await seedRuns(agent, 24, sessions[0]!.id);
  });
  await loginAs(page);
  await page.goto(`/sessions?agentId=${agent}`);
  await expect(page.getByRole("region", { name: "会话回放" })).toContainText("25 轮");
  const replayPager = page.getByRole("region", { name: "会话回放" }).getByRole("navigation", { name: "分页" });
  await expect(replayPager).toContainText("第 1 / 2 页 · 共 25 条");
  await replayPager.getByRole("link", { name: "下一页" }).click();
  await expect(page).toHaveURL(/sessions\?agentId=.+&session=.+&runPage=2$/);
  await expect(page.getByRole("region", { name: "会话回放" }).getByRole("navigation", { name: "分页" })).toContainText("第 2 / 2 页 · 共 25 条");
});
