import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createCipher } from "@agent-base/core";
import { db } from "../src/lib/server/db";
import { mustCookie, post, resetDb } from "./setup";
import { createAgent, publishAgent, updateAgent, type AgentView, type VersionView } from "../src/lib/server/agents";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as chatRunRoute } from "../src/app/api/agents/[id]/chat/runs/route";

const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");
const UUID = /^[0-9a-f-]{36}$/;
const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null };

async function seedProviderAgent(systemPrompt = "你是退款专员。"): Promise<AgentView> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  return (await createAgent({
    name: "客服",
    description: "",
    systemPrompt,
    providerId,
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: POLICY,
    toolIds: [],
    skillIds: [],
  })) as AgentView;
}

let cookie: string;

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

function chatReq(agentId: string, body: unknown, c: string | null = cookie): Request {
  return new Request(`http://localhost/api/agents/${agentId}/chat/runs`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}) },
    body: JSON.stringify(body),
  });
}

const ctx = (agentId: string) => ({ params: Promise.resolve({ id: agentId }) });

async function runRow(runId: string): Promise<Record<string, unknown>> {
  const res = (await db.execute(sql`select * from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<Record<string, unknown>> };
  return res.rows[0]!;
}

describe("POST /api/agents/{id}/chat/runs（聊天页发起）", () => {
  it("未登录：401；message 空：400；智能体不存在：404", async () => {
    const agent = await seedProviderAgent();
    await publishAgent(agent.id);
    expect((await chatRunRoute(chatReq(agent.id, { message: "hi" }, null), ctx(agent.id))).status).toBe(401);
    expect((await chatRunRoute(chatReq(agent.id, { message: "  " }), ctx(agent.id))).status).toBe(400);
    expect((await chatRunRoute(chatReq(randomUUID(), { message: "hi" }), ctx(randomUUID()))).status).toBe(404);
  });

  it("已发布：201 + runId；运行 queued、mode=chat、绑定生产版本（不是草稿）、带 session_id", async () => {
    const agent = await seedProviderAgent();
    const v = (await publishAgent(agent.id)) as VersionView;
    await updateAgent(agent.id, {
      name: "客服",
      description: "",
      systemPrompt: "草稿在发布后改过。",
      providerId: agent.providerId,
      model: agent.model,
      fallbackProviderId: null,
      fallbackModel: null,
      toolIds: [],
      skillIds: [],
      policy: POLICY,
    });
    const res = await chatRunRoute(chatReq(agent.id, { message: "帮我查订单 123", sessionId: "sess-chat-1" }), ctx(agent.id));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { runId: string };
    expect(body.runId).toMatch(UUID);
    const row = await runRow(body.runId);
    expect(row["status"]).toBe("queued");
    expect(row["mode"]).toBe("chat");
    expect(row["agent_version_id"]).toBe(v.id);
    expect(row["snapshot"]).toBeNull();
    expect(row["session_id"]).toBe("sess-chat-1");
  });

  it("未发布：409，不创建运行", async () => {
    const agent = await seedProviderAgent();
    const res = await chatRunRoute(chatReq(agent.id, { message: "hi" }), ctx(agent.id));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("已发布版本");
    const rows = (await db.execute(sql`select count(*)::int as n from runs`)) as unknown as { rows: Array<{ n: number }> };
    expect(rows.rows[0]!.n).toBe(0);
  });
});
