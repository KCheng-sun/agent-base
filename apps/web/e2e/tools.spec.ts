import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { createDb } from "@agent-base/db";
import { loadDotEnv } from "./env";
import { resetDb } from "../tests/setup";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);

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
  await expect(tools.getByRole("columnheader")).toHaveText(["名称", "类型", "说明", "敏感", "操作"]);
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
  // 平台还没配置任何模型供应商：明确提示、不出现解析控件，手动填写不受影响
  await expect(dialog.getByText(/尚未配置模型供应商/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "AI 解析并回填" })).toHaveCount(0);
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

/** 一条超长说明 + 一条短说明，直接落库。 */
async function seedDescriptions(): Promise<string> {
  const long = "把会议纪要整理成结构化的待办事项并同步到项目管理系统，同时给每个待办标注负责人和截止时间".repeat(6);
  for (const [name, description] of [
    ["长说明工具", long],
    ["短说明工具", "查询天气"],
  ] as const) {
    await db.execute(sql`insert into tools (id, name, description, input_schema, kind) values (${randomUUID()}::uuid, ${name}, ${description}, '{}'::jsonb, 'http')`);
  }
  return long;
}

test("工具列表：过长的说明单行省略、悬浮显示全文，页面不横向滚动", async ({ page }) => {
  const long = await seedDescriptions();
  await loginAs(page, "admin@example.com", "admin-password");
  await page.getByRole("link", { name: "工具库" }).click();
  await expect(page).toHaveURL(/\/tools/, { timeout: 60_000 });
  const table = page.getByRole("table").first();
  const descriptionOf = (name: string) => table.getByRole("row").filter({ hasText: name }).getByRole("cell").nth(2);
  const longCell = descriptionOf("长说明工具");
  await expect(longCell).toBeVisible({ timeout: 60_000 });

  // 长说明被截成一行：内容比可见宽度宽，但页面本身不横向滚动
  await expect
    .poll(() => longCell.locator("span").first().evaluate((el) => el.scrollWidth > el.clientWidth + 1))
    .toBe(true);
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  // 悬浮显示全文；收起后再悬浮没被截断的短说明，不弹重复的提示
  await longCell.locator("span").first().hover();
  await expect(page.getByRole("tooltip")).toHaveText(long);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await descriptionOf("短说明工具").locator("span").first().hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("注册 HTTP 工具：多行自定义请求头可增删；编辑时既有请求头脱敏占位、留空保留、删一条加一条", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  await page.goto("/tools");
  await page.getByRole("button", { name: "注册 HTTP 工具" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "注册 HTTP 工具" });
  await dialog.getByLabel("名称").fill("multi_header");
  await dialog.getByLabel("URL").fill("https://api.example.com/x");
  await dialog.getByRole("button", { name: "添加请求头" }).click();
  await dialog.getByRole("button", { name: "添加请求头" }).click();
  const keys = dialog.getByLabel("请求头键名");
  const values = dialog.getByLabel("请求头值");
  await keys.nth(0).fill("X-API-Key");
  await values.nth(0).fill("secret-key-123");
  await keys.nth(1).fill("X-Legacy");
  await values.nth(1).fill("legacy-value");
  await dialog.getByRole("button", { name: "注册" }).click();
  await expect(dialog).toBeHidden();
  const row = rowWith(page, "multi_header");
  await expect(row).toContainText("2 个请求头");

  await row.getByRole("button", { name: "编辑" }).click();
  const edit = page.getByRole("dialog", { name: /编辑工具「multi_header」/ });
  await expect(edit.getByLabel("名称")).toHaveValue("multi_header");
  // 既有头：键名只读，值为空且 placeholder 为掩码
  const row0 = edit.getByLabel("请求头键名").nth(0);
  await expect(row0).toHaveValue("X-API-Key");
  await expect(row0).toHaveJSProperty("readOnly", true);
  await expect(edit.getByLabel("请求头值").nth(0)).toHaveValue("");
  await expect(edit.getByLabel("请求头值").nth(0)).toHaveAttribute("placeholder", /已保存/);
  // 删 X-Legacy、新增 X-Tenant
  await edit.getByRole("button", { name: "删除请求头 X-Legacy" }).click();
  await edit.getByRole("button", { name: "添加请求头" }).click();
  await edit.getByLabel("请求头键名").last().fill("X-Tenant");
  await edit.getByLabel("请求头值").last().fill("t1");
  await edit.getByLabel("描述").fill("改了描述");
  await edit.getByRole("button", { name: "保存" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("已保存「multi_header」")).toBeVisible();

  // 后端核对：X-API-Key 原值保留、X-Legacy 移除、X-Tenant 新增
  const { tools } = (await (await page.request.get("/api/tools")).json()) as { tools: Array<{ name: string; httpHeaders: Record<string, string>; description: string }> };
  const t = tools.find((x) => x.name === "multi_header")!;
  expect(t.description).toBe("改了描述");
  expect(Object.keys(t.httpHeaders).sort()).toEqual(["X-API-Key", "X-Tenant"]);
  expect(t.httpHeaders["X-API-Key"]).toMatch(/\*{4}-123$/);
});

test("AI 解析：粘贴 curl 回填表单（过滤噪音头），未保存不落库；手动保存后出现在列表", async ({ page, request }) => {
  const { startStubModel, text } = await import("@agent-base/stub-model");
  const stub = await startStubModel({ port: 0 });
  try {
    // provider 只有 admin 能建：先以 admin 登录独立请求上下文再造数
    expect((await request.post("/api/auth/login", { data: { email: "admin@example.com", password: "admin-password" } })).ok()).toBe(true);
    const provider = (await (
      await request.post("/api/model-providers", {
        data: { name: "stub", type: "openai-compatible", baseUrl: `${stub.url()}/v1`, apiKey: "sk-test", models: [{ id: "stub", contextWindow: 64000 }] },
      })
    ).json()) as { provider: { id: string } };
    await stub.setScript([
      text(
        JSON.stringify({
          name: "get_weather",
          description: "查询城市天气",
          method: "GET",
          url: "https://api.example.com/weather?city=beijing",
          paramLocation: "query",
          headers: { "sec-ch-ua": '"Chromium";v="158"', "X-API-Key": "k1" },
          inputSchema: { type: "object", properties: { city: { type: "string", description: "城市" } }, required: ["city"] },
        }),
      ),
    ]);
    await loginAs(page, "admin@example.com", "admin-password");
    await page.goto("/tools");
    await page.getByRole("button", { name: "注册 HTTP 工具" }).click({ timeout: 60_000 });
    const dialog = page.getByRole("dialog", { name: "注册 HTTP 工具" });
    await dialog.getByLabel("命令或接口文档").fill("curl 'https://api.example.com/weather?city=beijing' -H 'X-API-Key: k1'");
    await dialog.getByLabel("解析模型").click();
    await page.getByRole("option", { name: /stub \/ stub/ }).click();
    await dialog.getByRole("button", { name: "AI 解析并回填" }).click();
    await expect(page.getByText("已回填，请核对后保存")).toBeVisible();
    await expect(dialog.getByLabel("名称")).toHaveValue("get_weather");
    await expect(dialog.getByLabel("描述")).toHaveValue("查询城市天气");
    await expect(dialog.getByLabel("URL")).toHaveValue("https://api.example.com/weather");
    await expect(dialog.getByLabel("请求头键名").nth(0)).toHaveValue("X-API-Key");
    await expect(dialog.getByLabel("请求头键名")).toHaveCount(1);
    // 只回填不落库
    expect(((await (await (await page.request.get("/api/tools")).json()) as { tools: unknown[] }).tools)).toHaveLength(0);
    await dialog.getByRole("button", { name: "注册" }).click();
    await expect(dialog).toBeHidden();
    await expect(rowWith(page, "get_weather")).toContainText("GET https://api.example.com/weather");
  } finally {
    await stub.close();
  }
});

test("删除：未被引用的 HTTP 工具二次确认后删除；被引用的返回 409 并列出占用智能体", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  for (const name of ["free_tool", "used_tool"]) {
    expect(
      (
        await page.request.post("/api/tools", {
          data: { name, description: "d", method: "GET", url: `https://api.example.com/${name}`, paramLocation: "query", inputSchema: { type: "object" } },
        })
      ).ok(),
    ).toBe(true);
  }
  const { tools } = (await (await page.request.get("/api/tools")).json()) as { tools: Array<{ id: string; name: string }> };
  const providerId = (
    (await (await page.request.post("/api/model-providers", { data: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "sk-test", models: [{ id: "m", contextWindow: 1000 }] } })).json()) as { provider: { id: string } }).provider.id;
  expect(
    (
      await page.request.post("/api/agents", {
        data: { name: "退款客服", providerId, model: "m", systemPrompt: "x", toolIds: [tools.find((t) => t.name === "used_tool")!.id] },
      })
    ).ok(),
  ).toBe(true);

  await page.goto("/tools");
  const free = rowWith(page, "free_tool");
  await free.getByRole("button", { name: "删除" }).click();
  const confirm = page.getByRole("alertdialog", { name: /删除工具「free_tool」/ });
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(confirm).toBeHidden();
  await expect(free).toBeVisible();
  await free.getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog", { name: /删除工具「free_tool」/ }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("已删除「free_tool」")).toBeVisible();
  await expect(free).toHaveCount(0);

  await rowWith(page, "used_tool").getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog", { name: /删除工具「used_tool」/ }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText(/仍被智能体草稿引用：退款客服/)).toBeVisible();
  await expect(rowWith(page, "used_tool")).toBeVisible();
});

test("工具列表过长时表内滚动、表头吸顶，页面本身不被撑长", async ({ page }) => {
  await loginAs(page, "admin@example.com", "admin-password");
  for (let i = 0; i < 30; i++) {
    const res = await page.request.post("/api/tools", {
      data: { name: `bulk_${i}`, description: `批量造的第 ${i} 个`, kind: "http", method: "GET", url: `https://api.example.com/t${i}`, paramLocation: "query", inputSchema: { type: "object", properties: {} } },
    });
    expect(res.ok()).toBe(true);
  }
  // 工具表是服务端分页（默认 20 条）：把 30 条都拉到一页才能测表内滚动
  await page.goto("/tools?pageSize=100");
  const table = page.getByRole("table").first();
  await expect(table.getByText("bulk_29")).toBeAttached({ timeout: 60_000 });
  const scroller = table.locator('xpath=ancestor::div[@data-slot="table-container"]');
  const box = await scroller.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  expect(box.sh).toBeGreaterThan(box.ch);
  expect(box.ch).toBeLessThanOrEqual(32 * 16 + 1);
  expect(await table.locator("thead").evaluate((el) => getComputedStyle(el).position)).toBe("sticky");

  // 滚到底：表头仍贴在滚动容器顶部
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const headTop = (await table.locator("thead").boundingBox())!.y;
  const scrollerTop = (await scroller.boundingBox())!.y;
  expect(Math.abs(headTop - scrollerTop)).toBeLessThan(1);
});
