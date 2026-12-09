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

test("member 创建 skill 后列表出现，编辑正文后详情显示新内容", async ({ page }) => {
  await loginAs(page, "m@example.com", "member-password");
  await page.getByRole("link", { name: "Skill 库" }).click();
  await expect(page).toHaveURL(/\/skills/, { timeout: 60_000 });

  await page.getByLabel("名称").fill("refund_policy");
  await page.getByLabel("正文").fill("# 退款政策\n\n7 天内可退。");
  await page.getByRole("button", { name: "创建" }).click();
  await expect(page.getByRole("heading", { name: "refund_policy" })).toBeVisible();

  const editor = page.locator("li", { hasText: "refund_policy" }).getByLabel("正文编辑");
  await editor.fill("# 退款政策 v2\n\n30 天内可退。");
  await page.getByRole("button", { name: "保存正文" }).click();
  await expect(page.getByText("已保存")).toBeVisible();

  await page.reload();
  await expect(page.locator("li", { hasText: "refund_policy" }).getByLabel("正文编辑")).toHaveValue(/退款政策 v2/);
});
