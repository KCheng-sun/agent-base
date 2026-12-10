import type { RunStatus } from "@agent-base/core";

/** Badge 变体；success / warning / info 为本变更新增 */
export type StatusVariant = "success" | "warning" | "info" | "destructive" | "secondary";

// 页面不要直接显示内部标识符；映射表没有的取值原样显示
const label = (map: Readonly<Record<string, string>>, value: string) => map[value] ?? value;

const PROVIDER_TYPE = { "openai-compatible": "OpenAI 兼容", anthropic: "Anthropic", openai: "OpenAI" };
const TRANSPORT = { http: "Streamable HTTP", sse: "HTTP + SSE" };
const SOURCE_KIND = { "mcp-http": "MCP · Streamable HTTP", "mcp-sse": "MCP · SSE" };
const TOOL_KIND = { http: "HTTP", mcp: "MCP" };
const PARAM_LOCATION = { query: "查询参数", body: "请求体" };
const RUN_MODE = { api: "API 调用", playground: "Playground", evaluation: "评测", chat: "聊天页" };
const STEP_TYPE = { model_call: "模型调用", tool_call: "工具调用", tool_result: "工具结果", final: "最终输出" };
const ROLE = { admin: "管理员", member: "成员" };

interface StatusView {
  label: string;
  variant: StatusVariant;
}

const RUN_STATUS: Readonly<Record<string, StatusView>> = {
  queued: { label: "排队中", variant: "secondary" },
  running: { label: "进行中", variant: "info" },
  succeeded: { label: "成功", variant: "success" },
  failed: { label: "失败", variant: "destructive" },
  waiting_approval: { label: "待审批", variant: "warning" },
} satisfies Record<RunStatus, StatusView>;

export const providerTypeLabel = (value: string) => label(PROVIDER_TYPE, value);
export const transportLabel = (value: string) => label(TRANSPORT, value);
export const sourceKindLabel = (value: string) => label(SOURCE_KIND, value);
export const toolKindLabel = (value: string) => label(TOOL_KIND, value);
export const paramLocationLabel = (value: string) => label(PARAM_LOCATION, value);
export const runModeLabel = (value: string) => label(RUN_MODE, value);
export const stepTypeLabel = (value: string) => label(STEP_TYPE, value);
export const userRoleLabel = (value: string) => label(ROLE, value);

export const runStatus = (status: string): StatusView => RUN_STATUS[status] ?? { label: status, variant: "secondary" };
