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

/** sensitive 工具触发的待批准运行。 */
async function seedWaitingRun(): Promise<string> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-approval', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '退款客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const runId = randomUUID();
  const pending = {
    stepSeq: 1,
    toolCalls: [{ call: { id: "call_1", name: "send_notification", args: { to: "boss@example.com", amount: 5000 } }, sensitive: true }],
  };
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, pending_approval, worker_id, claim_token)
        values (${runId}::uuid, ${agentId}::uuid, 'api', 'waiting_approval', '{}'::jsonb, '帮我退款', ${JSON.stringify(pending)}::jsonb, 'w-1', 'tok-1')`,
  );
  return runId;
}

test("审批区：显示工具与参数，批准后运行完成", async ({ page }) => {
  await loginAs(page);
  const runId = await seedWaitingRun();
  await page.goto(`/runs/${runId}`);

  await expect(page.getByRole("heading", { name: /退款客服 · API 调用/ })).toBeVisible({ timeout: 60_000 });
  const badge = page.locator("[data-slot=badge]");
  await expect(badge.filter({ hasText: "待审批" })).toBeVisible();

  // 审批区：工具名 + 完整参数
  const approval = page.getByRole("region", { name: "待批准操作" });
  await expect(approval).toBeVisible();
  await expect(approval.getByText("send_notification")).toBeVisible();
  await expect(approval.getByText(/5000/)).toBeVisible();

  // 点击批准 → 回队列；审批卡片随之消失（待批准记录要等 worker 跑完才清，不能拿它当显示条件）
  await approval.getByRole("button", { name: "批准" }).click();
  await expect(badge.filter({ hasText: "排队中" })).toBeVisible();
  await expect(approval).toHaveCount(0);

  // 模拟 worker 完成执行（worker 侧「原参数恰好执行一次」已由 worker 测试覆盖）
  await db.execute(
    sql`update runs set status = 'succeeded', final_output = '通知已发送，退款完成。', pending_approval = null, finished_at = now(), execution_ms = 120 where id = ${runId}::uuid`,
  );
  await page.reload();
  await expect(badge.filter({ hasText: "成功" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("通知已发送，退款完成。")).toBeVisible();
});

test("审批操作失败：页内提示错误原因，不弹原生对话框", async ({ page }) => {
  const runId = await seedWaitingRun();
  await loginAs(page);
  await page.goto(`/runs/${runId}`);
  const approve = page.getByRole("region", { name: "待批准操作" }).getByRole("button", { name: "批准" });
  await expect(approve).toBeVisible({ timeout: 60_000 });

  // 页面还不知道：先在背后批准掉，再点页面上的按钮，请求必然被拒
  await page.request.post(`/api/runs/${runId}/approve`);
  let nativeDialog = false;
  page.on("dialog", (dialog) => {
    nativeDialog = true;
    void dialog.dismiss();
  });
  await approve.click();
  await expect(page.getByText("运行不在待批准状态")).toBeVisible();
  expect(nativeDialog).toBe(false);
});
