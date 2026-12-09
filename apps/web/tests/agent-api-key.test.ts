import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { agents, model_providers } from "@agent-base/db/schema";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as createAgent } from "../src/app/api/agents/route";
import { POST as publishAgent } from "../src/app/api/agents/[id]/publish/route";
import { POST as issueApiKey } from "../src/app/api/agents/[id]/api-key/route";
import { GET as getAgent } from "../src/app/api/agents/[id]/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function seed() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  const member = mustCookie(await login(post({ email: "admin@example.com", password: "admin-password" })));
  const [provider] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [{ id: "m1", contextWindow: 64000 }] })
    .returning();
  const { agent } = (await (await createAgent(post({ name: "客服", providerId: provider!.id, model: "m1" }, member))).json()) as {
    agent: { id: string };
  };
  return { member, agentId: agent.id };
}

async function issue(member: string, agentId: string) {
  const res = await issueApiKey(new Request(`http://localhost/api/agents/${agentId}/api-key`, { method: "POST", headers: { cookie: member } }), {
    params: Promise.resolve({ id: agentId }),
  });
  return { res, body: (await res.json()) as { apiKey?: string; error?: string } };
}

async function resolveAgentByApiKey(key: string, version?: number) {
  const { resolveAgentByApiKey } = await import("../src/lib/server/agents");
  return resolveAgentByApiKey(key, version);
}

async function publish(member: string, agentId: string, prompt: string) {
  await db.update(agents).set({ system_prompt: prompt }).where(eq(agents.id, agentId));
  await publishAgent(new Request(`http://localhost/api/agents/${agentId}/publish`, { method: "POST", headers: { cookie: member } }), {
    params: Promise.resolve({ id: agentId }),
  });
}

describe("智能体 API key", () => {
  beforeEach(resetDb);

  it("签发：明文只返回一次，库里是 SHA-256，GET 不泄露", async () => {
    const { member, agentId } = await seed();
    const { res, body } = await issue(member, agentId);
    expect(res.status).toBe(200);
    expect(body.apiKey).toMatch(/^ak_[A-Za-z0-9_-]{43}$/);

    const [row] = await db.select({ hash: agents.api_key_hash }).from(agents).where(eq(agents.id, agentId));
    expect(row!.hash).toBe(sha256(body.apiKey!));
    expect(row!.hash).not.toContain(body.apiKey);

    const detail = (await (await getAgent(get(`/api/agents/${agentId}`, member), { params: Promise.resolve({ id: agentId }) })).json()) as {
      agent: Record<string, unknown> & { hasApiKey: boolean };
    };
    expect(detail.agent.hasApiKey).toBe(true);
    expect(JSON.stringify(detail)).not.toContain(body.apiKey!);
  });

  it("重置后旧 key 立即失效", async () => {
    const { member, agentId } = await seed();
    await publish(member, agentId, "提示 v1");
    const first = await issue(member, agentId);
    expect((await resolveAgentByApiKey(first.body.apiKey!))?.agent.id).toBe(agentId);

    const second = await issue(member, agentId);
    expect(second.body.apiKey).not.toBe(first.body.apiKey);
    expect(await resolveAgentByApiKey(first.body.apiKey!)).toBeNull();
    expect((await resolveAgentByApiKey(second.body.apiKey!))?.agent.id).toBe(agentId);
  });

  it("version 参数钉住历史版本，默认打生产版本", async () => {
    const { member, agentId } = await seed();
    await publish(member, agentId, "提示 v1");
    await publish(member, agentId, "提示 v2");
    const { body } = await issue(member, agentId);

    expect((await resolveAgentByApiKey(body.apiKey!))?.version.version).toBe(2);
    expect((await resolveAgentByApiKey(body.apiKey!, 1))?.version.config.systemPrompt).toBe("提示 v1");
    expect(await resolveAgentByApiKey(body.apiKey!, 99)).toBeNull();
  });

  it("删除后 key 失效（解析为 null，即外部 404）", async () => {
    const { member, agentId } = await seed();
    await publish(member, agentId, "提示 v1");
    const { body } = await issue(member, agentId);
    expect((await resolveAgentByApiKey(body.apiKey!))?.agent.id).toBe(agentId);

    await db.update(agents).set({ deleted_at: new Date() }).where(eq(agents.id, agentId));
    expect(await resolveAgentByApiKey(body.apiKey!)).toBeNull();
  });

  it("未发布的智能体：key 有效但无生产版本，解析为 null（草稿不可调用）", async () => {
    const { member, agentId } = await seed();
    const { body } = await issue(member, agentId);
    expect(body.apiKey).toMatch(/^ak_/);
    expect(await resolveAgentByApiKey(body.apiKey!)).toBeNull();
  });

  it("错误 key 解析为 null", async () => {
    const { member, agentId } = await seed();
    await publish(member, agentId, "提示 v1");
    await issue(member, agentId);
    expect(await resolveAgentByApiKey("ak_nope")).toBeNull();
  });

  it("对不存在的智能体签发返回 404；未登录 401", async () => {
    const { member } = await seed();
    const res = await issueApiKey(
      new Request("http://localhost/api/agents/00000000-0000-0000-0000-000000000000/api-key", { method: "POST", headers: { cookie: member } }),
      { params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000000" }) },
    );
    expect(res.status).toBe(404);

    const unauth = await issueApiKey(new Request("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ id: "x" }) });
    expect(unauth.status).toBe(401);
  });
});
