import { eq } from "drizzle-orm";
import type { Db } from "@agent-base/db";
import { agent_tools, agents, model_providers, tool_sources, tools } from "@agent-base/db/schema";
import { cipherFromEnv, runPolicySchema } from "@agent-base/core";

export interface SeedOptions {
  /** 内置示例 MCP 服务地址（compose 内为 http://example-mcp:8080/mcp） */
  exampleMcpUrl: string;
}

export interface SeedReport {
  /** 是否种入了任何数据（全部已存在则为 false） */
  seeded: boolean;
}

const SOURCE_NAME = "示例 MCP 源";
const PROVIDER_NAME = "示例供应商";
const AGENT_NAME = "示例智能体";

/** 种子工具定义与 apps/example-mcp 的 zod 定义保持一致。 */
const SEED_TOOLS: Array<{
  name: string;
  sourceToolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  sensitive: boolean;
}> = [
  {
    name: "get_time",
    sourceToolName: "get_time",
    description: "返回当前 UTC 时间（ISO 8601）",
    inputSchema: { type: "object", properties: {}, required: [] },
    sensitive: false,
  },
  {
    name: "echo",
    sourceToolName: "echo",
    description: "原样回显 text 参数",
    inputSchema: { type: "object", properties: { text: { type: "string", description: "要回显的文本" } }, required: ["text"] },
    sensitive: false,
  },
  {
    name: "notify",
    sourceToolName: "notify",
    description: "发送一条通知（敏感工具示例）",
    inputSchema: { type: "object", properties: { message: { type: "string", description: "通知内容" } }, required: ["message"] },
    sensitive: true,
  },
];

/**
 * 首启种子（幂等，不存在同名才种）：示例供应商占位（用户填真实地址与密钥）、
 * 示例 MCP 源与 3 个工具（notify 敏感）、挂载它们的示例智能体草稿。
 */
export async function seedExampleData(db: Db, options: SeedOptions): Promise<SeedReport> {
  let seeded = false;

  // 1) 示例供应商占位：base_url 留空，用户编辑填真实地址；模型占位 id 为 chat（示例智能体引用）
  const [existingProvider] = await db.select().from(model_providers).where(eq(model_providers.name, PROVIDER_NAME));
  let providerId = existingProvider?.id;
  if (!providerId) {
    const [row] = await db
      .insert(model_providers)
      .values({
        name: PROVIDER_NAME,
        type: "openai-compatible",
        base_url: "",
        api_key_enc: cipherFromEnv().encrypt(""),
        models: [],
      })
      .returning({ id: model_providers.id });
    providerId = row!.id;
    seeded = true;
  }

  // 2) 示例 MCP 源 + 工具（工具按名幂等，源按名幂等）
  const [existingSource] = await db.select().from(tool_sources).where(eq(tool_sources.name, SOURCE_NAME));
  let sourceId = existingSource?.id;
  if (!sourceId) {
    const [row] = await db
      .insert(tool_sources)
      .values({ name: SOURCE_NAME, kind: "mcp-http", url: options.exampleMcpUrl })
      .returning({ id: tool_sources.id });
    sourceId = row!.id;
    seeded = true;
  }
  const toolIds: string[] = [];
  for (const t of SEED_TOOLS) {
    const [existing] = await db.select().from(tools).where(eq(tools.name, t.name));
    if (existing) {
      toolIds.push(existing.id);
      continue;
    }
    const [row] = await db
      .insert(tools)
      .values({
        source_id: sourceId,
        source_tool_name: t.sourceToolName,
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
        sensitive: t.sensitive,
        kind: "mcp",
      })
      .returning({ id: tools.id });
    toolIds.push(row!.id);
    seeded = true;
  }

  // 3) 示例智能体草稿：不存在同名才种（不碰用户数据）
  const [existingAgent] = await db.select().from(agents).where(eq(agents.name, AGENT_NAME));
  if (!existingAgent) {
    const [agent] = await db
      .insert(agents)
      .values({
        name: AGENT_NAME,
        description: "首启种子：编辑示例供应商填入真实模型地址与密钥后即可发布试用。",
        system_prompt: "你是 Agent Base 的示例智能体，可以查询时间、回显文本并发送通知。请礼貌、简洁地回答。",
        provider_id: providerId,
        model: "chat",
        // 与创建表单一致的默认策略（编辑表单直接展示这些数字）
        policy: runPolicySchema.parse({}),
      })
      .returning({ id: agents.id });
    await db.insert(agent_tools).values(toolIds.map((tool_id) => ({ agent_id: agent!.id, tool_id })));
    seeded = true;
  }

  return { seeded };
}
