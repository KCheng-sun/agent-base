import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as startRunRoute } from "../src/app/v1/agents/[id]/runs/route";
import { GET as getRunRoute } from "../src/app/v1/runs/[id]/route";
import { createAgent, issueApiKey, publishAgent, type AgentView, type VersionView } from "../src/lib/server/agents";
import { db } from "../src/lib/server/db";
import { resolveRunTarget } from "../src/lib/server/invocation";
import { mustCookie, post, resetDb } from "./setup";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";

const UUID = /^[0-9a-f-]{36}$/;

async function seedPublishedAgent(): Promise<{ agentId: string; apiKey: string; version1: string }> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  const agent = (await createAgent({ name: "客服", description: "", systemPrompt: "", providerId, model: "chat", fallbackProviderId: null, fallbackModel: null, policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null }, toolIds: [], skillIds: [] })) as AgentView;
  const v1 = (await publishAgent(agent.id)) as VersionView;
  const { apiKey } = (await issueApiKey(agent.id))!;
  return { agentId: agent.id, apiKey, version1: v1.id };
}

async function runRow(runId: string): Promise<Record<string, unknown>> {
  const res = (await db.execute(sql`select * from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<Record<string, unknown>> };
  return res.rows[0]!;
}

function startReq(agentId: string, key: string, body: unknown): Request {
  return new Request(`http://localhost/v1/agents/${agentId}/runs`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  await resetDb();
  mustCookie(await setupRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("/v1 外部发起", () => {
  it("有效 key：201 + run_id，运行 queued、mode=api、带 session_id 与版本", async () => {
    const { agentId, apiKey, version1 } = await seedPublishedAgent();
    const res = await startRunRoute(startReq(agentId, apiKey, { message: "帮我查订单 123", session_id: "sess-1" }), {
      params: Promise.resolve({ id: agentId }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { run_id: string };
    expect(body.run_id).toMatch(UUID);
    const row = await runRow(body.run_id);
    expect(row["status"]).toBe("queued");
    expect(row["mode"]).toBe("api");
    expect(row["agent_version_id"]).toBe(version1);
    expect(row["input"]).toBe("帮我查订单 123");
    expect(row["session_id"]).toBe("sess-1");
  });

  it("无效 key：401，不创建运行；key 属于别的智能体：401", async () => {
    const { agentId } = await seedPublishedAgent();
    const other = await seedPublishedAgent();
    const res = await startRunRoute(startReq(agentId, "ak_invalid", { message: "hi" }), { params: Promise.resolve({ id: agentId }) });
    expect(res.status).toBe(401);
    const res2 = await startRunRoute(startReq(agentId, other.apiKey, { message: "hi" }), { params: Promise.resolve({ id: agentId }) });
    expect(res2.status).toBe(401);
    const count = (await db.execute(sql`select count(*)::int as c from runs`)) as unknown as { rows: Array<{ c: number }> };
    expect(count.rows[0]!.c).toBe(0);
  });

  it("未发布智能体：409", async () => {
    const providerId = randomUUID();
    await db.execute(
      sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[]'::jsonb)`,
    );
    const agent = (await createAgent({ name: "草稿", description: "", systemPrompt: "", providerId, model: "chat", fallbackProviderId: null, fallbackModel: null, policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null }, toolIds: [], skillIds: [] })) as AgentView;
    const { apiKey } = (await issueApiKey(agent.id))!;
    const res = await startRunRoute(startReq(agent.id, apiKey, { message: "hi" }), { params: Promise.resolve({ id: agent.id }) });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("发布");
  });

  it("钉住不存在的版本：404，不创建运行；钉住存在的 v1：用该版本", async () => {
    const { agentId, apiKey, version1 } = await seedPublishedAgent();
    const res = await startRunRoute(startReq(agentId, apiKey, { message: "hi", version: 9 }), { params: Promise.resolve({ id: agentId }) });
    expect(res.status).toBe(404);
    const count = (await db.execute(sql`select count(*)::int as c from runs`)) as unknown as { rows: Array<{ c: number }> };
    expect(count.rows[0]!.c).toBe(0);

    const ok = await startRunRoute(startReq(agentId, apiKey, { message: "hi", version: 1 }), { params: Promise.resolve({ id: agentId }) });
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as { run_id: string };
    expect(await runRow(body.run_id)).toMatchObject({ agent_version_id: version1, status: "queued" });
  });
});

describe("resolveRunTarget", () => {
  const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };

  it("未指定版本：取生产版本的 id 与 policy", async () => {
    const { agentId, version1 } = await seedPublishedAgent();
    expect(await resolveRunTarget(agentId)).toEqual({ versionId: version1, policy: POLICY });
  });

  it("指定版本：返回该版本；不存在的版本与未发布都给出对应错误", async () => {
    const { agentId, version1 } = await seedPublishedAgent();
    expect(await resolveRunTarget(agentId, 1)).toEqual({ versionId: version1, policy: POLICY });
    expect(await resolveRunTarget(agentId, 9)).toEqual({ error: "version_not_found" });
    const providerId = randomUUID();
    await db.execute(
      sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
    );
    const draft = (await createAgent({ name: "草稿", description: "", systemPrompt: "", providerId, model: "chat", fallbackProviderId: null, fallbackModel: null, policy: POLICY, toolIds: [], skillIds: [] })) as AgentView;
    expect(await resolveRunTarget(draft.id)).toEqual({ error: "no_version" });
    expect(await resolveRunTarget(randomUUID())).toBeUndefined();
  });
});

describe("/v1 查询运行", () => {
  it("成功运行：状态、输出、步数与 token；无效 key 401；别人的运行 404", async () => {
    const { agentId, apiKey } = await seedPublishedAgent();
    const start = await startRunRoute(startReq(agentId, apiKey, { message: "hi" }), { params: Promise.resolve({ id: agentId }) });
    const { run_id: runId } = (await start.json()) as { run_id: string };
    // 模拟 worker 完成
    await db.execute(
      sql`update runs set status = 'succeeded', final_output = '订单 123 已发货', finished_at = now(), token_usage = '{"totalTokens": 42}'::jsonb where id = ${runId}::uuid`,
    );
    await db.execute(
      sql`insert into run_steps (run_id, seq, type, started_at, duration_ms) values (${runId}::uuid, 1, 'model_call', now(), 10), (${runId}::uuid, 2, 'final', now(), 5)`,
    );

    const req = (key: string, id: string) =>
      new Request(`http://localhost/v1/runs/${id}`, { headers: { authorization: `Bearer ${key}` } });
    expect((await getRunRoute(req("ak_invalid", runId), { params: Promise.resolve({ id: runId }) })).status).toBe(401);

    const other = await seedPublishedAgent();
    expect((await getRunRoute(req(other.apiKey, runId), { params: Promise.resolve({ id: runId }) })).status).toBe(404);

    const ok = await getRunRoute(req(apiKey, runId), { params: Promise.resolve({ id: runId }) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      status: "succeeded",
      final_output: "订单 123 已发货",
      failure_reason: null,
      step_count: 2,
      tokens: { totalTokens: 42 },
    });
  });

  it("缺失/格式错误的 Authorization：401", async () => {
    const { agentId, apiKey } = await seedPublishedAgent();
    const start = await startRunRoute(startReq(agentId, apiKey, { message: "hi" }), { params: Promise.resolve({ id: agentId }) });
    const { run_id: runId } = (await start.json()) as { run_id: string };
    const res = await getRunRoute(new Request(`http://localhost/v1/runs/${runId}`), { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(401);
  });
});
