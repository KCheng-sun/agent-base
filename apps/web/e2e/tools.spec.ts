import type { Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { resetDb } from "../tests/setup";

const server = createExampleMcpServer();
let mcpUrl = "";

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  mcpUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/mcp`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

test("admin 注册示例 MCP 源：工具出现，标记 sensitive 后刷新仍为 sensitive", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.getByRole("link", { name: "工具库" }).click();
  await expect(page).toHaveURL(/\/tools/, { timeout: 60_000 });

  await page.getByLabel("源名称").fill("示例源");
  await page.getByLabel("传输").selectOption("http");
  await page.getByLabel("地址").fill(mcpUrl);
  await page.getByRole("button", { name: "注册源" }).click();
  await expect(page.getByText("已注册")).toBeVisible();

  await expect(page.getByRole("heading", { name: "echo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "notify" })).toBeVisible();

  const row = page.locator("li", { hasText: "notify" });
  const toggle = row.getByLabel("敏感");
  // 列表刷新与水合有竞态：反复点击直到 PATCH 真正落库（以 API 为准）
  await expect(async () => {
    if (!(await toggle.isChecked())) await toggle.check();
    const res = await page.request.get("/api/tools");
    const body = (await res.json()) as { tools: Array<{ name: string; sensitive: boolean }> };
    expect(body.tools.find((t) => t.name === "notify")?.sensitive).toBe(true);
  }).toPass({ timeout: 15_000 });

  await page.reload();
  await expect(page.locator("li", { hasText: "notify" }).getByLabel("敏感")).toBeChecked();
});

test("member 访问工具页被拒", async ({ page, request }) => {
  await request.post("/api/users", { data: { email: "m@example.com", password: "member-password" } });
  await request.post("/api/auth/logout");
  await loginAs(page, "m@example.com", "member-password");
  await page.goto("/tools");
  await expect(page.getByText("需要管理员权限")).toBeVisible();
});
