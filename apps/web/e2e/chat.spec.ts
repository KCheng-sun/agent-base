import { openProcessPanel } from "./chat-harness";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  INPUT_SETTLE,
  FINAL_TEXT,
  NOTIFY_ARGS,
  REASONING,
  NARRATION,
  gateReady,
  openGate,
  startStub,
  closeStub,
  resetChatBackend,
  seedAgent,
  loginAs,
  runModes,
} from "./chat-harness";
import { sql } from "drizzle-orm";
import { unzipSync } from "fflate";
import { createDb } from "@agent-base/db";
import { stopWorker } from "./worker-process";

test.beforeAll(startStub);
test.afterAll(closeStub);
test.beforeEach(resetChatBackend);
test.afterEach(stopWorker);

test("入口与骨架：卡片「使用 / 调试」打开弹窗（未发布默认调试草稿）；窄屏全屏、会话栏可收起；全屏页复用同一工作区；/playground 重定向", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await loginAs(page);
  await page.goto("/agents");

  // 弹窗：大号工作区，顶栏有目标 / 新对话 / 全屏打开 / 关闭，左侧有历史会话栏；不带后台外壳
  const trigger = page
    .getByRole("list", { name: "智能体列表" })
    .getByRole("button", { name: "使用 / 调试 时间助手" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "时间助手", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("目标")).toHaveText("草稿");
  await expect(dialog.getByText("调试", { exact: true })).toBeVisible();
  for (const name of ["新对话", "关闭对话"])
    await expect(dialog.getByRole("button", { name })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "全屏打开" })).toBeVisible();
  await expect(dialog.getByLabel("输入消息")).toBeVisible();
  await expect(
    dialog.getByRole("complementary", { name: "历史会话" }),
  ).toBeVisible();
  await expect(dialog.getByRole("navigation")).toHaveCount(0);
  expect((await dialog.boundingBox())!.width).toBeGreaterThan(900);

  // 窄屏：铺满视口，会话栏默认收起，点按钮展开
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => Math.round((await dialog.boundingBox())!.width))
    .toBe(390);
  await expect
    .poll(async () => Math.round((await dialog.boundingBox())!.height))
    .toBe(844);
  const aside = dialog.getByRole("complementary", { name: "历史会话" });
  await expect(aside).toBeHidden();
  await dialog.getByRole("button", { name: "历史会话" }).click();
  await expect(aside).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await dialog.getByRole("button", { name: "关闭对话" }).click();
  await expect(dialog).toBeHidden();
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // 全屏页：同一工作区，顶栏是返回详情页的链接；不再要求已发布
  await page.goto(`/agents/${agentId}/chat`);
  await expect(page.getByRole("link", { name: "时间助手" })).toBeVisible();
  await expect(page.getByLabel("目标")).toHaveText("草稿");
  await expect(page.getByRole("button", { name: "新对话" })).toBeVisible();
  await expect(page.getByRole("link", { name: "运行记录" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("时间助手");
  await expect(page.getByLabel("输入消息")).toBeVisible();

  // 独立 Playground 页已移除
  await page.goto("/playground");
  await expect(page).toHaveURL(/\/agents$/);

  // 不存在 → 404
  const missing = await page.goto(`/agents/${randomUUID()}/chat`);
  expect(missing?.status()).toBe(404);
});

/** 已发布智能体的全屏对话页。 */
async function openChat(page: Page, agentId: string): Promise<void> {
  await loginAs(page);
  expect(
    (await page.request.post(`/api/agents/${agentId}/publish`)).status(),
  ).toBe(200);
  await page.goto(`/agents/${agentId}/chat`);
  await expect(page.getByLabel("输入消息")).toBeVisible();
}

test("流式与思考过程：每轮思考时展开，正文 / 工具到来后折叠；正文在运行结束前就逐块可见", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  const reasoning = page.locator("details[data-reasoning]");
  const summary = reasoning.locator("summary");

  await input.fill("流式告诉我现在几点？");
  await input.press("Enter");
  // 用户消息立即出现；运行中输入框禁用
  await expect(page.getByText("流式告诉我现在几点？")).toBeVisible();
  await expect(input).toBeDisabled();

  // A：第一轮思考完 → 思考区展开，显示「思考中…」与思考内容，正文还没有
  await gateReady("A");
  await expect(reasoning).toHaveAttribute("data-reasoning", "thinking");
  await expect(reasoning).toHaveAttribute("open", "");
  await expect(summary).toHaveText("思考中…");
  await expect(reasoning).toContainText(REASONING.time);
  await expect(page.locator('[data-streamdown="strong"]')).toHaveCount(0);
  await expect(page.getByText("思考中…")).toHaveCount(1);
  openGate("A");

  // B：调完工具、最后一轮思考完 → 思考再次展开，思考内容跨轮累计；状态行让位给思考区
  await gateReady("B");
  await expect(reasoning).toHaveAttribute("data-reasoning", "thinking");
  await expect(reasoning).toContainText(REASONING.time);
  await expect(reasoning).toContainText(REASONING.final);
  await expect(page.getByText("调用工具 get_time…")).toHaveCount(0);
  openGate("B");

  // C：正文到一半 → 思考区自动折叠成「思考过程」，半截回答已可见，而运行还没结束
  await gateReady("C");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible();
  await expect(reasoning).toHaveAttribute("data-reasoning", "done");
  await expect(reasoning).not.toHaveAttribute("open");
  await expect(summary).toHaveText("思考过程");
  await expect(input).toBeDisabled();
  await expect(page.getByText(/过程 · 4 步/)).toHaveCount(0);

  // 放行后收尾：Markdown 渲染完整，输入框恢复
  openGate("C");
  await expect(
    page.locator('[data-streamdown="list-item"]', { hasText: "已通知 1 人" }),
  ).toBeVisible({ timeout: 30_000 });
  // Markdown 列表要有圆点：Streamdown 输出的是 Tailwind 工具类，globals.css 必须让它被扫描到
  await expect(
    page.locator('[data-streamdown="list-item"]', { hasText: "已通知 1 人" }),
  ).toHaveCSS("list-style-type", "disc");
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  await expect(input).toHaveValue("");
  await expect(page.getByText(/过程 · 4 步/)).toBeVisible();

  // 折叠的思考过程可以手动展开；过程面板里每次模型调用也带思考过程
  await summary.click();
  await expect(reasoning).toHaveAttribute("open", "");
  await openProcessPanel(page, 4);
  const panel = page.getByText(/过程 · 4 步/).locator("xpath=ancestor::details[1]");
  await expect(panel.getByText("调用工具 get_time", { exact: true })).toBeVisible();
  // 列表视图：两次思考各一行；最后一轮的思考与回答是两行
  await expect(panel.locator("summary", { hasText: "思考" })).toHaveCount(2);
  await expect(panel.locator("summary", { hasText: "最终回答" })).toBeVisible();
});

test("对话与过程：发送 → 状态行与过程面板 → Markdown 回答；再问一轮继续追加", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);

  const input = page.getByLabel("输入消息");
  await input.fill("慢慢告诉我现在几点？");
  await input.press("Enter");

  await expect(page.getByText("慢慢告诉我现在几点？")).toBeVisible();
  await expect(page.getByText("思考中…")).toBeVisible();
  await expect(input).toBeDisabled();

  // 过程：思考 → 调用工具 get_time → 思考，共 3 步；回答是渲染后的 Markdown
  await expect(page.getByText(/过程 · 4 步/)).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("思考中…")).toHaveCount(0);
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  await expect(input).toHaveValue("");

  // 第二轮：追加而不是替换
  await input.fill("再问一次");
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toHaveCount(2, { timeout: 30_000 });
});

test("审批：敏感工具 → 卡片 → 批准后继续并给出回答；拒绝后以失败结束", async ({
  page,
}) => {
  const agentId = await seedAgent("通知助手", true);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");

  // 批准
  await input.fill("发个通知");
  await input.press("Enter");
  const approval = page.getByRole("region", { name: "待批准操作" });
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await expect(approval).toContainText("notify");
  await expect(approval).toContainText(JSON.stringify(NOTIFY_ARGS));
  await expect(input).toBeDisabled();
  await approval.getByRole("button", { name: "批准" }).click();
  await expect(page.getByText("已批准，继续执行…")).toBeVisible();
  await expect(approval).toHaveCount(0);
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });

  // 过程面板：思考、get_time、思考、notify（闸门 + 执行 + 返回合并为一条，标注已批准）、思考，共 5 步
  await openProcessPanel(page, 6);
  await expect(page.getByText("敏感 · 已批准")).toBeVisible();
  await expect(page.getByText("调用工具 notify", { exact: true })).toHaveCount(
    1,
  );

  // 拒绝（第二轮）
  await input.fill("再发一个");
  await input.press("Enter");
  const approval2 = page.getByRole("region", { name: "待批准操作" });
  await expect(approval2).toBeVisible({ timeout: 30_000 });
  await approval2.getByRole("button", { name: "拒绝" }).click();
  await expect(page.getByText(/已拒绝执行 notify/)).toBeVisible();
  await expect(page.getByText(/运行失败/)).toHaveCount(0);
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
});

test("目标：调试草稿的运行记为 playground、不要求发布；发布后默认目标为生产版本，运行记为 chat", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await loginAs(page);
  await page.goto(`/agents/${agentId}/chat`);
  const input = page.getByLabel("输入消息");
  await expect(page.getByLabel("目标")).toHaveText("草稿");
  await expect(page.getByText("调试", { exact: true })).toBeVisible();

  await input.fill("现在几点？");
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  expect(await runModes(agentId)).toEqual(["playground"]);

  // 发布后进入：默认目标变成生产版本，不再标「调试」；下拉里也能选草稿与历史版本
  expect(
    (await page.request.post(`/api/agents/${agentId}/publish`)).status(),
  ).toBe(200);
  await page.goto(`/agents/${agentId}/chat`);
  await expect(page.getByLabel("目标")).toHaveText("生产版本 v1");
  const topbar = page.locator("header").filter({ hasText: "目标" });
  await expect(topbar.getByText("调试", { exact: true })).toHaveCount(0);
  await input.fill("再问一次");
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  expect(await runModes(agentId)).toEqual(["playground", "chat"]);
  await page.getByLabel("目标").click();
  await expect(page.getByRole("option", { name: "生产版本 v1" })).toBeVisible();
  await expect(page.getByRole("option", { name: "草稿" })).toBeVisible();
  await expect(page.getByRole("option", { name: "历史版本 v1" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("会话恢复：会话 id 在网址；运行中刷新能接上；刷新后对话与思考过程仍在；新对话清空", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");

  await input.fill("慢一点，现在几点？");
  await input.press("Enter");
  await expect(page).toHaveURL(/session=[0-9a-f-]{36}/);

  // 运行中刷新（等第一步落库，说明运行已创建；桩的 get_time 即时返回，「调用工具」状态行只有毫秒级窗口，不能拿它当门闸）：还原出用户消息，重新接上流（状态行出现），回答随后到达
  await expect(page.getByText(/过程 · \d+ 步/)).toBeVisible({
    timeout: 30_000,
  });
  await page.reload();
  await expect(
    page.getByRole("main").getByText("慢一点，现在几点？"),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText(/思考中…|调用工具 get_time…/),
  ).toBeVisible();
  await expect(input).toBeDisabled();
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });

  // 完成后刷新：对话、过程与思考过程都从运行记录还原
  await page.reload();
  await expect(
    page.getByRole("main").getByText("慢一点，现在几点？"),
  ).toBeVisible();
  await expect(page.getByText(/过程 · 4 步/)).toBeVisible();
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible();
  const reasoning = page.locator("details[data-reasoning]");
  await expect(reasoning).toHaveAttribute("data-reasoning", "done");
  await expect(reasoning).toContainText(REASONING.time);
  await expect(reasoning).toContainText(REASONING.final);

  // 新对话：清空并去掉 ?session
  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page).not.toHaveURL(/session=/);
  await expect(page.getByText(/开始和「时间助手」对话/)).toBeVisible();
});

test("历史会话栏：发消息即入栏（最近活跃在前）；点击切换还原；删除要确认，删后栏中消失但运行记录仍在", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  const aside = page.getByRole("complementary", { name: "历史会话" });
  const items = aside.locator("button[data-session-id]");
  const titles = items.locator("[data-session-title]");
  const item = (title: string) => items.filter({ hasText: title });
  const answer = page.locator('[data-streamdown="strong"]', {
    hasText: "12:00",
  });
  const confirmDelete = async (title: string) => {
    await aside
      .getByRole("button", { name: `删除会话 ${title}`, exact: true })
      .click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText(/不能恢复/)).toBeVisible();
    await confirm.getByRole("button", { name: "删除" }).click();
    await expect(confirm).toBeHidden();
  };
  const ask = async (text: string) => {
    const before = await answer.count();
    await input.fill(text);
    await input.press("Enter");
    await expect(answer).toHaveCount(before + 1, { timeout: 30_000 });
    await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  };

  await expect(items).toHaveCount(0);
  await ask("第一个问题是什么");
  await expect(item("第一个问题是什么")).toBeVisible();
  await expect(item("第一个问题是什么")).toHaveAttribute(
    "aria-current",
    "true",
  );
  // 每条会话带模式标签与最近活跃时间
  await expect(
    item("第一个问题是什么").getByText("对话", { exact: true }),
  ).toBeVisible();
  await expect(item("第一个问题是什么")).toContainText(/\d{1,2}:\d{2}/);

  // 新对话再问一个：栏里两条，新的在前
  await page.getByRole("button", { name: "新对话" }).click();
  await ask("第二个问题是什么");
  await expect(titles).toHaveText(["第二个问题是什么", "第一个问题是什么"]);
  const secondSession = new URL(page.url()).searchParams.get("session");

  // 切回第一个：还原其消息，网址跟着变
  await item("第一个问题是什么").click();
  await expect(
    page.getByRole("main").getByText("第一个问题是什么"),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText("第二个问题是什么"),
  ).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("session")).not.toBe(
    secondSession,
  );

  // 删除第二个：取消则什么都不变；确认后从栏中消失，运行记录保留
  await aside
    .getByRole("button", { name: "删除会话 第二个问题是什么", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "取消" })
    .click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(item("第二个问题是什么")).toBeVisible();
  await confirmDelete("第二个问题是什么");
  await expect(item("第二个问题是什么")).toHaveCount(0);
  const { sessions } = (await (
    await page.request.get(`/api/sessions?agentId=${agentId}&pageSize=100`)
  ).json()) as { sessions: unknown[] };
  expect(sessions).toHaveLength(1);
  const { runs } = (await (
    await page.request.get(`/api/runs?agentId=${agentId}&pageSize=100`)
  ).json()) as { runs: unknown[] };
  expect(runs).toHaveLength(2);

  // 删除当前会话：回到空白的新对话
  await confirmDelete("第一个问题是什么");
  await expect(page).not.toHaveURL(/session=/);
  await expect(page.getByText(/开始和「时间助手」对话/)).toBeVisible();
});

test("切换历史会话：还原完成前输入框禁用（此时发的消息会被还原覆盖）", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  await input.fill("第一个问题是什么");
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  await page.getByRole("button", { name: "新对话" }).click();

  // 拦住会话运行列表的响应：还原停在半路时界面状态是确定的
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let intercepted = 0;
  await page.route(
    /\/api\/runs\?agentId=[0-9a-f-]{36}&sessionId=/,
    async (route) => {
      intercepted += 1;
      await held;
      await route.continue();
    },
  );
  await page
    .getByRole("complementary", { name: "历史会话" })
    .locator("button[data-session-id]")
    .first()
    .click();
  // 先确认请求确实被拦住了，界面状态才是确定的
  await expect.poll(() => intercepted).toBe(1);
  await expect(input).toBeDisabled();
  await expect(page.getByRole("main").getByText("加载对话…")).toBeVisible();
  release();
  await expect(
    page.getByRole("main").getByText("第一个问题是什么"),
  ).toBeVisible();
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible();
  await expect(input).toBeEnabled();
});

test("审批后继续：新一段回答从头开始，不把批准前的旁白拼在前面", async ({
  page,
}) => {
  const agentId = await seedAgent("通知助手", true);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  // 只看回答正文区：过程面板里模型调用的原始输出也含这句旁白
  const answer = page.getByRole("main").locator(".chat-markdown");
  await input.fill("流式直接发个通知");
  await input.press("Enter");
  // 第一段：思考 → 旁白 → 调 notify（敏感）→ 等待批准；旁白作为实时正文显示着
  await gateReady("A");
  openGate("A");
  const approval = page.getByRole("region", { name: "待批准操作" });
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await expect(answer.getByText(NARRATION)).toBeVisible();
  await approval.getByRole("button", { name: "批准" }).click();
  // 恢复后模型循环从头开始：新一段的第一批正文到达时，旁白必须让位
  await gateReady("B");
  openGate("B");
  await gateReady("C");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible();
  await expect(answer).toHaveText(/12:00/);
  await expect(answer.getByText(NARRATION)).toHaveCount(0);
  openGate("C");
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
});

test("流式输出时上滑回看不会被拉回底部；自己发消息后跟到底", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  const scroller = page.getByRole("main");
  await input.fill("流式长文告诉我现在几点？");
  await input.press("Enter");
  await gateReady("A");
  openGate("A");
  await gateReady("B");
  openGate("B");
  await gateReady("C");
  await expect(page.locator("main p", { hasText: "第 20 行" })).toBeAttached();
  // 上滑到顶部回看：之后到达的正文不把视图拉回底部
  await scroller.evaluate((el) => el.scrollTo(0, 0));
  openGate("C");
  await expect(page.locator("main p", { hasText: "第 40 行" })).toBeAttached({
    timeout: 30_000,
  });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeLessThan(40);
  // 自己发消息：跟到底
  await input.fill("再问一次");
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() =>
      scroller.evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
    )
    .toBeLessThan(80);
});

test("Skill 附件按需读取：挂载含附件的 Skill 后，模型经内置工具 read_skill_attachment 读到参考文档，无需审批", async ({
  page,
  request,
}) => {
  const agentId = await seedAgent("文案助手", false);
  // 导入仓库里的真实技能包并挂到智能体（发布后快照应带附件清单）
  const zip = readFileSync(
    new URL(
      "../../../examples/skills/bilingual-copy-humanizer-1.0.0.zip",
      import.meta.url,
    ),
  );
  const imported = await request.post("/api/skills/import", {
    multipart: {
      file: {
        name: "bilingual-copy-humanizer-1.0.0.zip",
        mimeType: "application/zip",
        buffer: zip,
      },
    },
  });
  expect(imported.status()).toBe(200);
  const { skill } = (await imported.json()) as { skill: { id: string } };
  const db = createDb(process.env.TEST_DATABASE_URL!);
  await db.execute(
    sql`insert into agent_skills (agent_id, skill_id) values (${agentId}::uuid, ${skill.id}::uuid)`,
  );
  await openChat(page, agentId);

  const input = page.getByLabel("输入消息");
  await input.fill("请参考措辞检查清单，帮我润色这段话");
  await input.press("Enter");

  // 过程：思考 → 调用内置工具 → 思考，共 3 步；非敏感工具不弹审批卡片，直接给出回答
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(input).toBeEnabled({ timeout: INPUT_SETTLE });
  await expect(page.getByRole("button", { name: /批准/ })).toHaveCount(0);

  // 过程：思考 → 调用内置工具 → 思考，共 3 步（完成后面板默认折叠，展开看条目）
  await expect(page.getByText(/过程 · 4 步/)).toBeVisible();
  await openProcessPanel(page, 4);
  await expect(page.getByText("调用工具 read_skill_attachment")).toBeVisible();

  // 落库核对：系统提示披露了附件清单；工具结果就是附件正文（而不是错误文本）
  const run = (await db.execute(
    sql`select messages from runs where agent_id = ${agentId}::uuid order by created_at desc limit 1`,
  )) as unknown as {
    rows: Array<{ messages: Array<{ role: string; content: unknown }> }>;
  };
  const messages = run.rows[0]!.messages;
  expect(String(messages[0]!.content)).toContain("references/banned-words.md");
  // 桩模型读的是清单里第一个 references/*.md；结果应与压缩包里该文件一致
  const expected =
    unzipSync(zip)[
      `references/${/^- references\/(\S+\.md)$/m.exec(String(messages[0]!.content).slice(String(messages[0]!.content).lastIndexOf("可用附件")))?.[1]}`
    ]!;
  expect(String(messages.find((m) => m.role === "tool")!.content)).toBe(
    Buffer.from(expected).toString("utf8"),
  );
});

test("长内容：历史会话标题单行省略、列表不横向滚动；输入框多行超过上限后内部滚动，不撑满弹窗", async ({
  page,
}) => {
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");

  // 输入框粘 40 行：高度封顶、内部滚动
  await input.fill(
    Array.from(
      { length: 40 },
      (_, i) => `第 ${i + 1} 行：这是一段用来把输入框撑高的占位文字。`,
    ).join("\n"),
  );
  const inputBox = await input.evaluate((el) => ({
    ch: el.clientHeight,
    sh: el.scrollHeight,
  }));
  expect(inputBox.sh).toBeGreaterThan(inputBox.ch);
  expect(inputBox.ch).toBeLessThanOrEqual(160);

  // 发一条长消息：会话标题单行省略，历史会话列表不出横向滚动条
  await input.fill(
    "帮我润色下面这段工作汇报，事实和数字都不要改动，语气保持原样，谢谢".repeat(
      3,
    ),
  );
  await input.press("Enter");
  await expect(
    page.locator('[data-streamdown="strong"]', { hasText: "12:00" }),
  ).toBeVisible({ timeout: 30_000 });
  const aside = page.getByRole("complementary", { name: "历史会话" });
  const list = await aside
    .locator("ul")
    .first()
    .evaluate((el) => ({ cw: el.clientWidth, sw: el.scrollWidth }));
  expect(list.sw).toBeLessThanOrEqual(list.cw);
  const title = await aside
    .locator("[data-session-title]")
    .first()
    .evaluate((el) => ({ cw: el.clientWidth, sw: el.scrollWidth }));
  expect(title.sw).toBeGreaterThan(title.cw);
});

test("过程面板只提供列表视图：没有「流程图」切换；运行详情页仍可在流程图与列表间切换", async ({ page }) => {
  const db = createDb(process.env.TEST_DATABASE_URL!);
  const agentId = await seedAgent("时间助手", false);
  await openChat(page, agentId);
  const input = page.getByLabel("输入消息");
  await input.fill("现在几点？");
  await input.press("Enter");
  await openProcessPanel(page, 4);
  const panel = page.getByText(/过程 · 4 步/).locator("xpath=ancestor::details[1]");
  await expect(panel.locator('[data-process-view="list"]')).toBeVisible();
  await expect(panel.getByRole("button", { name: "流程图" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "列表", exact: true })).toHaveCount(0);

  // 运行详情页的流程图不受影响
  const { rows } = (await db.execute(sql`select id from runs where agent_id = ${agentId}::uuid`)) as unknown as { rows: Array<{ id: string }> };
  await page.goto(`/runs/${rows[0]!.id}`);
  await expect(page.getByRole("button", { name: "流程图" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "列表", exact: true })).toBeVisible();
});
