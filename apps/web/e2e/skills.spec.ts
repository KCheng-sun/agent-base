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

test("member 创建 skill：空状态里的唯一入口打开弹窗，之后在表格行里编辑正文、上传附件", async ({ page }) => {
  await loginAs(page, "m@example.com", "member-password");
  await page.getByRole("link", { name: "Skill 库" }).click();
  await expect(page).toHaveURL(/\/skills/, { timeout: 60_000 });

  // 空列表：全页只有一个「新建 Skill」，在空状态里
  const empty = page.locator("[data-slot=empty]");
  await expect(empty).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "新建 Skill" })).toHaveCount(1);
  await empty.getByRole("button", { name: "新建 Skill" }).click();
  const dialog = page.getByRole("dialog", { name: "新建 Skill" });
  await dialog.getByLabel("名称").fill("refund_policy");
  await dialog.getByLabel("正文").fill("# 退款政策\n\n7 天内可退。");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已创建「refund_policy」")).toBeVisible();

  // 列表非空：入口回到页头，仍只有一个
  await expect(empty).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新建 Skill" })).toHaveCount(1);
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["名称", "附件", "操作"]);
  const row = table.getByRole("row").filter({ hasText: "refund_policy" });

  await row.getByRole("button", { name: "编辑" }).click();
  const edit = page.getByRole("dialog", { name: /编辑 Skill/ });
  await edit.getByLabel("正文编辑").fill("# 退款政策 v2\n\n30 天内可退。");
  await edit.getByRole("button", { name: "保存正文" }).click();
  await expect(edit.getByRole("status")).toHaveText("已保存");

  await edit.getByLabel("上传附件").setInputFiles({ name: "policy.txt", mimeType: "text/plain", buffer: Buffer.from("refund policy") });
  await expect(edit.getByRole("link", { name: /policy\.txt/ })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");

  await expect(row).toContainText("policy.txt");
  await page.reload();
  await row.getByRole("button", { name: "编辑" }).click({ timeout: 60_000 });
  await expect(page.getByRole("dialog", { name: /编辑 Skill/ }).getByLabel("正文编辑")).toHaveValue(/退款政策 v2/);
});
