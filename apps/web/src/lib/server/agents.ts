import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { agentCreateSchema, agentUpdateSchema, runPolicySchema, AgentToolSnapshot, AgentVersionConfig } from "@agent-base/core";
import { agent_skills, agent_tools, agent_versions, agents, skill_attachments, skills, tools } from "@agent-base/db/schema";
import { cipher } from "./cipher";
import { db } from "./db";

export type AgentCreate = z.infer<typeof agentCreateSchema>;
export type AgentUpdate = z.infer<typeof agentUpdateSchema>;
type AgentRow = typeof agents.$inferSelect;
export type RunPolicy = z.infer<typeof runPolicySchema>;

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
  policy: RunPolicy;
  productionVersionId: string | null;
  hasApiKey: boolean;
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
  policy: row.policy as RunPolicy,
  productionVersionId: row.production_version_id,
  hasApiKey: row.api_key_hash != null,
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

export interface VersionView {
  id: string;
  version: number;
  isProduction: boolean;
  createdAt: Date;
  config: AgentVersionConfig;
}

const toolSnapshot = (t: typeof tools.$inferSelect): AgentToolSnapshot => ({
  toolId: t.id,
  name: t.name,
  description: t.description,
  inputSchema: t.input_schema as Record<string, unknown>,
  kind: t.kind as "mcp" | "http",
  sensitive: t.sensitive,
  ...(t.kind === "http"
    ? { httpMethod: t.http_method!, httpUrl: t.http_url!, httpParamLocation: t.http_param_location! }
    : { sourceId: t.source_id!, sourceToolName: t.source_tool_name! }),
});

/** 挂载 Skill 的附件元数据（不读 data 列，用 octet_length 取大小）。 */
async function skillAttachmentsMeta(
  skillIds: string[],
): Promise<Map<string, Array<{ filename: string; contentType: string; size: number }>>> {
  if (!skillIds.length) return new Map();
  const rows = await db
    .select({
      skillId: skill_attachments.skill_id,
      filename: skill_attachments.filename,
      contentType: skill_attachments.content_type,
      size: sql<number>`octet_length(${skill_attachments.data})`.mapWith(Number),
    })
    .from(skill_attachments)
    .where(inArray(skill_attachments.skill_id, skillIds))
    .orderBy(skill_attachments.filename);
  const map = new Map<string, Array<{ filename: string; contentType: string; size: number }>>();
  for (const r of rows) {
    map.set(r.skillId, [...(map.get(r.skillId) ?? []), { filename: r.filename, contentType: r.contentType, size: r.size }]);
  }
  return map;
}

/** 草稿当前配置快照：发布与 Playground 草稿运行共用。 */
export async function buildAgentConfig(agentId: string): Promise<AgentVersionConfig | undefined> {
  const agent = await getAgent(agentId);
  if (!agent) return undefined;
  const [toolRows, skillRows] = await Promise.all([mountedTools(agentId), mountedSkills(agentId)]);
  const attachmentsBySkill = await skillAttachmentsMeta(skillRows.map((s) => s.id));
  return {
    systemPrompt: agent.systemPrompt,
    model: { providerId: agent.providerId, model: agent.model },
    fallbackModel:
      agent.fallbackProviderId && agent.fallbackModel
        ? { providerId: agent.fallbackProviderId, model: agent.fallbackModel }
        : null,
    policy: agent.policy as AgentVersionConfig["policy"],
    tools: toolRows.map(toolSnapshot),
    skills: skillRows.map((s) => ({
      skillId: s.id,
      name: s.name,
      body: s.body,
      // 附件只记元数据；正文按引用运行时读库（与凭证同原则，快照体积可控）
      ...((attachmentsBySkill.get(s.id)?.length ?? 0) > 0 ? { attachments: attachmentsBySkill.get(s.id)! } : {}),
    })),
  };
}

/** 发布：把草稿引用解析成完整定义快照，版本号递增，生产指针前移。 */
export async function publishAgent(agentId: string, userId?: string): Promise<VersionView | undefined | { error: string }> {
  const agent = await getAgent(agentId);
  if (!agent) return undefined;
  const config = await buildAgentConfig(agentId);
  if (!config) return undefined;
  try {
    return await db.transaction(async (tx) => {
      const [maxRow] = await tx
        .select({ max: sql<number>`coalesce(max(${agent_versions.version}), 0)` })
        .from(agent_versions)
        .where(eq(agent_versions.agent_id, agentId));
      const [row] = await tx
        .insert(agent_versions)
        .values({ agent_id: agentId, version: maxRow!.max + 1, config, created_by: userId ?? null })
        .returning();
      await tx
        .update(agents)
        .set({ production_version_id: row!.id, updated_at: new Date() })
        .where(eq(agents.id, agentId));
      return { id: row!.id, version: row!.version, isProduction: true, createdAt: row!.created_at, config };
    });
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    if (err?.code === "23505" || err?.cause?.code === "23505") return { error: "并发发布冲突，请重试" };
    throw e;
  }
}

export async function listVersions(agentId: string): Promise<VersionView[]> {
  const agent = await getAgent(agentId);
  if (!agent) return [];
  const rows = await db
    .select()
    .from(agent_versions)
    .where(eq(agent_versions.agent_id, agentId))
    .orderBy(agent_versions.version);
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    isProduction: row.id === agent.productionVersionId,
    createdAt: row.created_at,
    config: row.config as AgentVersionConfig,
  }));
}

/** 回滚：仅切生产指针，不产生新版本。 */
export async function rollbackAgent(agentId: string, versionId: string): Promise<AgentView | undefined | { error: string }> {
  const agent = await getAgent(agentId);
  if (!agent) return undefined;
  const [version] = await db
    .select()
    .from(agent_versions)
    .where(and(eq(agent_versions.id, versionId), eq(agent_versions.agent_id, agentId)));
  if (!version) return { error: "版本不存在" };
  await db
    .update(agents)
    .set({ production_version_id: versionId, updated_at: new Date() })
    .where(and(eq(agents.id, agentId), isNull(agents.deleted_at)));
  return getAgent(agentId);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** 签发或重置 API key：鉴权用 SHA-256，另存 MASTER_KEY 密文供登录后再查看（卡片「API key」弹窗）。 */
export async function issueApiKey(agentId: string): Promise<{ apiKey: string } | undefined> {
  if (!(await getAgent(agentId))) return undefined;
  const apiKey = `ak_${randomBytes(32).toString("base64url")}`;
  await db
    .update(agents)
    .set({ api_key_hash: sha256(apiKey), api_key_enc: cipher.encrypt(apiKey), updated_at: new Date() })
    .where(and(eq(agents.id, agentId), isNull(agents.deleted_at)));
  return { apiKey };
}

/**
 * 查看已签发的 key。viewable=false 的两种情况：迁移前只存了哈希、密文解不开（如换过 MASTER_KEY）——
 * 都只能重置后再查看，旧 key 在重置前照常可用。
 */
export async function getApiKey(agentId: string): Promise<{ hasApiKey: boolean; viewable: boolean; apiKey: string | null } | undefined> {
  const [row] = await db
    .select({ hash: agents.api_key_hash, enc: agents.api_key_enc })
    .from(agents)
    .where(and(eq(agents.id, agentId), isNull(agents.deleted_at)));
  if (!row) return undefined;
  if (!row.hash) return { hasApiKey: false, viewable: false, apiKey: null };
  let apiKey: string | null = null;
  if (row.enc) {
    try {
      apiKey = cipher.decrypt(row.enc);
    } catch {
      apiKey = null;
    }
  }
  return { hasApiKey: true, viewable: apiKey !== null, apiKey };
}

export interface ResolvedAgent {
  agent: AgentView;
  version: { id: string; version: number; config: AgentVersionConfig };
}

/** 外部 /v1 调用入口用：按 key 解析未删除智能体与目标版本（version 钉住，缺省取生产）。 */
export async function resolveAgentByApiKey(apiKey: string, version?: number): Promise<ResolvedAgent | null> {
  const hash = sha256(apiKey);
  const [row] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.api_key_hash, hash), isNull(agents.deleted_at)));
  if (!row?.api_key_hash) return null;
  if (!timingSafeEqual(Buffer.from(row.api_key_hash), Buffer.from(hash))) return null; // 规范要求的常量时间比较
  if (version === undefined && !row.production_version_id) return null; // 从未发布，草稿不可外部调用
  const [versionRow] =
    version === undefined
      ? await db.select().from(agent_versions).where(eq(agent_versions.id, row.production_version_id!))
      : await db
          .select()
          .from(agent_versions)
          .where(and(eq(agent_versions.agent_id, row.id), eq(agent_versions.version, version)));
  if (!versionRow) return null;
  return {
    agent: await toView(row),
    version: { id: versionRow.id, version: versionRow.version, config: versionRow.config as AgentVersionConfig },
  };
}

