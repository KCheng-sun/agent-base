import { expect, test, type Page } from "@playwright/test";
import { startStubModel, type StubModel } from "@agent-base/stub-model";
import { resetDb } from "../tests/setup";

let stub!: StubModel;

test.beforeAll(async () => {
  stub = await startStubModel({ port: 0 });
});
test.afterAll(() => stub.close());
test.beforeEach(async () => {
  await resetDb();
  await stub.reset();
  await page.request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

let page: Page;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
});

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

test("admin 创建供应商：测试连接成功、保存后列表显示且密钥为掩码", async () => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.getByRole("link", { name: "模型供应商" }).click();
  await expect(page).toHaveURL(/\/model-providers/);

  await page.getByLabel("名称").fill("deepseek");
  await page.getByLabel("类型").selectOption("openai-compatible");
  await page.getByLabel("Base URL").fill(`${stub.url()}/v1`);
  await page.getByLabel("API Key").fill("sk-live-1234567890abcd");
  await page.getByLabel("模型 ID").fill("deepseek-chat");
  await page.getByLabel("上下文窗口").fill("64000");

  await page.getByRole("button", { name: "测试连接" }).click();
  await expect(page.getByText("连接成功")).toBeVisible();

  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("heading", { name: "deepseek" })).toBeVisible();
  await expect(page.getByText("****abcd")).toBeVisible();
  await expect(page.getByText("sk-live")).toHaveCount(0);
});

test("member 访问供应商页面被拒", async () => {
  const admin = await page.request.post("/api/auth/login", { data: { email: "admin@example.com", password: "admin-password" } });
  const cookie = (await admin.headers()["set-cookie"]) ?? "";
  await page.request.post("/api/users", { data: { email: "m@example.com", password: "member-password" }, headers: { cookie } });
  await page.request.post("/api/auth/logout");

  await loginAs(page, "m@example.com", "member-password");
  await page.goto("/model-providers");
  await expect(page.getByText("需要管理员权限")).toBeVisible();
});
