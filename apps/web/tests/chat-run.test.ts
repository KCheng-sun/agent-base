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

const DRAFT = (agent: AgentView, systemPrompt: string) => ({
  name: agent.name,
  description: agent.description,
  systemPrompt,
  providerId: agent.providerId,
  model: agent.model,
  fallbackProviderId: null,
  fallbackModel: null,
  toolIds: [],
  skillIds: [],
  policy: POLICY,
});

describe("POST /api/agents/{id}/chat/runs（对话发起：生产 / 草稿 / 指定版本）", () => {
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
    await updateAgent(agent.id, DRAFT(agent, "草稿在发布后改过。"));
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

  it("会话属于别的智能体：400，不创建运行", async () => {
    const a = await seedProviderAgent("你是甲。");
    const b = await seedProviderAgent("你是乙。");
    await publishAgent(a.id);
    await publishAgent(b.id);
    expect((await chatRunRoute(chatReq(a.id, { message: "hi", sessionId: "sess-a" }), ctx(a.id))).status).toBe(201);
    const res = await chatRunRoute(chatReq(b.id, { message: "hi", sessionId: "sess-a" }), ctx(b.id));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("会话不属于该智能体");
    const rows = (await db.execute(sql`select agent_id from runs`)) as unknown as { rows: Array<{ agent_id: string }> };
    expect(rows.rows.map((r) => r.agent_id)).toEqual([a.id]);
  });

  it("未发布：409，不创建运行", async () => {
    const agent = await seedProviderAgent();
    const res = await chatRunRoute(chatReq(agent.id, { message: "hi" }), ctx(agent.id));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("已发布版本");
    const rows = (await db.execute(sql`select count(*)::int as n from runs`)) as unknown as { rows: Array<{ n: number }> };
    expect(rows.rows[0]!.n).toBe(0);
  });

  it("target 显式为 production 与缺省等价：mode=chat、绑定生产版本", async () => {
    const agent = await seedProviderAgent();
    const v = (await publishAgent(agent.id)) as VersionView;
    const res = await chatRunRoute(chatReq(agent.id, { message: "hi", target: "production" }), ctx(agent.id));
    expect(res.status).toBe(201);
    const row = await runRow(((await res.json()) as { runId: string }).runId);
    expect(row["mode"]).toBe("chat");
    expect(row["agent_version_id"]).toBe(v.id);
  });

  it("target=draft：未发布也可发起；mode=playground、无版本、快照为当前草稿（含发布后改过的系统提示）", async () => {
    const agent = await seedProviderAgent();
    await publishAgent(agent.id);
    await updateAgent(agent.id, DRAFT(agent, "你是升级后的退款专员。"));
    const res = await chatRunRoute(chatReq(agent.id, { message: "帮我退款", sessionId: "sess-draft", target: "draft" }), ctx(agent.id));
    expect(res.status).toBe(201);
    const row = await runRow(((await res.json()) as { runId: string }).runId);
    expect(row["mode"]).toBe("playground");
    expect(row["status"]).toBe("queued");
    expect(row["session_id"]).toBe("sess-draft");
    expect(row["agent_version_id"]).toBeNull();
    expect((row["snapshot"] as { systemPrompt: string }).systemPrompt).toBe("你是升级后的退款专员。");

    // 从未发布过的智能体也能调试草稿
    const fresh = await seedProviderAgent();
    expect((await chatRunRoute(chatReq(fresh.id, { message: "hi", target: "draft" }), ctx(fresh.id))).status).toBe(201);
  });

  it("target=版本号：钉住该版本、无快照、mode=playground；版本不存在 404；智能体不存在 404", async () => {
    const agent = await seedProviderAgent();
    const v1 = (await publishAgent(agent.id)) as VersionView;
    await updateAgent(agent.id, DRAFT(agent, "发布后的草稿。"));
    const res = await chatRunRoute(chatReq(agent.id, { message: "hi", target: v1.version }), ctx(agent.id));
    expect(res.status).toBe(201);
    const row = await runRow(((await res.json()) as { runId: string }).runId);
    expect(row["mode"]).toBe("playground");
    expect(row["agent_version_id"]).toBe(v1.id);
    expect(row["snapshot"]).toBeNull();

    const bad = await chatRunRoute(chatReq(agent.id, { message: "hi", target: 99 }), ctx(agent.id));
    expect(bad.status).toBe(404);
    expect(((await bad.json()) as { error: string }).error).toContain("版本不存在");
    expect((await chatRunRoute(chatReq(randomUUID(), { message: "hi", target: 1 }), ctx(randomUUID()))).status).toBe(404);
  });

  it("target 不合法（未知字符串、负数、小数）：400，不创建运行", async () => {
    const agent = await seedProviderAgent();
    await publishAgent(agent.id);
    for (const target of ["bogus", -1, 1.5, true]) {
      expect((await chatRunRoute(chatReq(agent.id, { message: "hi", target }), ctx(agent.id))).status).toBe(400);
    }
    const rows = (await db.execute(sql`select count(*)::int as n from runs`)) as unknown as { rows: Array<{ n: number }> };
    expect(rows.rows[0]!.n).toBe(0);
  });
});
