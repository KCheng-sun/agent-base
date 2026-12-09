import type { z } from "zod";
import type { runPolicySchema } from "./schemas";

/** agent_versions.config 的形状：发布时解析引用得到，运行时只读它。 */
export type AgentVersionConfig = {
  systemPrompt: string;
  model: { providerId: string; model: string };
  fallbackModel: { providerId: string; model: string } | null;
  policy: z.infer<typeof runPolicySchema>;
  tools: AgentToolSnapshot[];
  skills: Array<{ skillId: string; name: string; body: string }>;
}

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
