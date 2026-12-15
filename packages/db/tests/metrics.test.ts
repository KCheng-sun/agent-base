import { Client, Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/client";
import { computeRunMetrics } from "../src/metrics";
import { migrate } from "../src/migrate";
import { agents, evaluation_scores, evaluations, model_providers, run_steps, runs } from "../src/schema";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

let pool: Pool;
let db: Db;
let agentA: string;
let agentB: string;

beforeAll(async () => {
  const c = new Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
  pool = new Pool({ connectionString: TEST_DATABASE_URL });
  db = createDb(TEST_DATABASE_URL, pool);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query("TRUNCATE evaluation_scores, evaluations, run_steps, runs, agents, model_providers CASCADE");
  const [p] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [] })
    .returning();
  const [a] = await db
    .insert(agents)
    .values({ name: "A", provider_id: p!.id, model: "m", policy: {} })
    .returning();
  const [b] = await db
    .insert(agents)
    .values({ name: "B", provider_id: p!.id, model: "m", policy: {} })
    .returning();
  agentA = a!.id;
  agentB = b!.id;
});

describe("computeRunMetrics", () => {
  it("无样本时各指标为 null、terminalCount 为 0", async () => {
    const m = await computeRunMetrics(db, {});
    expect(m).toEqual({
      terminalCount: 0,
      errorRate: null,
      successRate: null,
      avgSteps: null,
      avgTokens: null,
      p95Ms: null,
      avgJudgeScore: null,
      judgeCount: 0,
    });
  });

  it("仅统计顶层 api 与 chat 运行，排除 playground、evaluation 与子运行", async () => {
    const [r1] = await db
      .insert(runs)
      .values({
        agent_id: agentA,
        mode: "api",
        status: "succeeded",
        policy: {},
        input: "1",
        execution_ms: 100,
        token_usage: { totalTokens: 50 },
      })
      .returning();
    await db.insert(run_steps).values({
      run_id: r1!.id,
      seq: 1,
      type: "final",
      started_at: new Date(),
      duration_ms: 10,
    });

    await db.insert(runs).values([
      {
        agent_id: agentA,
        mode: "chat",
        status: "failed",
        policy: {},
        input: "2",
        execution_ms: 300,
        token_usage: { totalTokens: 150 },
      },
      // 以下三类均应被排除
      {
        agent_id: agentA,
        mode: "playground",
        status: "failed",
        policy: {},
        input: "3",
        execution_ms: 9999,
        token_usage: { totalTokens: 9999 },
      },
      {
        agent_id: agentA,
        mode: "evaluation",
        status: "failed",
        policy: {},
        input: "4",
        execution_ms: 9999,
        token_usage: { totalTokens: 9999 },
      },
      {
        agent_id: agentA,
        mode: "api",
        status: "failed",
        parent_run_id: r1!.id,
        policy: {},
        input: "sub",
        execution_ms: 9999,
        token_usage: { totalTokens: 9999 },
      },
    ]);

    const m = await computeRunMetrics(db, { agentId: agentA });
    expect(m.terminalCount).toBe(2);
    expect(m.successRate).toBeCloseTo(0.5);
    expect(m.errorRate).toBeCloseTo(0.5);
    expect(m.avgSteps).toBeCloseTo(0.5);
    expect(m.avgTokens).toBeCloseTo(100);
    expect(m.p95Ms).toBeGreaterThanOrEqual(280);
    expect(m.p95Ms).toBeLessThanOrEqual(300);
  });

  it("按 agentId 与时间窗口过滤并汇总 judge 均分", async () => {
    const now = Date.now();
    const oldTime = new Date(now - 120 * 60_000);
    const inWin = new Date(now - 10 * 60_000);

    const [ev] = await db
      .insert(evaluations)
      .values({
        name: "online",
        kind: "online",
        agent_id: agentA,
        judge_model_json: { providerId: "p", model: "m" },
        rubric: "r",
        sample_rate: 1,
        status: "active",
      })
      .returning();

    const [rOld, r1, r2, rOther] = await db
      .insert(runs)
      .values([
        { agent_id: agentA, mode: "api", status: "succeeded", policy: {}, input: "old", created_at: oldTime, execution_ms: 50 },
        { agent_id: agentA, mode: "api", status: "succeeded", policy: {}, input: "1", created_at: inWin, execution_ms: 100 },
        { agent_id: agentA, mode: "chat", status: "succeeded", policy: {}, input: "2", created_at: inWin, execution_ms: 200 },
        { agent_id: agentB, mode: "api", status: "failed", policy: {}, input: "b", created_at: inWin, execution_ms: 500 },
      ])
      .returning();

    await db.insert(evaluation_scores).values([
      { evaluation_id: ev!.id, run_id: rOld!.id, score: 1, reason: "old" },
      { evaluation_id: ev!.id, run_id: r1!.id, score: 4, reason: "good" },
      { evaluation_id: ev!.id, run_id: r2!.id, score: 2, reason: "meh" },
    ]);

    const m = await computeRunMetrics(db, {
      agentId: agentA,
      from: new Date(now - 60 * 60_000),
      to: new Date(now),
    });
    expect(m.terminalCount).toBe(2);
    expect(m.successRate).toBe(1);
    expect(m.judgeCount).toBe(2);
    expect(m.avgJudgeScore).toBeCloseTo(3);

    const mAll = await computeRunMetrics(db, {
      from: new Date(now - 60 * 60_000),
      to: new Date(now),
    });
    expect(mAll.terminalCount).toBe(3);
    expect(mAll.errorRate).toBeCloseTo(1 / 3);
    expect(rOther).toBeDefined();
  });
});
