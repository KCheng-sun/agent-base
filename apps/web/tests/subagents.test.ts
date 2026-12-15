import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { agent_subagents, agent_versions, agents } from "@agent-base/db/schema";
import { mustCookie, post, resetDb } from "./setup";
import {
  createAgent,
  deleteAgent,
  getAgent,
  publishAgent,
  updateAgent,
  type AgentView,
} from "../src/lib/server/agents";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";

const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null };
let cookie: string;

async function seedProvider() {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${"p-" + randomUUID().slice(0, 8)}, 'openai-compatible', 'http://stub/v1', 'enc', '[]'::jsonb)`,
  );
  return providerId;
}

async function seedAgent(name: string): Promise<AgentView> {
  const created = await createAgent({
    name,
    description: `${name} 的描述`,
    systemPrompt: `你是 ${name}。`,
    providerId: await seedProvider(),
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: POLICY,
    toolIds: [],
    skillIds: [],
  });
  if ("error" in created) throw new Error(created.error);
  return created;
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(
    sql`truncate table agent_subagents, run_steps, runs, agent_versions, agents, model_providers restart identity cascade`,
  );
});

describe("子智能体挂载与防环（Task 4.2）", () => {
  it("挂载已发布子智能体；自引用 409；未发布不能挂；slug 冲突 409", async () => {
    const a = await seedAgent("A");
    const b = await seedAgent("Order Lookup");
    const b2 = await seedAgent("Order-Lookup");

    // 未发布不能挂
    const notPublished = await updateAgent(a.id, { subagentIds: [b.id] });
    expect(notPublished).toEqual({ error: expect.stringContaining("尚未发布") });

    await publishAgent(b.id);
    await publishAgent(b2.id);

    // slug 冲突：Order Lookup 与 Order-Lookup 都生成 run_subagent_order-lookup
    const conflict = await updateAgent(a.id, { subagentIds: [b.id, b2.id] });
    expect(conflict).toEqual({ error: expect.stringContaining("冲突") });

    // 自引用
    await publishAgent(a.id);
    const selfRef = await updateAgent(a.id, { subagentIds: [a.id] });
    expect(selfRef).toEqual({ error: expect.stringContaining("不能挂载自己") });

    // 正常挂载
    const ok = await updateAgent(a.id, { subagentIds: [b.id] });
    expect(ok && "error" in ok).toBe(false);
    expect((await getAgent(a.id))!.subagentIds).toEqual([b.id]);
  });

  it("间接环：A→B→C 后把 A 挂为 C 的子智能体被拒并列出环", async () => {
    const a = await seedAgent("A");
    const b = await seedAgent("B");
    const c = await seedAgent("C");
    await publishAgent(a.id);
    await publishAgent(b.id);
    await publishAgent(c.id);
    await updateAgent(c.id, { subagentIds: [b.id] }); // C → B
    await updateAgent(b.id, { subagentIds: [a.id] }); // B → A（此时无环：C→B→A）

    const cycle = await updateAgent(a.id, { subagentIds: [c.id] }); // A → C 闭环
    expect(cycle).toEqual({ error: expect.stringContaining("循环") });
    expect((cycle as { error: string }).error).toContain("A");
    expect((cycle as { error: string }).error).toContain("B");
    expect((cycle as { error: string }).error).toContain("C");
  });

  it("发布钉住子智能体当时生产版本；子智能体后续发版不影响已发布父版本", async () => {
    const parent = await seedAgent("Parent");
    const child = await seedAgent("Child");
    const childV1 = await publishAgent(child.id);
    expect(childV1 && "id" in childV1).toBe(true);

    await updateAgent(parent.id, { subagentIds: [child.id] });
    const parentV1 = await publishAgent(parent.id);
    expect(parentV1 && "config" in parentV1).toBe(true);
    const snap = (parentV1 as { config: { subagents?: Array<{ agentId: string; versionId: string; version: number }> } }).config.subagents!;
    expect(snap).toHaveLength(1);
    expect(snap[0]!.agentId).toBe(child.id);
    expect(snap[0]!.versionId).toBe((childV1 as { id: string }).id);
    expect(snap[0]!.version).toBe(1);

    // 子智能体发 v2
    await updateAgent(child.id, { systemPrompt: "v2" });
    const childV2 = await publishAgent(child.id);
    expect((childV2 as { version: number }).version).toBe(2);

    // 父 v1 快照仍是子 v1
    const [parentRow] = await db.select().from(agent_versions).where(eq(agent_versions.agent_id, parent.id));
    const cfg = parentRow!.config as { subagents: Array<{ versionId: string }> };
    expect(cfg.subagents[0]!.versionId).toBe((childV1 as { id: string }).id);
  });

  it("发布时子智能体无生产版本则 409", async () => {
    const parent = await seedAgent("P");
    const child = await seedAgent("NoVersion");
    // 直接写 agent_subagents 绕过草稿校验，模拟「挂上后子智能体版本被回滚清空」的竞态
    await db.insert(agent_subagents).values({ agent_id: parent.id, subagent_id: child.id });
    const res = await publishAgent(parent.id);
    expect(res).toEqual({ error: expect.stringContaining("尚未发布") });
  });

  it("删除被其他草稿引用的智能体返回占用者；未被引用时可删", async () => {
    const a = await seedAgent("A");
    const b = await seedAgent("B");
    await publishAgent(b.id);
    await updateAgent(a.id, { subagentIds: [b.id] });

    const blocked = await deleteAgent(b.id);
    expect(blocked).toEqual({ error: expect.stringContaining("被引用"), referrers: [{ id: a.id, name: "A" }] });

    const ok = await deleteAgent(a.id);
    expect(ok).toBe(true);
    const remaining = await db.select().from(agents).where(eq(agents.id, a.id));
    expect(remaining[0]!.deleted_at).not.toBeNull();
  });
});
