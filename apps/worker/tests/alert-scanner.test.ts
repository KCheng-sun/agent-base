import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createDb } from "@agent-base/db";
import { alert_events, alert_rules, agents, evaluation_scores, evaluations, model_providers, runs } from "@agent-base/db/schema";
import { buildWebhookPayload, scanAlerts, sendAlertWebhook } from "../src/alert-scanner";
import { TEST_DATABASE_URL } from "./setup";

const db = createDb(TEST_DATABASE_URL);

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE TABLE alert_events, alert_rules, evaluation_scores, evaluations, dataset_cases, datasets, run_steps, runs, agent_subagents, agent_versions, agents, model_providers CASCADE`,
  );
});

const DEFAULT_POLICY = { maxSteps: 5, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 1, tokenBudget: null };

async function seedAgent() {
  const [p] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://stub", api_key_enc: "enc", models: [{ id: "m", contextWindow: 8192 }] })
    .returning();
  const [a] = await db
    .insert(agents)
    .values({ name: "客服", provider_id: p!.id, model: "m", system_prompt: "hi", policy: DEFAULT_POLICY })
    .returning();
  return { provider: p!, agent: a! };
}

async function seedRule(overrides: Partial<typeof alert_rules.$inferInsert> = {}) {
  const [r] = await db
    .insert(alert_rules)
    .values({
      name: "错误率告警",
      agent_id: null,
      window_minutes: 60,
      metric: "error_rate",
      threshold: 0.2,
      webhook_kind: "slack",
      webhook_url: "http://hook.test/slack",
      enabled: true,
      ...overrides,
    })
    .returning();
  return r!;
}

async function seedRun(agentId: string, opts: { status?: string; createdAt: Date; executionMs?: number; mode?: string }) {
  const [r] = await db
    .insert(runs)
    .values({
      agent_id: agentId,
      mode: opts.mode ?? "api",
      status: opts.status ?? "succeeded",
      input: "q",
      policy: DEFAULT_POLICY,
      execution_ms: opts.executionMs ?? 100,
      created_at: opts.createdAt,
      finished_at: opts.createdAt,
    })
    .returning();
  return r!;
}

describe("alert-scanner（Task 3.1）", () => {
  it("三种 webhook 载荷格式符合约定", () => {
    const info = {
      ruleName: "错误率告警",
      metric: "error_rate" as const,
      value: 0.35,
      threshold: 0.2,
      windowMinutes: 60,
      at: new Date("2026-12-14T10:00:00.000Z"),
    };
    const slack = buildWebhookPayload("slack", info);
    expect(slack).toHaveProperty("text");
    expect((slack as { text: string }).text).toContain("错误率告警");
    expect((slack as { text: string }).text).toContain("0.35");

    const wecom = buildWebhookPayload("wecom", info) as { msgtype: string; text: { content: string } };
    expect(wecom.msgtype).toBe("text");
    expect(wecom.text.content).toContain("错误率告警");

    const dingtalk = buildWebhookPayload("dingtalk", info) as { msgtype: string; text: { content: string } };
    expect(dingtalk.msgtype).toBe("text");
    expect(dingtalk.text.content).toContain("错误率告警");
  });

  it("进入违规触发一次，持续违规不重发，恢复后再违规重新触发", async () => {
    const { agent } = await seedAgent();
    const rule = await seedRule({ agent_id: agent.id, metric: "error_rate", threshold: 0.2, window_minutes: 60 });

    const calls: Array<{ url: string; body: unknown }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response("ok", { status: 200 });
    };

    const t0 = new Date("2026-12-14T12:00:00.000Z");
    // 窗口内无样本 → 不触发
    await scanAlerts({ db, now: t0, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(0);

    // 3 成功 1 失败 → error_rate = 0.25 > 0.2 → 首次触发
    await seedRun(agent.id, { status: "succeeded", createdAt: new Date(t0.getTime() - 5 * 60_000) });
    await seedRun(agent.id, { status: "succeeded", createdAt: new Date(t0.getTime() - 4 * 60_000) });
    await seedRun(agent.id, { status: "succeeded", createdAt: new Date(t0.getTime() - 3 * 60_000) });
    await seedRun(agent.id, { status: "failed", createdAt: new Date(t0.getTime() - 2 * 60_000) });

    await scanAlerts({ db, now: t0, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1);
    const [ruleAfter1] = await db.select().from(alert_rules).where(eq(alert_rules.id, rule.id));
    expect(ruleAfter1!.breach_since).not.toBeNull();

    // 持续违规：下一分钟再扫不重发
    await scanAlerts({ db, now: new Date(t0.getTime() + 60_000), fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1);

    // 补 6 条成功 → error_rate = 1/10 = 0.1 ≤ 0.2 → 恢复并清空 breach_since
    for (let i = 0; i < 6; i++) {
      await seedRun(agent.id, { status: "succeeded", createdAt: new Date(t0.getTime() + 2 * 60_000) });
    }
    await scanAlerts({ db, now: new Date(t0.getTime() + 3 * 60_000), fetchImpl: fakeFetch });
    const [ruleRecovered] = await db.select().from(alert_rules).where(eq(alert_rules.id, rule.id));
    expect(ruleRecovered!.breach_since).toBeNull();
    expect(calls).toHaveLength(1);

    // 再补 4 条失败 → error_rate = 5/14 ≈ 0.357 > 0.2 → 再次触发
    for (let i = 0; i < 4; i++) {
      await seedRun(agent.id, { status: "failed", createdAt: new Date(t0.getTime() + 4 * 60_000) });
    }
    await scanAlerts({ db, now: new Date(t0.getTime() + 5 * 60_000), fetchImpl: fakeFetch });
    expect(calls).toHaveLength(2);

    const events = await db.select().from(alert_events).where(eq(alert_events.rule_id, rule.id));
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.notified)).toBe(true);
  });

  it("judge_score_drop 环比下降超阈值触发，事件记录下降幅度", async () => {
    const { provider, agent } = await seedAgent();
    const [ev] = await db
      .insert(evaluations)
      .values({
        name: "在线",
        kind: "online",
        agent_id: agent.id,
        judge_model_json: { providerId: provider.id, model: "m" },
        rubric: "r",
        sample_rate: 1,
        status: "active",
      })
      .returning();
    const rule = await seedRule({
      name: "均分骤降",
      agent_id: agent.id,
      metric: "judge_score_drop",
      threshold: 0.5,
      window_minutes: 60,
      webhook_kind: "wecom",
    });

    const now = new Date("2026-12-14T14:00:00.000Z");
    // 上一窗口（12:00–13:00）：均分 4.2（5, 4, 4, 4, 4）
    const prevScores = [5, 4, 4, 4, 4];
    for (const s of prevScores) {
      const r = await seedRun(agent.id, { createdAt: new Date("2026-12-14T12:30:00.000Z") });
      await db.insert(evaluation_scores).values({ evaluation_id: ev!.id, run_id: r.id, score: s, reason: "ok" });
    }
    // 当前窗口（13:00–14:00）：均分 3.5（4, 3）
    for (const s of [4, 3]) {
      const r = await seedRun(agent.id, { createdAt: new Date("2026-12-14T13:30:00.000Z") });
      await db.insert(evaluation_scores).values({ evaluation_id: ev!.id, run_id: r.id, score: s, reason: "ok" });
    }

    const calls: unknown[] = [];
    await scanAlerts({
      db,
      now,
      fetchImpl: async (_url, init) => {
        calls.push(JSON.parse(String(init?.body)));
        return new Response("ok", { status: 200 });
      },
    });
    expect(calls).toHaveLength(1);
    const [evt] = await db.select().from(alert_events).where(eq(alert_events.rule_id, rule.id));
    expect(evt!.metric_value).toBeCloseTo(0.7, 5);
    expect(evt!.notified).toBe(true);
  });

  it("webhook 返回非 2xx 时事件记录为通知失败并附原因，不中断其他规则", async () => {
    const { agent } = await seedAgent();
    const r1 = await seedRule({ name: "失败规则", metric: "p95_latency", threshold: 500, webhook_url: "http://bad/hook" });
    const r2 = await seedRule({ name: "成功规则", metric: "p95_latency", threshold: 500, webhook_url: "http://good/hook", webhook_kind: "dingtalk" });

    const now = new Date("2026-12-14T15:00:00.000Z");
    await seedRun(agent.id, { createdAt: new Date(now.getTime() - 10_000), executionMs: 1200 });

    await scanAlerts({
      db,
      now,
      fetchImpl: async (url) => {
        if (String(url).includes("bad")) return new Response("boom", { status: 500 });
        return new Response("ok", { status: 200 });
      },
    });

    const [e1] = await db.select().from(alert_events).where(eq(alert_events.rule_id, r1.id));
    const [e2] = await db.select().from(alert_events).where(eq(alert_events.rule_id, r2.id));
    expect(e1!.notified).toBe(false);
    expect(e1!.error).toContain("500");
    expect(e2!.notified).toBe(true);
  });

  it("sendAlertWebhook 超时或网络异常返回 ok:false 与可读错误", async () => {
    const res = await sendAlertWebhook({
      kind: "slack",
      url: "http://down/hook",
      payload: {
        ruleName: "t",
        metric: "error_rate",
        value: 0.5,
        threshold: 0.2,
        windowMinutes: 60,
        at: new Date(),
      },
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("ECONNREFUSED");
  });

  it("待审批运行数：有条数即越界，通知一次并带智能体/工具，处理完重新武装再通知", async () => {
    const { agent } = await seedAgent();
    const rule = await seedRule({ name: "待审批提醒", metric: "approval_waiting", threshold: 0 });
    const calls: Array<{ body: { text: string } }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      calls.push({ body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response("ok", { status: 200 });
    };
    const waiting = await seedWaitingRun(agent.id);

    await scanAlerts({ db, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.text).toContain("当前值：1");
    expect(calls[0]!.body.text).toContain("最近：客服/refund_api");
    expect(calls[0]!.body.text).not.toContain("窗口");

    // 下一周期仍待审批：不重发
    await scanAlerts({ db, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1);

    // 处理完：重新武装
    await db.update(runs).set({ status: "queued" }).where(eq(runs.id, waiting.id));
    await scanAlerts({ db, fetchImpl: fakeFetch });
    const [recovered] = await db.select().from(alert_rules).where(eq(alert_rules.id, rule.id));
    expect(recovered!.breach_since).toBeNull();
    expect(calls).toHaveLength(1);

    // 又出现一条：再通知一次
    await seedWaitingRun(agent.id, "transfer_api");
    await scanAlerts({ db, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body.text).toContain("客服/transfer_api");
  });

  it("待审批运行数：只计作用范围内的运行，阈值未超过不触发", async () => {
    const { agent: own, provider } = await seedAgent();
    const [other] = await db
      .insert(agents)
      .values({ name: "对账助手", provider_id: provider.id, model: "m", system_prompt: "hi", policy: DEFAULT_POLICY })
      .returning();
    const rule = await seedRule({ agent_id: own.id, metric: "approval_waiting", threshold: 0 });
    const calls: Array<{ body: { text: string } }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      calls.push({ body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response("ok", { status: 200 });
    };
    await seedWaitingRun(own.id);
    await seedWaitingRun(other!.id);
    await scanAlerts({ db, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.text).toContain("当前值：1"); // 另一个智能体的那条不计

    await db.update(alert_rules).set({ threshold: 1, breach_since: null }).where(eq(alert_rules.id, rule.id));
    await scanAlerts({ db, fetchImpl: fakeFetch });
    expect(calls).toHaveLength(1); // 1 ≤ 阈值 1：不触发并重新武装
    const [after] = await db.select().from(alert_rules).where(eq(alert_rules.id, rule.id));
    expect(after!.breach_since).toBeNull();
  });
});

async function seedWaitingRun(agentId: string, toolName = "refund_api") {
  const [r] = await db
    .insert(runs)
    .values({
      agent_id: agentId,
      mode: "api",
      status: "waiting_approval",
      input: "退款",
      policy: DEFAULT_POLICY,
      pending_approval: { stepSeq: 1, toolCalls: [{ call: { id: `c-${toolName}`, name: toolName, args: { amount: 200 } }, sensitive: true }] },
    })
    .returning();
  return r!;
}
