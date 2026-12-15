import type { z } from "zod";
import type { ToolDefinition } from "./model-client";
import type { runPolicySchema } from "./schemas";

/** Skill 附件元数据快照（不含二进制本体，运行时按引用读库）。 */
export type AgentSkillAttachmentMeta = {
  filename: string;
  contentType: string;
  size: number;
};

/** agent_versions.config 的形状：发布时解析引用得到，运行时只读它。 */
export type AgentVersionConfig = {
  systemPrompt: string;
  model: { providerId: string; model: string };
  fallbackModel: { providerId: string; model: string } | null;
  policy: z.infer<typeof runPolicySchema>;
  tools: AgentToolSnapshot[];
  skills: Array<{
    skillId: string;
    name: string;
    body: string;
    /** 兼容历史快照：旧版本可能不含此字段。 */
    attachments?: AgentSkillAttachmentMeta[];
  }>;
  /** 发布时钉住的子智能体版本；旧版本缺省视为空。 */
  subagents?: SubagentSnapshot[];
};

/** 子智能体快照：发布时解析，运行时按 versionId 取子智能体的版本配置。 */
export type SubagentSnapshot = {
  agentId: string;
  name: string;
  description: string | null;
  versionId: string;
  version: number;
};

/** 运行时内置只读工具名：当挂载的 Skill 含附件时自动提供给模型按需读取。 */
export const SKILL_ATTACHMENT_TOOL_NAME = "read_skill_attachment";

export const skillAttachmentToolDefinition: ToolDefinition = {
  name: SKILL_ATTACHMENT_TOOL_NAME,
  description: "按需读取当前智能体已挂载 Skill 的文本附件内容（如 references/*.md 参考手册）",
  inputSchema: {
    type: "object",
    properties: {
      skillName: { type: "string", description: "已挂载的 Skill 名称" },
      filename: { type: "string", description: "附件相对路径，须与系统提示词中列出的文件名一致" },
    },
    required: ["skillName", "filename"],
  },
};

/**
 * 工具定义快照：http 工具含端点定义；mcp 工具含源引用。
 * 凭证（http_headers_enc、源 headers_enc）与供应商配置一律按 id 引用、不快照。
 */
export type AgentToolSnapshot = {
  toolId: string;
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
  kind: "mcp" | "http";
  sensitive: boolean;
  httpMethod?: string;
  httpUrl?: string;
  httpParamLocation?: string;
  sourceId?: string;
  sourceToolName?: string;
}
