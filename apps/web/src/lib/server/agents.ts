import { and, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { agentCreateSchema, agentUpdateSchema } from "@agent-base/core";
import { agent_skills, agent_tools, agents, skills, tools } from "@agent-base/db/schema";
import { db } from "./db";

export type AgentCreate = z.infer<typeof agentCreateSchema>;
export type AgentUpdate = z.infer<typeof agentUpdateSchema>;
type AgentRow = typeof agents.$inferSelect;

export interface AgentView {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  providerId: string;
  model: string;
  fallbackProviderId: string | null;
  fallbackModel: string | null;
  toolIds: string[];
  skillIds: string[];
  policy: Record<string, unknown>;
  productionVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const isFkViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23503" || err?.cause?.code === "23503";
};
async function mountsOf(agentId: string): Promise<{ toolIds: string[]; skillIds: string[] }> {
  const [toolRows, skillRows] = await Promise.all([
    db.select({ toolId: agent_tools.tool_id }).from(agent_tools).where(eq(agent_tools.agent_id, agentId)),
    db.select({ skillId: agent_skills.skill_id }).from(agent_skills).where(eq(agent_skills.agent_id, agentId)),
  ]);
  return { toolIds: toolRows.map((r) => r.toolId), skillIds: skillRows.map((r) => r.skillId) };
}

const toView = async (row: AgentRow): Promise<AgentView> => ({
  id: row.id,
  name: row.name,
  description: row.description,
  systemPrompt: row.system_prompt,
  providerId: row.provider_id,
  model: row.model,
  fallbackProviderId: row.fallback_provider_id,
  fallbackModel: row.fallback_model,
  ...(await mountsOf(row.id)),
  policy: row.policy,
  productionVersionId: row.production_version_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listAgents(): Promise<AgentView[]> {
  const rows = await db.select().from(agents).where(isNull(agents.deleted_at)).orderBy(agents.name);
  return Promise.all(rows.map(toView));
}

export async function getAgent(id: string): Promise<AgentView | undefined> {
  const [row] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, id), isNull(agents.deleted_at)));
  return row ? toView(row) : undefined;
}

async function setMounts(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], agentId: string, toolIds: string[], skillIds: string[]) {
  await tx.delete(agent_tools).where(eq(agent_tools.agent_id, agentId));
  if (toolIds.length) {
    await tx.insert(agent_tools).values(toolIds.map((toolId) => ({ agent_id: agentId, tool_id: toolId })));
  }
  await tx.delete(agent_skills).where(eq(agent_skills.agent_id, agentId));
  if (skillIds.length) {
    await tx.insert(agent_skills).values(skillIds.map((skillId) => ({ agent_id: agentId, skill_id: skillId })));
  }
}

export async function createAgent(input: AgentCreate): Promise<AgentView | { error: string }> {
  try {
    // toView 读挂载行用的另一个连接，须在事务提交后再查
    const row = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(agents)
        .values({
          name: input.name,
          description: input.description,
          system_prompt: input.systemPrompt,
          provider_id: input.providerId,
          model: input.model,
          fallback_provider_id: input.fallbackProviderId,
          fallback_model: input.fallbackModel,
          policy: input.policy,
          updated_at: new Date(),
        })
        .returning();
      await setMounts(tx, row!.id, input.toolIds, input.skillIds);
      return row!;
    });
    return toView(row);
  } catch (e) {
    if (isFkViolation(e)) return { error: "引用的供应商、工具或 skill 不存在" };
    throw e;
  }
}

export async function updateAgent(id: string, input: AgentUpdate): Promise<AgentView | undefined | { error: string }> {
  if (!(await getAgent(id))) return undefined;
  try {
    const row = await db.transaction(async (tx) => {
      const patch: Partial<typeof agents.$inferInsert> = { updated_at: new Date() };
      if (input.name !== undefined) patch.name = input.name;
      if (input.description !== undefined) patch.description = input.description;
      if (input.systemPrompt !== undefined) patch.system_prompt = input.systemPrompt;
      if (input.providerId !== undefined) patch.provider_id = input.providerId;
      if (input.model !== undefined) patch.model = input.model;
      if (input.fallbackProviderId !== undefined) patch.fallback_provider_id = input.fallbackProviderId;
      if (input.fallbackModel !== undefined) patch.fallback_model = input.fallbackModel;
      if (input.policy !== undefined) patch.policy = input.policy;
      await tx.update(agents).set(patch).where(eq(agents.id, id));
      if (input.toolIds !== undefined || input.skillIds !== undefined) {
        const current = await mountsOf(id);
        await setMounts(tx, id, input.toolIds ?? current.toolIds, input.skillIds ?? current.skillIds);
      }
      const [row] = await tx.select().from(agents).where(eq(agents.id, id));
      return row!;
    });
    return toView(row);
  } catch (e) {
    if (isFkViolation(e)) return { error: "引用的供应商、工具或 skill 不存在" };
    throw e;
  }
}

/** 复制草稿：同配置新 id，不复制发布指针。 */
export async function copyAgent(id: string): Promise<AgentView | undefined | { error: string }> {
  const source = await getAgent(id);
  if (!source) return undefined;
  return createAgent({
    name: `${source.name} 副本`,
    description: source.description,
    systemPrompt: source.systemPrompt,
    providerId: source.providerId,
    model: source.model,
    fallbackProviderId: source.fallbackProviderId,
    fallbackModel: source.fallbackModel,
    toolIds: source.toolIds,
    skillIds: source.skillIds,
    policy: source.policy as AgentCreate["policy"],
  });
}

/** 软删除：保留配置与运行记录，列表不再出现（7.3 会让其 API key 失效）。 */
export async function deleteAgent(id: string): Promise<boolean> {
  const rows = await db
    .update(agents)
    .set({ deleted_at: new Date(), updated_at: new Date() })
    .where(and(eq(agents.id, id), isNull(agents.deleted_at)))
    .returning();
  return rows.length > 0;
}

/** 7.2 发布用：挂载工具与 skill 的完整行。 */
export async function mountedTools(agentId: string) {
  return db
    .select()
    .from(tools)
    .innerJoin(agent_tools, eq(agent_tools.tool_id, tools.id))
    .where(eq(agent_tools.agent_id, agentId))
    .then((rows) => rows.map((r) => r.tools));
}

export async function mountedSkills(agentId: string) {
  return db
    .select()
    .from(skills)
    .innerJoin(agent_skills, eq(agent_skills.skill_id, skills.id))
    .where(eq(agent_skills.agent_id, agentId))
    .then((rows) => rows.map((r) => r.skills));
}

