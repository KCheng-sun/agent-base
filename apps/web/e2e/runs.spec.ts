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

test("运行列表：指标 + 筛选，详情展开 tool_result 看到完整参数与返回", async ({ page }) => {
  await loginAs(page);
  const { okRunId } = await seedRuns();

  await page.getByRole("link", { name: "运行记录" }).click();
  await expect(page).toHaveURL(/\/runs/);

  // 指标只统计 api（失败的 playground 不计入成功率）
  await expect(page.getByText("成功率")).toBeVisible();
  await expect(page.getByText("100%")).toBeVisible();
  await expect(page.getByRole("link", { name: /退款客服/ })).toHaveCount(2);
  await expect(page.getByText("timeout")).toBeVisible();

  // 筛选 status=failed：只剩 playground 失败运行
  await page.getByLabel("状态").selectOption("failed");
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page).toHaveURL(/status=failed/);
  await expect(page.getByRole("link", { name: / api / })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /playground/ })).toBeVisible();

  // 回到全部，打开成功运行详情
  await page.getByLabel("状态").selectOption("");
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page.getByRole("link", { name: / api / })).toHaveCount(1);

  await page.goto(`/runs/${okRunId}`);
  await expect(page.getByRole("heading", { name: /退款客服 · api/ })).toBeVisible();
  await expect(page.getByText("退款已完成。")).toBeVisible();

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
