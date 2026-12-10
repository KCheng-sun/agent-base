import { expect, test, type Locator, type Page } from "@playwright/test";
import { resetDb } from "../tests/setup";

// 对应 openspec/changes/web-ui-redesign/specs/ui-design-system/spec.md
test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/);
}

const bg = (el: Locator) => el.evaluate((node) => getComputedStyle(node).backgroundColor);

// 有色相（非近黑 / 灰）：oklch 看彩度，rgb 看通道差
function hasHue(color: string): boolean {
  const n = color.match(/-?[\d.]+/g)!.map(Number);
  if (color.startsWith("oklch")) return n[1]! > 0.05;
  if (color.startsWith("lab")) return Math.hypot(n[1]!, n[2]!) > 10;
  return Math.max(...n.slice(0, 3)) - Math.min(...n.slice(0, 3)) > 30;
}

test("设计令牌：卡片与页面底色不同，主按钮使用主色", async ({ page }) => {
  await login(page);
  await page.request.post("/api/model-providers", {
    data: { name: "stub", type: "openai-compatible", baseUrl: "http://localhost:9099/v1", apiKey: "sk-x", models: [{ id: "chat", contextWindow: 64000 }] },
  });
  const { providers } = (await (await page.request.get("/api/model-providers")).json()) as { providers: Array<{ id: string }> };
  await page.request.post("/api/agents", { data: { name: "令牌", systemPrompt: "你是令牌。", providerId: providers[0]!.id, model: "chat" } });

  await page.goto("/agents");
  const card = page.getByRole("list", { name: "智能体列表" }).getByRole("listitem").first().locator("[data-slot=card]");
  await expect(card).toBeVisible();

  // 表面分层：卡片不靠边框即可与页面区分
  expect(await bg(card)).not.toBe(await bg(page.locator("body")));

  // 主按钮、链接、焦点环使用主色而非近黑色
  expect(hasHue(await bg(page.getByRole("button", { name: "新建智能体" })))).toBe(true);
});
