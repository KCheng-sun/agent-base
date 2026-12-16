import { eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { agents, model_providers } from "@agent-base/db/schema";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as createUser } from "../src/app/api/users/route";
import { GET as listAgents, POST as createAgent } from "../src/app/api/agents/route";
import { DELETE as deleteAgent, GET as getAgent, PATCH } from "../src/app/api/agents/[id]/route";
import { POST as copyAgent } from "../src/app/api/agents/[id]/copy/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";
import { tools as toolsTable, skills as skillsTable, agent_tools, agent_skills } from "@agent-base/db/schema";

async function bootstrap() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  expect((await createUser(post({ email: "m@example.com", password: "member-password" }, admin))).status).toBe(200);
  const member = mustCookie(await login(post({ email: "m@example.com", password: "member-password" })));
  return { admin, member };
}

async function seedProvider() {
  const [row] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [{ id: "m1", contextWindow: 64000 }] })
    .returning();
  return row!;
}

async function seedToolAndSkill() {
  const [tool] = await db
    .insert(toolsTable)
    .values({ name: "get_order", input_schema: { type: "object" }, kind: "http", http_method: "GET", http_url: "http://x", http_param_location: "query" })
    .returning();
  const [skill] = await db.insert(skillsTable).values({ name: "s1", body: "# s1" }).returning();
  return { tool: tool!, skill: skill! };
}

const valid = (providerId: string) => ({ name: "退款客服", providerId, model: "m1", systemPrompt: "你是退款专员" });

describe("智能体草稿", () => {
  beforeEach(resetDb);

  it("迭代 4 前创建、策略缺审批超时字段的智能体：读取时按默认 60 分钟补齐", async () => {
    const { member, providerId } = await fresh();
    const [legacy] = await db
      .insert(agents)
      .values({ name: "旧智能体", provider_id: providerId, model: "chat", policy: { maxSteps: 5, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 1, tokenBudget: null } })
      .returning();
    const res = await getAgent(get(`/api/agents/${legacy!.id}`, member), { params: Promise.resolve({ id: legacy!.id }) });
    expect(res.status).toBe(200);
    const { agent } = (await res.json()) as { agent: { policy: { approvalTimeoutMinutes: number | null } } };
    expect(agent.policy.approvalTimeoutMinutes).toBe(60);
  });
  /** 每个用例独立的登录用户与供应商。 */
  async function fresh() {
    const users = await bootstrap();
    return { ...users, providerId: (await seedProvider()).id };
  }

  it("member 创建草稿：默认策略生效，未发布", async () => {
    const { member, providerId } = await fresh();
    const res = await createAgent(post(valid(providerId), member));
    expect(res.status).toBe(200);
    const { agent } = (await res.json()) as {
      agent: { id: string; policy: Record<string, unknown>; productionVersionId: string | null; toolIds: string[]; skillIds: string[] };
    };
    expect(agent.policy).toEqual({
      maxSteps: 20,
      timeoutMs: 300_000,
      perToolTimeoutMs: 60_000,
      maxRetries: 3,
      tokenBudget: null,
      approvalTimeoutMinutes: 60,
    });
    expect(agent.productionVersionId).toBeNull();
    expect(agent.toolIds).toEqual([]);

    const list = (await (await listAgents(get("/api/agents", member))).json()) as { agents: Array<{ name: string }> };
    expect(list.agents.map((a) => a.name)).toEqual(["退款客服"]);
  });

  it("策略非法被拒绝并指出字段", async () => {
    const { member, providerId } = await fresh();
    const bad1 = await createAgent(post({ ...valid(providerId), policy: { maxSteps: 0 } }, member));
    expect(bad1.status).toBe(400);
    const body1 = (await bad1.json()) as { fields: Array<{ path: string }> };
    expect(body1.fields.map((f) => f.path)).toContain("policy.maxSteps");

    const bad2 = await createAgent(post({ ...valid(providerId), policy: { tokenBudget: -1 } }, member));
    expect(bad2.status).toBe(400);
    const body2 = (await bad2.json()) as { fields: Array<{ path: string }> };
    expect(body2.fields.map((f) => f.path)).toContain("policy.tokenBudget");
  });

  it("挂载工具与 skill、编辑字段", async () => {
    const { member, providerId } = await fresh();
    const { tool, skill } = await seedToolAndSkill();
    const { agent } = (await (await createAgent(post({ ...valid(providerId), toolIds: [tool.id], skillIds: [skill.id] }, member))).json()) as {
      agent: { id: string; toolIds: string[]; skillIds: string[] };
    };
    expect(agent.toolIds).toEqual([tool.id]);
    expect(agent.skillIds).toEqual([skill.id]);

    const patched = await PATCH(
      new Request(`http://localhost/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: { cookie: member, "content-type": "application/json" },
        body: JSON.stringify({ name: "退款客服 v2", systemPrompt: "新提示", toolIds: [] }),
      }),
      { params: Promise.resolve({ id: agent.id }) },
    );
    expect(patched.status).toBe(200);
    const detail = (await (await getAgent(get(`/api/agents/${agent.id}`, member), { params: Promise.resolve({ id: agent.id }) })).json()) as {
      agent: { name: string; systemPrompt: string; toolIds: string[]; skillIds: string[] };
    };
    expect(detail.agent.name).toBe("退款客服 v2");
    expect(detail.agent.systemPrompt).toBe("新提示");
    expect(detail.agent.toolIds).toEqual([]);
    expect(detail.agent.skillIds).toEqual([skill.id]);
  });

  it("复制草稿：配置一致、id 与名称不同、未发布", async () => {
    const { member, providerId } = await fresh();
    const { tool } = await seedToolAndSkill();
    const { agent } = (await (await createAgent(post({ ...valid(providerId), toolIds: [tool.id] }, member))).json()) as {
      agent: { id: string };
    };
    const res = await copyAgent(new Request(`http://localhost/api/agents/${agent.id}/copy`, { method: "POST", headers: { cookie: member } }), {
      params: Promise.resolve({ id: agent.id }),
    });
    expect(res.status).toBe(200);
    const { agent: copy } = (await res.json()) as { agent: { id: string; name: string; toolIds: string[]; policy: unknown } };
    expect(copy.id).not.toBe(agent.id);
    expect(copy.name).toMatch(/退款客服/);
    expect(copy.toolIds).toEqual([tool.id]);

    const source = (await (await getAgent(get(`/api/agents/${agent.id}`, member), { params: Promise.resolve({ id: agent.id }) })).json()) as {
      agent: { name: string };
    };
    expect(source.agent.name).toBe("退款客服");
  });

  it("软删除：列表消失、行保留", async () => {
    const { member, providerId } = await fresh();
    const { agent } = (await (await createAgent(post(valid(providerId), member))).json()) as { agent: { id: string } };
    const res = await deleteAgent(new Request(`http://localhost/api/agents/${agent.id}`, { method: "DELETE", headers: { cookie: member } }), {
      params: Promise.resolve({ id: agent.id }),
    });
    expect(res.status).toBe(200);

    const list = (await (await listAgents(get("/api/agents", member))).json()) as { agents: unknown[] };
    expect(list.agents).toHaveLength(0);
    const gone = await getAgent(get(`/api/agents/${agent.id}`, member), { params: Promise.resolve({ id: agent.id }) });
    expect(gone.status).toBe(404);
    expect(await db.select().from(agents).where(eq(agents.id, agent.id))).toHaveLength(1);
    expect(await db.select().from(agents).where(isNull(agents.deleted_at))).toHaveLength(0);
  });

  it("引用不存在的供应商或工具被拒绝", async () => {
    const { member, providerId } = await fresh();
    const badProvider = await createAgent(post(valid("00000000-0000-0000-0000-000000000000"), member));
    expect(badProvider.status).toBe(400);

    const { tool } = await seedToolAndSkill();
    const badTool = await createAgent(post({ ...valid(providerId), toolIds: [tool.id, "00000000-0000-0000-0000-000000000000"] }, member));
    expect(badTool.status).toBe(400);
    // 原子性：失败的创建不落库
    expect(await db.select().from(agent_tools)).toHaveLength(0);
    void agent_skills;
  });

  it("未登录 401", async () => {
    const { providerId } = await fresh();
    const res = await createAgent(post(valid(providerId), null));
    expect(res.status).toBe(401);
  });
});
