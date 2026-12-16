import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createDb } from "@agent-base/db";
import { agents, approval_decisions, model_providers, run_steps, runs } from "@agent-base/db/schema";
import { expireApprovalTimeouts } from "../src/approval-timeout-scanner";
import { TEST_DATABASE_URL } from "./setup";

const db = createDb(TEST_DATABASE_URL);
const now = new Date("2026-12-16T12:00:00.000Z");

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE run_steps, runs, agent_versions, agents, model_providers CASCADE`);
});

const DEFAULT_POLICY = { maxSteps: 5, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 1, tokenBudget: null };

async function seedAgent(policy: Record<string, unknown> = {}) {
  const [p] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://stub", api_key_enc: "enc", models: [{ id: "m", contextWindow: 8192 }] })
    .returning();
  const [a] = await db
    .insert(agents)
    .values({ name: "退款助手", provider_id: p!.id, model: "m", system_prompt: "hi", policy: { ...DEFAULT_POLICY, approvalTimeoutMinutes: 60, ...policy } })
    .returning();
  return a!;
}

/** 一条等待审批的运行：tool_call 步骤在 minutesAgo 落库，随后置为 waiting_approval。 */
async function seedWaitingRun(agentId: string, opts: { minutesAgo: number; status?: string; policy?: Record<string, unknown> }) {
  const requestedAt = new Date(now.getTime() - opts.minutesAgo * 60_000);
  const policy = opts.policy ?? { ...DEFAULT_POLICY, approvalTimeoutMinutes: 60 };
  const [r] = await db
    .insert(runs)
    .values({
      agent_id: agentId,
      mode: "api",
      status: opts.status ?? "waiting_approval",
      input: "退款",
      policy,
      started_at: requestedAt,
      worker_id: "w1",
      claim_token: "tok",
      pending_approval: { stepSeq: 1, toolCalls: [{ call: { id: "c1", name: "refund_api", args: { amount: 200 } }, sensitive: true }] },
    })
    .returning();
  await db.insert(run_steps).values({ run_id: r!.id, seq: 1, type: "tool_call", started_at: requestedAt, duration_ms: 0, input: { name: "refund_api", args: { amount: 200 } } });
  return r!;
}

async function loadRun(id: string) {
  const [r] = await db.select().from(runs).where(eq(runs.id, id));
  return r!;
}

describe("审批超时扫描", () => {
  it("等待超过策略时长：failed / approval_timeout，清领取字段，无 tool_result", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 61 });
    const expired = await expireApprovalTimeouts({ db, now });
    expect(expired).toEqual([run.id]);
    const after = await loadRun(run.id);
    expect(after.status).toBe("failed");
    expect(after.failure_reason).toBe("approval_timeout");
    expect(after.finished_at).toEqual(now);
    expect(after.worker_id).toBeNull();
    expect(after.claim_token).toBeNull();
    const steps = await db.select().from(run_steps).where(eq(run_steps.run_id, run.id));
    expect(steps.map((s) => s.type)).toEqual(["tool_call"]);
  });

  it("未超时的运行不动", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 30 });
    expect(await expireApprovalTimeouts({ db, now })).toEqual([]);
    expect((await loadRun(run.id)).status).toBe("waiting_approval");
  });

  it("策略为不限（null）时永不超时", async () => {
    const agent = await seedAgent({ approvalTimeoutMinutes: null });
    const run = await seedWaitingRun(agent.id, { minutesAgo: 600, policy: { ...DEFAULT_POLICY, approvalTimeoutMinutes: null } });
    expect(await expireApprovalTimeouts({ db, now })).toEqual([]);
    expect((await loadRun(run.id)).status).toBe("waiting_approval");
  });

  it("运行策略缺该字段（迭代 4 前创建）按默认 60 分钟处理", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 61, policy: DEFAULT_POLICY });
    expect(await expireApprovalTimeouts({ db, now })).toEqual([run.id]);
    expect((await loadRun(run.id)).failure_reason).toBe("approval_timeout");
  });

  it("只看 waiting_approval：已被批准回到队列的运行不受影响", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 61, status: "queued" });
    expect(await expireApprovalTimeouts({ db, now })).toEqual([]);
    expect((await loadRun(run.id)).status).toBe("queued");
  });

  it("步骤缺失时退回 started_at 判断", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 61 });
    await db.delete(run_steps).where(eq(run_steps.run_id, run.id));
    expect(await expireApprovalTimeouts({ db, now })).toEqual([run.id]);
  });

  it("超时了结时写一条无操作人的超时记录，等待起点为闸门步骤时刻", async () => {
    const agent = await seedAgent();
    const run = await seedWaitingRun(agent.id, { minutesAgo: 61 });
    await seedWaitingRun(agent.id, { minutesAgo: 5 }); // 未超时：不写
    expect(await expireApprovalTimeouts({ db, now })).toEqual([run.id]);
    const rows = await db.select().from(approval_decisions).where(eq(approval_decisions.run_id, run.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      step_seq: 1,
      decision: "timeout",
      decided_by: null,
      tool_calls: [{ name: "refund_api", args: { amount: 200 } }],
      waiting_since: new Date(now.getTime() - 61 * 60_000),
    });
    expect(rows[0]!.decided_at).toBeInstanceOf(Date);
    expect(await db.select().from(approval_decisions)).toHaveLength(1);
  });
});

