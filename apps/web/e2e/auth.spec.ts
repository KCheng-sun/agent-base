import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetDb } from "../tests/setup";
import { SESSION_COOKIE } from "../src/lib/session-constants";

test.beforeEach(async () => {
  await resetDb();
});

test("未登录访问 / 跳到登录页，创建首个管理员后进入智能体列表", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: /创建首个管理员/ })).toBeVisible();

  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "创建管理员" }).click();

  await expect(page).toHaveURL(/\/agents/);
  await expect(page.getByRole("heading", { name: "智能体", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
});

test("会话失效（cookie 还在、库里的会话已没了）：访问后台页仍跳到登录页，而不是渲染「请先登录」", async ({ page, request }) => {
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  // proxy 只看 cookie 是否存在，这种请求会放行到页面：必须由应用壳拦截
  await page.context().addCookies([{ name: SESSION_COOKIE, value: randomUUID(), domain: "localhost", path: "/" }]);
  await page.goto("/skills");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("登录 Agent Base");
});

test("已有用户时显示登录表单；错误密码提示统一；登录后进入列表；退出后回到登录页", async ({ page }) => {
  // 先通过接口创建首个管理员
  await page.request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: /登录/ })).toBeVisible();

  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("wrong-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByText("邮箱或密码错误")).toBeVisible();

  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("登录请求失败：提示错误，按钮恢复可用", async ({ page }) => {
  await page.request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
  await page.route("**/api/auth/login", (route) => route.abort());
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  const submit = page.getByRole("button", { name: "登录" });
  await submit.click();
  await expect(page.getByText("请求失败")).toBeVisible();
  await expect(submit).toBeEnabled();
});

// `//host` 与 `/%5Chost`（反斜杠）对浏览器来说都是外站
for (const next of ["//example.com/x", "/%5Cexample.com/x"]) {
  test(`登录跳转目标：next 不是站内路径时不放行（${next}）`, async ({ page }) => {
    await page.request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
    // 若被带到外站，这里会拦截并返回 200，页面地址随之变成外站
    await page.route("http://example.com/**", (route) => route.fulfill({ status: 200, body: "external" }));
    await page.goto(`/login?next=${next}`);
    await page.getByLabel("邮箱").fill("admin@example.com");
    await page.getByLabel("密码").fill("admin-password");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/agents$/);
  });
}
