import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { resetDb } from "../tests/setup";

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  await request.post("/api/users", { data: { email: "m@example.com", password: "member-password" } });
});

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

async function createSkill(page: Page, name: string, body = "# 正文") {
  const res = await page.request.post("/api/skills", { data: { name, body } });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { skill: { id: string } }).skill.id;
}

test("member 创建 skill：空状态里的唯一入口打开弹窗；编辑走独立页，可改名、预览 Markdown、上传 / 预览 / 删除附件", async ({ page }) => {
  await loginAs(page, "m@example.com", "member-password");
  await page.getByRole("link", { name: "Skill 库" }).click();
  await expect(page).toHaveURL(/\/skills/, { timeout: 60_000 });

  // 空列表：全页只有一个「新建 Skill」，在空状态里
  const empty = page.locator("[data-slot=empty]");
  await expect(empty).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "新建 Skill" })).toHaveCount(1);
  // 空状态里的按钮组与标题同一条中轴线（EmptyContent 改成 flex-row 后要显式居中）
  const buttonBoxes = await empty.locator("[data-slot=empty-content] button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  const buttonsCenter = (Math.min(...buttonBoxes.map((b) => b.x)) + Math.max(...buttonBoxes.map((b) => b.x + b.width))) / 2;
  const titleBox = (await empty.locator("[data-slot=empty-title]").boundingBox())!;
  expect(Math.abs(buttonsCenter - (titleBox.x + titleBox.width / 2))).toBeLessThanOrEqual(1);
  await empty.getByRole("button", { name: "新建 Skill" }).click();
  const dialog = page.getByRole("dialog", { name: "新建 Skill" });
  await dialog.getByLabel("名称").fill("refund_policy");
  await dialog.getByLabel("正文").fill("# 退款政策\n\n7 天内可退。");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已创建「refund_policy」")).toBeVisible();

  // 列表非空：入口回到页头，仍只有一个；操作列有编辑与删除
  await expect(empty).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新建 Skill" })).toHaveCount(1);
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["名称", "附件", "操作"]);
  const row = table.getByRole("row").filter({ hasText: "refund_policy" });

  // 编辑 → 独立页
  await row.getByRole("link", { name: "编辑" }).click();
  await expect(page).toHaveURL(/\/skills\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "refund_policy" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 改名 + 改正文，预览切换渲染 Markdown
  const nameInput = page.getByLabel("名称");
  await expect(nameInput).toHaveValue("refund_policy");
  await nameInput.fill("refund_policy_v2");
  const editor = page.getByLabel("正文");
  await editor.fill("# 退款政策 v2\n\n- 30 天内可退\n- **需保留发票**");
  await page.getByRole("tab", { name: "预览" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "退款政策 v2" })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "预览" })).toContainText("需保留发票");
  await page.getByRole("tab", { name: "编辑" }).click();
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("已保存「refund_policy_v2」")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("名称")).toHaveValue("refund_policy_v2", { timeout: 60_000 });
  await expect(page.getByLabel("正文")).toHaveValue(/退款政策 v2/);

  // 附件：自定义上传区（不裸露原生文件框），上传后列表显示文件名与可读大小
  const fileInput = page.locator('input[type="file"]');
  await expect(fileInput).toHaveClass(/sr-only/);
  await fileInput.setInputFiles({ name: "policy.txt", mimeType: "text/plain", buffer: Buffer.from("refund policy v2 content") });
  const att = page.getByRole("listitem").filter({ hasText: "policy.txt" });
  await expect(att).toBeVisible({ timeout: 30_000 });
  await expect(att).toContainText("B");

  // 预览文本附件（弹窗内展示内容）
  await att.getByRole("button", { name: "预览" }).click();
  const preview = page.getByRole("dialog", { name: /policy\.txt/ });
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("refund policy v2 content");
  await page.keyboard.press("Escape");

  // 删除单个附件（二次确认）
  await att.getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog", { name: /policy\.txt/ }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("已删除附件「policy.txt」")).toBeVisible();
  await expect(att).toHaveCount(0);

  // 返回列表
  await page.getByRole("link", { name: "返回列表" }).click();
  await expect(page).toHaveURL(/\/skills$/);
  await expect(page.getByRole("row").filter({ hasText: "refund_policy_v2" })).toBeVisible();
});

test("导入 zip：自定义上传区选择仓库样例包，重名 409 后改名重试成功，附件保留相对路径", async ({ page }) => {
  await loginAs(page, "m@example.com", "member-password");
  const zip = readFileSync(new URL("../../../examples/skills/bilingual-copy-humanizer-1.0.0.zip", import.meta.url));
  await createSkill(page, "bilingual-copy-humanizer");
  await page.goto("/skills");
  await page.getByRole("button", { name: "导入 Skill 压缩包" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "导入 Skill 压缩包" });
  const input = dialog.locator('input[type="file"]');
  await expect(input).toHaveClass(/sr-only/);
  await input.setInputFiles({ name: "bilingual-copy-humanizer-1.0.0.zip", mimeType: "application/zip", buffer: zip });
  await expect(dialog.getByText("bilingual-copy-humanizer-1.0.0.zip")).toBeVisible();
  await dialog.getByRole("button", { name: "导入" }).click();
  await expect(dialog.getByRole("alert")).toContainText("已存在");
  await dialog.getByLabel("名称").fill("copy-humanizer-renamed");
  await dialog.getByRole("button", { name: "导入" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已导入「copy-humanizer-renamed」")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "copy-humanizer-renamed" });
  await expect(row).toContainText("8 个附件");
  await row.getByRole("link", { name: "编辑" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "references/banned-words.md" })).toBeVisible({ timeout: 60_000 });
});

test("列表删除：取消不删；确认后删除并提示；被智能体引用时 409 列出占用智能体", async ({ page, request }) => {
  // provider 只有 admin 能建：用独立请求上下文以 admin 身份造数，页面仍以 member 登录
  expect((await request.post("/api/auth/login", { data: { email: "admin@example.com", password: "admin-password" } })).ok()).toBe(true);
  await loginAs(page, "m@example.com", "member-password");
  await createSkill(page, "free_skill");
  const usedId = await createSkill(page, "used_skill");
  const providerId = ((await (await request.post("/api/model-providers", { data: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "sk-test", models: [{ id: "m", contextWindow: 1000 }] } })).json()) as { provider: { id: string } }).provider.id;
  expect(
    (
      await page.request.post("/api/agents", {
        data: { name: "会议纪要助手", providerId, model: "m", systemPrompt: "x", skillIds: [usedId] },
      })
    ).ok(),
  ).toBe(true);

  await page.goto("/skills");
  const free = page.getByRole("row").filter({ hasText: "free_skill" });
  await free.getByRole("button", { name: "删除" }).click();
  const confirm = page.getByRole("alertdialog", { name: /删除 Skill「free_skill」/ });
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(confirm).toBeHidden();
  await expect(free).toBeVisible();
  await free.getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog", { name: /删除 Skill「free_skill」/ }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("已删除「free_skill」")).toBeVisible();
  await expect(free).toHaveCount(0);

  await page.getByRole("row").filter({ hasText: "used_skill" }).getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog", { name: /删除 Skill「used_skill」/ }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText(/仍被智能体草稿引用：会议纪要助手/)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "used_skill" })).toBeVisible();
});
