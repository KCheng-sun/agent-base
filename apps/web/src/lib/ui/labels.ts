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
// playground 即对话弹窗里对草稿 / 历史版本的调试（原独立 Playground 页已移除）
const RUN_MODE = { api: "API 调用", playground: "调试", evaluation: "评测", chat: "对话" };
const STEP_TYPE = { model_call: "模型调用", tool_call: "工具调用", tool_result: "工具结果", final: "最终输出" };
const EVALUATION_KIND = { offline: "离线评测", online: "在线抽样" };
const ALERT_METRIC = { error_rate: "错误率", p95_latency: "p95 延迟", judge_score_drop: "评审均分下降", approval_waiting: "待审批运行数" };
const WEBHOOK_KIND = { slack: "Slack", wecom: "企业微信", dingtalk: "钉钉" };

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
const EVALUATION_STATUS: Readonly<Record<string, StatusView>> = {
  running: { label: "评测中", variant: "info" },
  completed: { label: "已完成", variant: "success" },
  active: { label: "已启用", variant: "success" },
  paused: { label: "已暂停", variant: "secondary" },
};

export const stepTypeLabel = (value: string) => label(STEP_TYPE, value);
export const evaluationKindLabel = (value: string) => label(EVALUATION_KIND, value);
export const alertMetricLabel = (value: string) => label(ALERT_METRIC, value);
export const webhookKindLabel = (value: string) => label(WEBHOOK_KIND, value);

export const runStatus = (status: string): StatusView => RUN_STATUS[status] ?? { label: status, variant: "secondary" };
const FAILURE_REASON: Record<string, string> = { approval_rejected: "审批被拒绝", approval_timeout: "审批超时，已自动拒绝" };
/** 审批相关的失败原因给用户可读文案；其它原因（如 model_error）是诊断标识，原样展示 */
export const failureReasonText = (reason: string | null | undefined) => (reason ? (FAILURE_REASON[reason] ?? reason) : "—");
export const evaluationStatus = (status: string): StatusView => EVALUATION_STATUS[status] ?? { label: status, variant: "secondary" };
