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

const rowWith = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

test("admin 在弹窗里注册示例 MCP 源：工具与源出现在表格里（类型为中文），开关标记敏感后刷新仍生效", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.getByRole("link", { name: "工具库" }).click();
  await expect(page).toHaveURL(/\/tools/, { timeout: 60_000 });

  await page.getByRole("button", { name: "注册 MCP 源" }).click();
  const dialog = page.getByRole("dialog", { name: "注册 MCP 源" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("源名称").fill("示例源");
  await expect(dialog.getByLabel("传输")).toHaveText("Streamable HTTP");
  await dialog.getByLabel("地址").fill(mcpUrl);
  await dialog.getByRole("button", { name: "注册" }).click();
  // 注册时要连上 MCP 源做发现，耗时取决于对方
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  await expect(page.getByText("已注册「示例源」")).toBeVisible();

  const tools = page.getByRole("table").first();
  await expect(tools.getByRole("columnheader")).toHaveText(["名称", "类型", "说明", "敏感"]);
  const echo = tools.getByRole("row").filter({ hasText: "echo" });
  await expect(echo).toContainText("MCP");
  await expect(echo).toContainText("来自源工具 echo");
  const notify = rowWith(page, "notify");
  await notify.getByRole("switch", { name: "敏感" }).click();
  await expect(notify.getByRole("switch", { name: "敏感" })).toBeChecked();
  await expect(page.getByText("已标记为敏感")).toBeVisible();

  await expect(rowWith(page, "示例源")).toContainText("MCP · Streamable HTTP");
  await page.reload();
  await expect(rowWith(page, "notify").getByRole("switch", { name: "敏感" })).toBeChecked({ timeout: 60_000 });
});

test("注册 HTTP 工具：弹窗内两栏表单，参数位置是下拉；Schema 不是 JSON 时行内报错且不关弹窗", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.goto("/tools");
  await page.getByRole("button", { name: "注册 HTTP 工具" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "注册 HTTP 工具" });
  await dialog.getByLabel("名称").fill("get_order");
  await dialog.getByLabel("描述").fill("查询订单");
  await dialog.getByLabel("方法").fill("POST");
  await dialog.getByLabel("URL").fill("https://api.example.com/orders");
  // 两栏栅格：名称 / 描述 同一行且等宽；长文本字段（输入 Schema）独占整行
  const name = (await dialog.getByLabel("名称").boundingBox())!;
  const desc = (await dialog.getByLabel("描述").boundingBox())!;
  expect(Math.abs(name.y - desc.y)).toBeLessThan(2);
  expect(Math.abs(name.width - desc.width)).toBeLessThan(2);
  expect(desc.x).toBeGreaterThan(name.x + name.width);
  expect((await dialog.getByLabel("输入 Schema").boundingBox())!.width).toBeGreaterThan(name.width * 1.9);
  await dialog.getByLabel("参数位置").click();
  await page.getByRole("option", { name: "请求体" }).click();
  await dialog.getByLabel("输入 Schema").fill('{"a":');
  await dialog.getByRole("button", { name: "注册" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("输入 Schema 不是合法 JSON");

  await dialog.getByLabel("输入 Schema").fill('{"type":"object"}');
  await dialog.getByRole("button", { name: "注册" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已注册「get_order」")).toBeVisible();
  const row = rowWith(page, "get_order");
  await expect(row).toContainText("HTTP");
  await expect(row).toContainText("请求体");
  await expect(row).toContainText("POST https://api.example.com/orders");
});

test("敏感开关：保存失败时回弹并提示", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  const created = await page.request.post("/api/tools", {
    data: { name: "stale_tool", description: "d", method: "GET", url: "https://api.example.com/x", paramLocation: "query", inputSchema: { type: "object" } },
  });
  expect(created.ok()).toBe(true);
  await page.goto("/tools");
  const toggle = rowWith(page, "stale_tool").getByRole("switch", { name: "敏感" });
  await expect(toggle).toBeVisible({ timeout: 60_000 });
  // 页面还不知道：先在背后删掉这个工具，再点开关，保存必然失败
  const { tools } = (await (await page.request.get("/api/tools")).json()) as { tools: Array<{ id: string; name: string }> };
  await page.request.delete(`/api/tools/${tools.find((t) => t.name === "stale_tool")!.id}`);
  await toggle.click();
  await expect(page.getByText("更新失败")).toBeVisible();
  await expect(toggle).not.toBeChecked();
});

test("member 访问工具页被拒", async ({ page, request }) => {
  await request.post("/api/users", { data: { email: "m@example.com", password: "member-password" } });
  await request.post("/api/auth/logout");
  await loginAs(page, "m@example.com", "member-password");
  await page.goto("/tools");
  await expect(page.getByText("需要管理员权限")).toBeVisible();
});
