import { expect, test, type Page } from "@playwright/test";
import { startStubModel, type StubModel } from "@agent-base/stub-model";
import { resetDb } from "../tests/setup";

let stub!: StubModel;

test.beforeAll(async () => {
  stub = await startStubModel({ port: 0 });
});
test.afterAll(() => stub.close());

test.beforeEach(async ({ request }) => {
  await resetDb();
  await stub.reset();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

async function openCreateDialog(page: Page) {
  await loginAs(page, "admin@example.com", "admin-password");
  // 限定在主导航内：智能体页的空状态里也有一个指向「模型供应商」的链接
  await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "模型供应商" }).click();
  await expect(page).toHaveURL(/\/model-providers/);
  // 空列表时全页只有一个「新建供应商」入口，在空状态里
  const empty = page.locator("[data-slot=empty]");
  await empty.getByRole("button", { name: "新建供应商" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "新建供应商" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("admin 新建供应商：弹窗内表单，模型行可增删，测试连接有提示，保存后出现在表格里且密钥为掩码", async ({ page }) => {
  const dialog = await openCreateDialog(page);
  await dialog.getByLabel("名称").fill("deepseek");
  await expect(dialog.getByLabel("类型")).toHaveText("OpenAI 兼容");
  await dialog.getByLabel("Base URL").fill(`${stub.url()}/v1`);
  await dialog.getByLabel("API Key").fill("sk-live-1234567890abcd");
  await dialog.getByLabel("模型 ID").fill("deepseek-chat");
  await dialog.getByLabel("上下文窗口").fill("64000");
  await dialog.getByRole("button", { name: "添加模型" }).click();
  await expect(dialog.getByLabel("模型 ID")).toHaveCount(2);
  await dialog.getByRole("button", { name: "移除模型" }).nth(1).click();
  await expect(dialog.getByLabel("模型 ID")).toHaveCount(1);

  await dialog.getByRole("button", { name: "测试连接" }).click();
  await expect(page.getByText("连接成功")).toBeVisible();
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已保存「deepseek」")).toBeVisible();

  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["名称", "类型", "Base URL", "API Key", "模型"]);
  const row = table.getByRole("row").filter({ hasText: "deepseek" });
  await expect(row).toContainText("OpenAI 兼容");
  await expect(row).toContainText("deepseek-chat（64000）");
  await expect(row).toContainText("****abcd");
  await expect(page.getByText("sk-live")).toHaveCount(0);
});

test("测试连接失败：弹窗里行内报错，保留输入且不关弹窗", async ({ page }) => {
  const dialog = await openCreateDialog(page);
  await dialog.getByLabel("名称").fill("bad");
  await dialog.getByLabel("Base URL").fill("http://127.0.0.1:1/v1");
  await dialog.getByLabel("API Key").fill("sk-x");
  await dialog.getByLabel("模型 ID").fill("m");
  await dialog.getByRole("button", { name: "测试连接" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByLabel("名称")).toHaveValue("bad");
});

test("member 访问供应商页面被拒", async ({ page, request }) => {
  // request 与 page 共享 cookie，此刻已是 admin
  await request.post("/api/users", { data: { email: "m@example.com", password: "member-password" } });
  await request.post("/api/auth/logout");

  await loginAs(page, "m@example.com", "member-password");
  await page.goto("/model-providers");
  await expect(page.getByText("需要管理员权限")).toBeVisible();
});

test("矮屏手机：供应商表单加到 4 个模型行，弹窗不超出屏幕且能滚动到保存按钮", async ({ page }) => {
  const dialog = await openCreateDialog(page);
  // 手机宽度下单列堆叠，行数越多越高
  await page.setViewportSize({ width: 390, height: 667 });
  for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: "添加模型" }).click();
  await expect(dialog.getByLabel("模型 ID")).toHaveCount(4);

  const box = (await dialog.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(667);
  await dialog.getByRole("button", { name: "保存" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("button", { name: "保存" })).toBeInViewport();
});
