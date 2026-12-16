import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { agent_versions, agents, model_providers, skills, tools } from "@agent-base/db/schema";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as createAgent } from "../src/app/api/agents/route";
import { POST as publishAgent } from "../src/app/api/agents/[id]/publish/route";
import { GET as listVersions } from "../src/app/api/agents/[id]/versions/route";
import { POST as rollbackAgent } from "../src/app/api/agents/[id]/rollback/route";
import { GET as getAgent } from "../src/app/api/agents/[id]/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";

async function seed() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  const member = mustCookie(await login(post({ email: "admin@example.com", password: "admin-password" })));
  const [provider] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [{ id: "m1", contextWindow: 64000 }] })
    .returning();
  const [tool] = await db
    .insert(tools)
    .values({
      name: "get_order",
      description: "查订单",
      input_schema: { type: "object", properties: { id: { type: "string" } } },
      kind: "http",
      http_method: "GET",
      http_url: "http://orders/api",
      http_param_location: "query",
      http_headers_enc: { enc: "token-v1" },
    })
    .returning();
  const [skill] = await db.insert(skills).values({ name: "refund", body: "# 退款 v1" }).returning();
  const { agent } = (await (await createAgent(
    post(
      {
        name: "客服",
        providerId: provider!.id,
        model: "m1",
        systemPrompt: "提示 v1",
        toolIds: [tool!.id],
        skillIds: [skill!.id],
      },
      member,
    ),
  )).json()) as { agent: { id: string } };
  return { member, agentId: agent.id, tool, skill };
}

type VersionRow = { id: string; version: number; isProduction: boolean };

async function publish(member: string, agentId: string) {
  const res = await publishAgent(new Request(`http://localhost/api/agents/${agentId}/publish`, { method: "POST", headers: { cookie: member } }), {
    params: Promise.resolve({ id: agentId }),
  });
  return { res, body: (await res.json()) as { version?: VersionRow; error?: string } };
}

async function versionsOf(member: string, agentId: string) {
  const res = await listVersions(get(`/api/agents/${agentId}/versions`, member), { params: Promise.resolve({ id: agentId }) });
  return (await res.json()) as { versions: VersionRow[] };
}

async function versionConfig(agentId: string, version: number) {
  const [row] = await db
    .select({ config: agent_versions.config })
    .from(agent_versions)
    .where(and(eq(agent_versions.agent_id, agentId), eq(agent_versions.version, version)));
  return row!.config;
}

describe("发布与版本", () => {
  beforeEach(resetDb);

  it("首次发布为 v1，生产指针指向 v1，快照含完整定义", async () => {
    const { member, agentId, tool, skill } = await seed();
    const { res, body } = await publish(member, agentId);
    expect(res.status).toBe(200);
    expect(body.version!.version).toBe(1);
    expect(body.version!.isProduction).toBe(true);

    const detail = (await (await getAgent(get(`/api/agents/${agentId}`, member), { params: Promise.resolve({ id: agentId }) })).json()) as {
      agent: { productionVersionId: string | null };
    };
    expect(detail.agent.productionVersionId).toBe(body.version!.id);

    const config = await versionConfig(agentId, 1);
    expect(config.systemPrompt).toBe("提示 v1");
    expect(config.model).toMatchObject({ model: "m1" });
    expect(config.policy).toEqual({ maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 });
    const toolSnap = (config.tools as Array<Record<string, unknown>>)[0]!;
    expect(toolSnap).toMatchObject({
      toolId: tool!.id,
      name: "get_order",
      description: "查订单",
      httpMethod: "GET",
      httpUrl: "http://orders/api",
      httpParamLocation: "query",
    });
    expect(toolSnap.inputSchema).toEqual({ type: "object", properties: { id: { type: "string" } } });
    expect(toolSnap.httpHeaders).toBeUndefined(); // 凭证按引用，不快照
    expect((config.skills as Array<Record<string, unknown>>)[0]).toMatchObject({ skillId: skill!.id, name: "refund", body: "# 退款 v1" });
  });

  it("发布后改提示/工具描述/skill 正文不影响 v1 快照，再发布 v2 用新内容", async () => {
    const { member, agentId, tool, skill } = await seed();
    await publish(member, agentId);
    const v1Config = await versionConfig(agentId, 1);

    await db.update(tools).set({ description: "查订单 v2" }).where(eq(tools.id, tool!.id));
    await db.update(skills).set({ body: "# 退款 v2" }).where(eq(skills.id, skill!.id));
    await db.update(agents).set({ system_prompt: "提示 v2" }).where(eq(agents.id, agentId));

    expect(await versionConfig(agentId, 1)).toEqual(v1Config);
    const { body } = await publish(member, agentId);
    expect(body.version!.version).toBe(2);
    const v2Config = await versionConfig(agentId, 2);
    expect(v2Config.systemPrompt).toBe("提示 v2");
    expect((v2Config.tools as Array<Record<string, unknown>>)[0]!.description).toBe("查订单 v2");
    expect((v2Config.skills as Array<Record<string, unknown>>)[0]!.body).toBe("# 退款 v2");
  });

  it("轮换工具凭证不产生新版本，快照按 toolId 引用", async () => {
    const { member, agentId, tool } = await seed();
    await publish(member, agentId);
    await db.update(tools).set({ http_headers_enc: { enc: "token-v2" } }).where(eq(tools.id, tool!.id));
    const list = await versionsOf(member, agentId);
    expect(list.versions).toHaveLength(1); // 凭证不是快照内容，无需重新发布
    const config = await versionConfig(agentId, 1);
    expect((config.tools as Array<Record<string, unknown>>)[0]!.toolId).toBe(tool!.id);
  });

  it("回滚到历史版本：指针切换、不产生新版本", async () => {
    const { member, agentId } = await seed();
    for (const prompt of ["提示 v1", "提示 v2", "提示 v3"]) {
      await db.update(agents).set({ system_prompt: prompt }).where(eq(agents.id, agentId));
      await publish(member, agentId);
    }
    const before = await versionsOf(member, agentId);
    expect(before.versions.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(before.versions[2]!.isProduction).toBe(true);

    const v1 = before.versions[0]!;
    const res = await rollbackAgent(
      new Request(`http://localhost/api/agents/${agentId}/rollback`, {
        method: "POST",
        headers: { cookie: member, "content-type": "application/json" },
        body: JSON.stringify({ versionId: v1.id }),
      }),
      { params: Promise.resolve({ id: agentId }) },
    );
    expect(res.status).toBe(200);

    const after = await versionsOf(member, agentId);
    expect(after.versions).toHaveLength(3); // 回滚不产生新版本
    expect(after.versions[0]!.isProduction).toBe(true);
    expect(after.versions[2]!.isProduction).toBe(false);
    const detail = (await (await getAgent(get(`/api/agents/${agentId}`, member), { params: Promise.resolve({ id: agentId }) })).json()) as {
      agent: { productionVersionId: string | null };
    };
    expect(detail.agent.productionVersionId).toBe(v1.id);
  });

  it("对不存在的智能体发布返回 404", async () => {
    const { member } = await seed();
    const res = await publishAgent(new Request("http://localhost/api/agents/00000000-0000-0000-0000-000000000000/publish", { method: "POST", headers: { cookie: member } }), {
      params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000000" }),
    });
    expect(res.status).toBe(404);
  });

  it("草稿无变更也可再次发布（新版本号）", async () => {
    const { member, agentId } = await seed();
    await publish(member, agentId);
    const { body } = await publish(member, agentId);
    expect(body.version!.version).toBe(2);
  });
});
