import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as forkRoute } from "../src/app/api/runs/[id]/fork/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { db } from "../src/lib/server/db";
import { getRun, listRuns } from "../src/lib/server/runs";
import { mustCookie, post, resetDb } from "./setup";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";

/** 建智能体（provider 无真实 key 也能 fork：fork 只复制行不装配模型）并落一条带完整步骤的源运行。 */
async function seedSourceRun(): Promise<{ agentId: string; runId: string; sessionId?: string }> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const runId = randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, session_id, messages)
        values (${runId}::uuid, ${agentId}::uuid, 'api', 'succeeded', '{}'::jsonb, '帮我查单', '订单已发货', ${SESSION_ID}::uuid, '[]'::jsonb)`,
  );
  const steps: Array<[number, string, unknown, unknown, string | null]> = [
    [1, "model_call", null, { content: "先查订单", toolCalls: [{ id: "c1", name: "get_order", args: { id: "1" }, rawArgs: "{}" }] }, null],
    [2, "tool_call", { name: "get_order", args: { id: "1" }, callId: "c1" }, null, null],
    [3, "tool_result", { name: "get_order", args: { id: "1" }, callId: "c1" }, "订单=已发货", null],
    [4, "model_call", null, { content: "订单已发货", toolCalls: [] }, null],
    [5, "final", null, { content: "订单已发货" }, null],
  ];
  for (const [seq, type, input, output, error] of steps) {
    await db.execute(
      sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, input, output, error, model)
          values (${runId}::uuid, ${seq}, ${type}, now(), 5, ${input ? JSON.stringify(input) : null}::jsonb, ${output ? JSON.stringify(output) : null}::jsonb, ${error}, ${type === "model_call" ? "chat" : null})`,
    );
  }
  return { agentId, runId };
}

async function fork(runId: string, body: { seq: number }, cookie?: string) {
  const res = await forkRoute(new Request(`http://test/api/runs/${runId}/fork`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: runId }) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
});

let cookie = "";
beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

describe("POST /api/runs/[id]/fork（run-fork spec）", () => {
  it("从工具节点重跑：新运行 mode=playground、无会话、messages 停在「已请求该工具、尚无结果」", async () => {
    const { agentId, runId } = await seedSourceRun();
    const { status, body } = await fork(runId, { seq: 2 }, cookie);
    expect(status).toBe(201);
    const newId = (body.run as { id: string }).id;
    const [row] = await db.select().from((await import("@agent-base/db/schema")).runs).where(sql`${(await import("@agent-base/db/schema")).runs.id} = ${newId}`) as Array<Record<string, unknown>>;
    expect(row).toMatchObject({ agent_id: agentId, mode: "playground", status: "queued", session_id: null, forked_from_run_id: runId, forked_at_seq: 2, pending_approval: null });
    expect(row!.messages).toEqual([
      { role: "system", content: expect.any(String) },
      { role: "user", content: "帮我查单" },
      { role: "assistant", content: "先查订单", toolCalls: [{ id: "c1", name: "get_order", args: { id: "1" }, rawArgs: "{}" }] },
    ]);
    // 复制源运行版本/快照/策略
    expect(row!.snapshot).toBeNull();
    expect(row!.policy).toEqual({});
    // 源运行不变
    const source = await getRun(runId);
    expect(source!.run.status).toBe("succeeded");
    expect(source!.steps).toHaveLength(5);
    expect(source!.run.finalOutput).toBe("订单已发货");
  });

  it("从模型节点重跑：不包含该 model_call 的输出", async () => {
    const { runId } = await seedSourceRun();
    const { status, body } = await fork(runId, { seq: 4 }, cookie);
    expect(status).toBe(201);
    const newId = (body.run as { id: string }).id;
    const schema = await import("@agent-base/db/schema");
    const [row] = await db.select().from(schema.runs).where(sql`${schema.runs.id} = ${newId}`) as Array<Record<string, unknown>>;
    const msgs = row!.messages as Array<Record<string, unknown>>;
    expect(msgs).toHaveLength(4);
    expect(msgs[2]).toMatchObject({ role: "assistant", content: "先查订单" });
    expect(msgs[3]).toEqual({ role: "tool", toolCallId: "c1", name: "get_order", content: "订单=已发货", isError: false });
  });

  it("非 model_call/tool_call 节点返回 400 且提示只能从模型或工具调用节点重跑", async () => {
    const { runId } = await seedSourceRun();
    const bad1 = await fork(runId, { seq: 3 }, cookie);
    expect(bad1.status).toBe(400);
    expect(String(bad1.body.error)).toMatch(/只能从模型调用.*工具调用/);
    const bad2 = await fork(runId, { seq: 5 }, cookie);
    expect(bad2.status).toBe(400);
    const bad3 = await fork(runId, { seq: 99 }, cookie);
    expect(bad3.status).toBe(400);
  });

  it("敏感工具重新审批：派生运行无预批准，status=queued 等待 worker 领取", async () => {
    const { runId } = await seedSourceRun();
    const { status, body } = await fork(runId, { seq: 2 }, cookie);
    expect(status).toBe(201);
    expect(body.run).toMatchObject({ id: expect.any(String) });
    const schema = await import("@agent-base/db/schema");
    const [row] = await db.select().from(schema.runs).where(sql`${schema.runs.id} = ${(body.run as { id: string }).id}`) as Array<Record<string, unknown>>;
    expect(row!.pending_approval).toBeNull();
  });

  it("派生运行不计入指标与列表：listRuns 默认不含 playground？——按 spec 只要求指标不变，列表仍可见", async () => {
    const { runId } = await seedSourceRun();
    const before = await listRuns({});
    const { body } = await fork(runId, { seq: 2 }, cookie);
    const after = await listRuns({});
    expect(after.items.length).toBe(before.items.length + 1);
    expect(after.items.find((r) => r.id === (body.run as { id: string }).id)).toMatchObject({ mode: "playground", forkedFromRunId: runId });
    // 指标只算顶层 api/chat 运行：派生运行前后不变
    expect(after.metrics).toEqual(before.metrics);
  });
});
