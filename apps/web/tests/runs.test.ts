import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as listRunsRoute } from "../src/app/api/runs/route";
import { db } from "../src/lib/server/db";
import { listRuns } from "../src/lib/server/runs";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { get, mustCookie, post, resetDb } from "./setup";

interface SeedRun {
  mode?: string;
  status?: string;
  agentId?: string;
  executionMs?: number;
  tokens?: number | null;
  steps?: number;
  createdAt?: Date;
  failureReason?: string | null;
  sessionId?: string;
}

async function seedAgent(name: string): Promise<string> {
  const id = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`${name}-provider`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${id}::uuid, ${name}, ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  return id;
}

/** 直接落 runs + run_steps（绕过队列与 worker，只测读路径）。 */
async function seedRun(opts: SeedRun = {}): Promise<string> {
  const agentId = opts.agentId ?? (await seedAgent(`agent-${randomUUID().slice(0, 6)}`));
  const runId = randomUUID();
  const status = opts.status ?? "succeeded";
  const tokenUsage = opts.tokens === undefined || opts.tokens === null ? null : JSON.stringify({ totalTokens: opts.tokens });
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, failure_reason, token_usage, execution_ms, created_at, started_at, finished_at, session_id)
        values (${runId}::uuid, ${agentId}::uuid, ${opts.mode ?? "api"}, ${status}, '{}'::jsonb, 'hi', 'ok', ${opts.failureReason ?? null}, coalesce(${tokenUsage}::jsonb, '{}'::jsonb), ${opts.executionMs ?? 1000}, ${opts.createdAt ?? new Date()}, now(), now(), ${opts.sessionId ?? null})`,
  );
  const steps = opts.steps ?? 3;
  for (let seq = 1; seq <= steps; seq++) {
    await db.execute(
      sql`insert into run_steps (run_id, seq, type, started_at, duration_ms) values (${runId}::uuid, ${seq}, 'model_call', now(), 10)`,
    );
  }
  return runId;
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("运行列表", () => {
  it("指标排除 playground：10 次 api 成功 + 5 次 playground 失败 → 成功率 100%", async () => {
    const agentId = await seedAgent("客服");
    for (let i = 0; i < 10; i++) {
      await seedRun({ agentId, mode: "api", status: "succeeded", tokens: 100, steps: 3, executionMs: 1000 });
    }
    for (let i = 0; i < 5; i++) {
      await seedRun({ agentId, mode: "playground", status: "failed", failureReason: "timeout", tokens: 50, steps: 1, executionMs: 5000 });
    }

    const { items: runs, metrics } = await listRuns({});
    expect(runs).toHaveLength(15);
    expect(metrics.successRate).toBe(1);
    expect(metrics.avgSteps).toBe(3);
    expect(metrics.avgTokens).toBe(100);
    expect(metrics.p95Ms).toBe(1000);
    const failed = runs.find((r) => r.status === "failed")!;
    expect(failed.failureReason).toBe("timeout");
    expect(runs.find((r) => r.status === "succeeded")!.agentName).toBe("客服");
  });

  it("指标包含 mode=chat：10 次 api 成功 + 2 次 chat（1 次失败）→ 成功率 11/12", async () => {
    const agentId = await seedAgent("客服");
    for (let i = 0; i < 10; i++) {
      await seedRun({ agentId, mode: "api", status: "succeeded" });
    }
    await seedRun({ agentId, mode: "chat", status: "succeeded" });
    await seedRun({ agentId, mode: "chat", status: "failed", failureReason: "model_error" });

    const { metrics } = await listRuns({});
    expect(metrics.successRate).toBe(11 / 12);
  });

  it("筛选：status / mode / agentId / 时间范围", async () => {
    const agentA = await seedAgent("A");
    const agentB = await seedAgent("B");
    const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
    await seedRun({ agentId: agentA, mode: "api", status: "succeeded" });
    await seedRun({ agentId: agentA, mode: "playground", status: "failed", failureReason: "model_error" });
    await seedRun({ agentId: agentB, mode: "api", status: "failed", failureReason: "timeout", createdAt: old });

    expect((await listRuns({ status: "failed" })).items.every((r) => r.status === "failed")).toBe(true);
    expect((await listRuns({ status: "failed" })).items).toHaveLength(2);
    expect((await listRuns({ mode: "api" })).items).toHaveLength(2);
    expect((await listRuns({ agentId: agentA })).items).toHaveLength(2);
    const last7d = await listRuns({ from: new Date(Date.now() - 7 * 24 * 3600 * 1000) });
    expect(last7d.items).toHaveLength(2);
    // 时间过滤同样作用于指标（B 的 40 天前失败运行不计入）
    expect(last7d.metrics.successRate).toBe(1);
    // agentId 过滤作用于指标
    expect((await listRuns({ agentId: agentB })).metrics.successRate).toBe(0);
  });

  it("筛选：sessionId（聊天页按会话还原对话），路由透传参数", async () => {
    const agentId = await seedAgent("客服");
    await seedRun({ agentId, mode: "chat", sessionId: "s1" });
    await seedRun({ agentId, mode: "chat", sessionId: "s1" });
    await seedRun({ agentId, mode: "chat", sessionId: "s2" });

    expect((await listRuns({ sessionId: "s1" })).items).toHaveLength(2);
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const res = await listRunsRoute(get(`/api/runs?agentId=${agentId}&sessionId=s2&mode=chat`, cookie));
    expect(((await res.json()) as { runs: unknown[] }).runs).toHaveLength(1);
  });

  it("无终态 api 运行时成功率为 null 而非 0", async () => {
    await seedRun({ mode: "api", status: "running" });
    const { metrics } = await listRuns({});
    expect(metrics.successRate).toBeNull();
  });

  it("路由：未登录 401，登录后返回 runs + metrics", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    await seedRun({ mode: "api", status: "succeeded" });
    expect((await listRunsRoute(get("/api/runs", null))).status).toBe(401);
    const res = await listRunsRoute(get("/api/runs?status=succeeded&mode=api", cookie));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { runs: unknown[]; metrics: { successRate: number | null } };
    expect(body.runs).toHaveLength(1);
    expect(body.metrics.successRate).toBe(1);
  });
});
