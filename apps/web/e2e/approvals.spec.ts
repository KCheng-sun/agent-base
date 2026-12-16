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

/** sensitive 工具触发的待批准运行；sub = true 时先造一条父运行再挂上去。 */
async function seedWaitingRun(agentName: string, tool: string, sub = false): Promise<string> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${agentName}`}::text, 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, ${agentName}::text, ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  let parentId: string | null = null;
  if (sub) {
    parentId = randomUUID();
    await db.execute(
      sql`insert into runs (id, agent_id, mode, status, policy, input, worker_id, claim_token)
          values (${parentId}::uuid, ${agentId}::uuid, 'chat', 'running', '{}'::jsonb, '父运行', 'w-1', 'tok-0')`,
    );
  }
  const runId = randomUUID();
  const pending = { stepSeq: 1, toolCalls: [{ call: { id: `call_${tool}`, name: tool, args: { to: "boss@example.com", amount: 5000 } }, sensitive: true }] };
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, pending_approval, worker_id, claim_token, parent_run_id)
        values (${runId}::uuid, ${agentId}::uuid, ${sub ? "chat" : "api"}::text, 'waiting_approval', '{}'::jsonb, ${agentName}::text, ${JSON.stringify(pending)}::jsonb, 'w-1', 'tok-1', ${parentId}::uuid)`,
  );
  return runId;
}

test("审批中心：两行按等待时长排列、子运行有标注；批准后行消失并提示；空库显示空态", async ({ page }) => {
  const older = await seedWaitingRun("退款客服", "send_notification");
  const newer = await seedWaitingRun("对账助手", "transfer_funds", true);
  // 让两条运行拉开等待时长（requestedAt 取运行创建时刻 started_at）
  await db.execute(sql`update runs set started_at = now() - interval '5 minutes' where id = ${older}::uuid`);

  await loginAs(page);
  await page.goto("/approvals");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("审批", { timeout: 60_000 });

  const table = page.getByRole("table");
  const rows = table.getByRole("row");
  // 等待时间长的在前：退款客服（5 分钟）→ 对账助手（子运行）
  await expect(rows.nth(1)).toContainText("退款客服");
  await expect(rows.nth(1)).toContainText("send_notification");
  await expect(rows.nth(1)).toContainText("5 分钟");
  await expect(rows.nth(1)).toContainText("API 调用");
  await expect(rows.nth(2)).toContainText("对账助手");
  await expect(rows.nth(2)).toContainText("子运行");
  await expect(rows.nth(2)).toContainText("对话");
  await expect(table.getByRole("link", { name: "查看" })).toHaveCount(2);

  // 就地批准：行消失 + toast
  await rows.nth(1).getByRole("button", { name: "批准" }).click();
  await expect(page.getByText("已批准")).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText("退款客服")).toHaveCount(0);
  await expect(table.getByText("对账助手")).toBeVisible();

  // 再拒绝剩下那条 → 空态
  await table.getByRole("button", { name: "拒绝" }).click();
  await expect(page.getByText("已拒绝")).toBeVisible();
  await expect(page.getByText("暂无待审批的运行")).toBeVisible();
});

test("已处理页签：按时间倒序列出批准 / 拒绝 / 超时记录并显示操作人，可进运行详情；空库显示空态", async ({ page }) => {
  await loginAs(page);
  await page.goto("/approvals");
  await page.getByRole("link", { name: "已处理" }).click();
  await expect(page).toHaveURL(/view=done/);
  // 选中态要看得出来：当前页签白底浮起，另一个透明
  const doneTab = page.getByRole("link", { name: "已处理" });
  await expect(doneTab).toHaveAttribute("aria-current", "page");
  await expect(doneTab).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(doneTab).not.toHaveCSS("box-shadow", "none");
  await expect(page.getByRole("link", { name: "待审批" })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByText("暂无审批记录")).toBeVisible({ timeout: 60_000 });

  const approved = await seedWaitingRun("退款客服", "send_notification");
  const rejected = await seedWaitingRun("对账助手", "transfer_funds");
  const timedOut = await seedWaitingRun("风控助手", "freeze_account");
  expect((await page.request.post(`/api/runs/${approved}/approve`)).status()).toBe(200);
  expect((await page.request.post(`/api/runs/${rejected}/reject`)).status()).toBe(200);
  // 记录只能追加（触发器禁 UPDATE），时间顺序靠写入先后：批准 < 拒绝 < 下面直接落的超时记录
  // 超时：按扫描器的写法直接落一条无操作人的记录
  await db.execute(
    sql`update runs set status = 'failed', failure_reason = 'approval_timeout', finished_at = now() where id = ${timedOut}::uuid`,
  );
  await db.execute(
    sql`insert into approval_decisions (run_id, step_seq, decision, decided_by, decided_at, tool_calls, waiting_since)
        values (${timedOut}::uuid, 1, 'timeout', null, now() + interval '1 minute', '[{"name":"freeze_account","args":{"account":"u-1"}}]'::jsonb, now() - interval '70 minutes')`,
  );

  await page.goto("/approvals?view=done");
  const rows = page.getByRole("table").getByRole("row");
  await expect(rows).toHaveCount(4, { timeout: 60_000 });
  await expect(rows.nth(1)).toContainText("风控助手");
  await expect(rows.nth(1)).toContainText("freeze_account");
  await expect(rows.nth(1)).toContainText("超时自动拒绝");
  await expect(rows.nth(1)).toContainText("1 小时 11 分钟");
  await expect(rows.nth(2)).toContainText("对账助手");
  await expect(rows.nth(2)).toContainText("已拒绝");
  await expect(rows.nth(2)).toContainText("admin@example.com");
  await expect(rows.nth(3)).toContainText("退款客服");
  await expect(rows.nth(3)).toContainText("已批准");
  await expect(rows.nth(3)).toContainText("send_notification");
  // 纯展示：没有批准 / 拒绝按钮
  await expect(page.getByRole("button", { name: "批准" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "拒绝" })).toHaveCount(0);

  await rows.nth(3).getByRole("link", { name: "查看" }).click();
  await expect(page).toHaveURL(new RegExp(`/runs/${approved}$`));
});
