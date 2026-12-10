import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { createDb } from "@agent-base/db";
import { resetDb } from "../tests/setup";
import { createCipher } from "@agent-base/core";
import { loadDotEnv } from "./env";

loadDotEnv();
const db = createDb(process.env.TEST_DATABASE_URL!);
const cipher = createCipher(process.env.MASTER_KEY);

test.beforeEach(async ({ request }) => {
  await resetDb();
  await request.post("/api/auth/setup", { data: { email: "admin@example.com", password: "admin-password" } });
});

async function loginAs(page: Page) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill("admin@example.com");
  await page.getByLabel("密码").fill("admin-password");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/agents/, { timeout: 60_000 });
}

/** 直接落一条含工具调用（成功/失败）的运行。 */
async function seedRuns(): Promise<{ okRunId: string; failedRunId: string }> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-e2e', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '退款客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const okRunId = randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, token_usage, execution_ms, finished_at)
        values (${okRunId}::uuid, ${agentId}::uuid, 'api', 'succeeded', '{}'::jsonb, '帮我退款', '退款已完成。', '{"totalTokens": 45}'::jsonb, 150, now())`,
  );
  await db.execute(
    sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, tokens, model)
        values (${okRunId}::uuid, 1, 'model_call', now(), 100, '{"promptTokens": 10, "completionTokens": 5, "totalTokens": 15}'::jsonb, 'chat'),
               (${okRunId}::uuid, 4, 'final', now(), 30, '{"promptTokens": 20, "completionTokens": 10, "totalTokens": 30}'::jsonb, 'chat')`,
  );
  await db.execute(
    sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, input, output)
        values (${okRunId}::uuid, 2, 'tool_call', now(), 20, '{"name": "refund_api", "args": {"amount": 200}}'::jsonb, null),
               (${okRunId}::uuid, 3, 'tool_result', now(), 5, '{"name": "refund_api", "args": {"amount": 200}}'::jsonb, '{"ok": true, "content": "退款成功：200 元"}'::jsonb)`,
  );
  const failedRunId = randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, failure_reason, token_usage, execution_ms, finished_at)
        values (${failedRunId}::uuid, ${agentId}::uuid, 'playground', 'failed', '{}'::jsonb, '帮我退款', 'timeout', '{"totalTokens": 5}'::jsonb, 30000, now())`,
  );
  return { okRunId, failedRunId };
}

/** 四种状态各一条，用来验证列表上的状态徽标。 */
async function seedStatusShowcase(): Promise<void> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-e2e', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '状态样例', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const samples: Array<["succeeded" | "failed" | "running" | "waiting_approval", "api" | "chat", string | null]> = [
    ["succeeded", "api", null],
    ["failed", "api", "timeout"],
    ["running", "chat", null],
    ["waiting_approval", "chat", null],
  ];
  for (const [status, mode, failureReason] of samples) {
    await db.execute(
      sql`insert into runs (id, agent_id, mode, status, policy, input, failure_reason)
          values (${randomUUID()}::uuid, ${agentId}::uuid, ${mode}, ${status}, '{}'::jsonb, '你好', ${failureReason})`,
    );
  }
}

test("运行列表：表格呈现；四种状态徽标颜色互不相同；空结果有清除入口", async ({ page }) => {
  await seedStatusShowcase();
  await loginAs(page);
  await page.getByRole("link", { name: "运行记录" }).click();

  // dev 下首次访问要现编译这个页面，首屏断言给足时间（与其它用例的首个断言一致）
  const table = page.getByRole("table");
  await expect(table).toBeVisible({ timeout: 60_000 });
  expect(await table.getByRole("columnheader").allTextContents()).toEqual(["智能体", "状态", "来源", "步骤", "Token", "耗时", "时间"]);
  await expect(table.getByRole("row")).toHaveCount(5);

  // 语义色：成功 / 危险 / 信息 / 警告
  for (const [label, token] of [
    ["成功", "text-success"],
    ["失败", "text-destructive"],
    ["进行中", "text-info"],
    ["待审批", "text-warning"],
  ] as const) {
    await expect(table.getByText(label, { exact: true })).toHaveClass(new RegExp(token));
  }

  // 未结束的运行耗时为 0：耗时列显示「—」，而不是「0 ms」
  for (const label of ["进行中", "待审批"]) {
    await expect(table.getByRole("row").filter({ hasText: label }).getByRole("cell").nth(5)).toHaveText("—");
  }

  // 筛选到空结果：空状态 + 清除入口
  await page.getByLabel("状态").click();
  await page.getByRole("option", { name: "排队中" }).click();
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page).toHaveURL(/status=queued/);
  await expect(page.locator("[data-slot=empty]")).toBeVisible();
  await page.getByRole("link", { name: "清除筛选" }).click();
  await expect(page).not.toHaveURL(/status=/);
  await expect(table.getByRole("row")).toHaveCount(5);
});

test("运行列表：指标 + 筛选，详情展开 tool_result 看到完整参数与返回", async ({ page }) => {
  await loginAs(page);
  const { okRunId } = await seedRuns();

  await page.getByRole("link", { name: "运行记录" }).click();
  await expect(page).toHaveURL(/\/runs/);

  // 指标只统计 api（失败的 playground 不计入成功率）
  await expect(page.getByText("成功率")).toBeVisible();
  await expect(page.getByText("100%")).toBeVisible();
  // 表格里每行一个指向详情的链接；来源用中文标签
  const row = (text: string) => page.getByRole("row").filter({ hasText: text });
  await expect(page.getByRole("link", { name: "退款客服" })).toHaveCount(2);
  await expect(page.getByText("timeout")).toBeVisible();
  await expect(row("API 调用")).toHaveCount(1);
  await expect(row("Playground")).toHaveCount(1);

  // 筛选 状态=失败：只剩 playground 的失败运行（统一下拉：点开触发器再选项）
  await page.getByLabel("状态").click();
  await page.getByRole("option", { name: "失败" }).click();
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page).toHaveURL(/status=failed/);
  await expect(row("API 调用")).toHaveCount(0);
  await expect(row("Playground").getByRole("link", { name: "退款客服" })).toBeVisible();

  // 回到全部
  await page.getByLabel("状态").click();
  await page.getByRole("option", { name: "全部" }).click();
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(row("API 调用")).toHaveCount(1);

  await page.goto(`/runs/${okRunId}`);
  await expect(page.getByRole("heading", { name: /退款客服 · API 调用/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("退款已完成。")).toBeVisible();
  // 步骤类型不显示内部标识符
  await expect(page.locator("summary").first()).toContainText("#1 模型调用");

  // 展开 tool_result：完整参数与返回
  const toolResult = page.locator("details[data-step-type=tool_result]");
  await toolResult.locator("summary").click();
  await expect(toolResult.getByText(/"amount": 200/)).toBeVisible();
  await expect(toolResult.getByText(/退款成功：200 元/)).toBeVisible();

  // tool_call 的入参也能展开
  const toolCall = page.locator("details[data-step-type=tool_call]");
  await toolCall.locator("summary").click();
  await expect(toolCall.getByText(/refund_api/)).toBeVisible();
});

test("运行详情：失败的运行用醒目提示说明原因，步骤类型为中文", async ({ page }) => {
  await loginAs(page);
  const { failedRunId } = await seedRuns();
  await page.goto(`/runs/${failedRunId}`);
  await expect(page.getByRole("heading", { name: /退款客服 · Playground/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-slot=badge]").filter({ hasText: "失败" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "运行失败" })).toContainText("timeout");
});
