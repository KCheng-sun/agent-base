import { expect, test, type Page } from "@playwright/test";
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

  // 创建草稿
  await page.getByLabel("名称").fill("退款客服");
  await page.getByLabel("系统提示").fill("你是退款专员 v1");
  await page.getByLabel("模型").selectOption("chat");
  await page.getByRole("button", { name: "创建" }).click();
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
