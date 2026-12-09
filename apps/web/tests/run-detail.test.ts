import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getRunRoute } from "../src/app/api/runs/[id]/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { db } from "../src/lib/server/db";
import { getRun } from "../src/lib/server/runs";
import { get, mustCookie, post, resetDb } from "./setup";

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

async function seedTimeoutRun(): Promise<string> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p', 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const runId = randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, failure_reason, token_usage, execution_ms, finished_at)
        values (${runId}::uuid, ${agentId}::uuid, 'api', 'failed', '{}'::jsonb, '帮我退款', 'timeout', '{"totalTokens": 30}'::jsonb, 60000, now())`,
  );
  await db.execute(
    sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, tokens, model, input, output, error)
        values (${runId}::uuid, 1, 'model_call', now(), 100, '{"promptTokens": 10, "completionTokens": 5, "totalTokens": 15}'::jsonb, 'chat', null, null, null),
               (${runId}::uuid, 2, 'tool_call', now(), 20, null, null, '{"name": "refund_api", "args": {"amount": 200}}'::jsonb, null, null),
               (${runId}::uuid, 3, 'tool_result', now(), 59900, null, null, null, '{"ok": false, "error": "工具超时（59900ms）"}'::jsonb, '工具超时（59900ms）')`,
  );
  return runId;
}

describe("运行详情", () => {
  it("超时失败的运行：状态 failed、原因 timeout，时间线含 token、模型名与错误", async () => {
    const runId = await seedTimeoutRun();
    const detail = await getRun(runId);
    if (!detail) throw new Error("运行不存在");
    expect(detail.run.status).toBe("failed");
    expect(detail.run.failureReason).toBe("timeout");
    expect(detail.run.agentName).toBe("客服");
    expect(detail.run.tokens).toBe(30);
    expect(detail.run.executionMs).toBe(60000);

    expect(detail.steps.map((s) => s.type)).toEqual(["model_call", "tool_call", "tool_result"]);
    const [modelStep, toolCall, toolResult] = detail.steps;
    if (!modelStep || !toolCall || !toolResult) throw new Error("步骤不全");
    expect(modelStep.tokens).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    expect(modelStep.model).toBe("chat");
    expect(toolCall.input).toEqual({ name: "refund_api", args: { amount: 200 } });
    expect(toolResult.error).toBe("工具超时（59900ms）");
    expect(toolResult.output).toEqual({ ok: false, error: "工具超时（59900ms）" });
    expect(toolResult.durationMs).toBe(59900);
  });

  it("不存在的运行返回 null；路由 404 / 未登录 401", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    expect(await getRun(randomUUID())).toBeNull();
    const runId = await seedTimeoutRun();
    const missing = await getRunRoute(new Request(`http://localhost/api/runs/${randomUUID()}`, { headers: { cookie } }), {
      params: Promise.resolve({ id: randomUUID() }),
    });
    expect(missing.status).toBe(404);
    const unauth = await getRunRoute(new Request(`http://localhost/api/runs/${runId}`), { params: Promise.resolve({ id: runId }) });
    expect(unauth.status).toBe(401);
    const ok = await getRunRoute(new Request(`http://localhost/api/runs/${runId}`, { headers: { cookie } }), {
      params: Promise.resolve({ id: runId }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { run: { status: string }; steps: Array<{ type: string }> };
    expect(body.run.status).toBe("failed");
    expect(body.steps).toHaveLength(3);
  });
});
