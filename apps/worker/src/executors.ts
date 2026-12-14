import { and, eq, inArray } from "drizzle-orm";
import type { AgentVersionConfig, Cipher, ToolDefinition, ToolExecutor, ToolResult } from "@agent-base/core";
import { HttpToolExecutor, McpToolExecutor, SKILL_ATTACHMENT_TOOL_NAME, skillAttachmentToolDefinition } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { skill_attachments, tool_sources, tools } from "@agent-base/db/schema";

/**
 * 为一次运行装配工具执行器：按版本快照的工具定义分发到 http / mcp / 内置实现。
 * 凭证（http headers、mcp 源 headers）按 id 引用在运行时解密（design D5「轮换凭证无需重新发布」）。
 */
export async function buildRunToolExecutor(db: Db, config: AgentVersionConfig, cipher: Cipher): Promise<ToolExecutor> {
  const httpTools = config.tools.filter((t) => t.kind === "http");
  const mcpTools = config.tools.filter((t) => t.kind === "mcp");
  const skillAttachments = config.skills.filter((s) => (s.attachments?.length ?? 0) > 0);

  // http：按 toolId 取现值凭证
  const httpConfigs: Record<string, { method: string; url: string; headers: Record<string, string>; paramLocation: "body" | "query" }> = {};
  if (httpTools.length > 0) {
    const rows = await db.select().from(tools).where(inArray(tools.id, httpTools.map((t) => t.toolId)));
    for (const t of httpTools) {
      const row = rows.find((r) => r.id === t.toolId);
      const headers = row?.http_headers_enc ? (JSON.parse(cipher.decrypt(row.http_headers_enc.enc)) as Record<string, string>) : {};
      httpConfigs[t.name] = {
        method: t.httpMethod ?? row?.http_method ?? "GET",
        url: t.httpUrl ?? row?.http_url ?? "",
        headers,
        paramLocation: (t.httpParamLocation ?? row?.http_param_location ?? "query") as "body" | "query",
      };
    }
  }
  const httpExecutor = new HttpToolExecutor(httpConfigs);

  // mcp：按 sourceId 取现值凭证与端点
  let mcpExecutor: ToolExecutor | null = null;
  if (mcpTools.length > 0) {
    const rows = await db.select().from(tool_sources).where(inArray(tool_sources.id, mcpTools.map((t) => t.sourceId ?? "")));
    const sources: Record<string, { transport: "http" | "sse"; url: string; headers?: Record<string, string> }> = {};
    const toolSource: Record<string, string> = {};
    for (const t of mcpTools) {
      const row = rows.find((r) => r.id === t.sourceId);
      if (!row) continue;
      sources[row.id] = {
        transport: row.kind === "mcp-sse" ? "sse" : "http",
        url: row.url,
        headers: row.headers_enc ? (JSON.parse(cipher.decrypt(row.headers_enc.enc)) as Record<string, string>) : undefined,
      };
      toolSource[t.name] = row.id;
    }
    mcpExecutor = new McpToolExecutor(sources, toolSource);
  }

  // skill 附件：仅当挂载的 Skill 含附件时才提供内置只读工具（按 skill_id + filename 现查，快照只存元数据）
  const readSkillAttachment: ToolExecutor | null =
    skillAttachments.length > 0
      ? {
          async execute(_tool: ToolDefinition, args: Record<string, unknown>) {
            const skillName = String(args.skillName ?? "");
            const filename = String(args.filename ?? "");
            const skill = skillAttachments.find((s) => s.name === skillName);
            const meta = skill?.attachments?.find((a) => a.filename === filename);
            if (!skill || !meta) {
              return { ok: false, error: `附件不存在或不属于已挂载的 Skill：${skillName}/${filename}。可用附件见系统提示中的清单。` };
            }
            const textual =
              meta.contentType.startsWith("text/") ||
              /^application\/(json|yaml|x-yaml|xml|javascript)$/.test(meta.contentType) ||
              /\.(md|txt|json|ya?ml|csv|xml|js|ts|py|html?)$/i.test(filename);
            if (!textual) {
              return { ok: false, error: `附件 ${filename} 是二进制文件（${meta.contentType}），无法作为文本读取。` };
            }
            const [row] = await db
              .select({ data: skill_attachments.data })
              .from(skill_attachments)
              .where(and(eq(skill_attachments.skill_id, skill.skillId), eq(skill_attachments.filename, filename)));
            if (!row) return { ok: false, error: `附件 ${filename} 已不存在（Skill 可能已更新）。` };
            const text = Buffer.from(row.data).toString("utf8");
            const limit = 32_000;
            return { ok: true, content: text.length > limit ? `${text.slice(0, limit)}\n\n…（内容过长，已截断）` : text };
          },
        }
      : null;

  const executorFor = (name: string): ToolExecutor | undefined => {
    if (name === SKILL_ATTACHMENT_TOOL_NAME) return readSkillAttachment ?? undefined;
    const snapshot = config.tools.find((t) => t.name === name);
    if (!snapshot) return undefined;
    return snapshot.kind === "http" ? httpExecutor : (mcpExecutor ?? undefined);
  };

  return {
    async execute(tool: ToolDefinition, args: Record<string, unknown>, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<ToolResult> {
      const executor = executorFor(tool.name);
      if (!executor) return { ok: false, error: `未知工具: ${tool.name}` };
      return executor.execute(tool, args, opts);
    },
  };
}
