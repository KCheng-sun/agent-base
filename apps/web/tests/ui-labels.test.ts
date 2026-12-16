import { describe, expect, it } from "vitest";
import { alertMetricSchema, providerTypeSchema } from "@agent-base/core";
import {
  alertMetricLabel,
  evaluationKindLabel,
  evaluationStatus,
  failureReasonText,
  providerTypeLabel,
  paramLocationLabel,
  runModeLabel,
  runStatus,
  sourceKindLabel,
  stepTypeLabel,
  toolKindLabel,
  transportLabel,
  webhookKindLabel,
} from "@/lib/ui/labels";

// 含下划线 / 连字符的取值是内部标识符，界面上必须换成文案
const INTERNAL = /[_-]/;

describe("枚举文案（ui-design-system：枚举值的展示文案）", () => {
  it("供应商类型：schema 的每个取值都有文案，内部标识符不再原样出现", () => {
    for (const value of providerTypeSchema.options) {
      const text = providerTypeLabel(value);
      expect(text.trim()).not.toBe("");
      if (INTERNAL.test(value)) expect(text).not.toBe(value);
    }
    expect(providerTypeLabel("openai-compatible")).toBe("OpenAI 兼容");
    expect(providerTypeLabel("openai")).toBe("OpenAI");
  });

  it("运行状态：五个状态的文案与语义色变体各不相同", () => {
    expect(runStatus("queued")).toEqual({ label: "排队中", variant: "secondary" });
    expect(runStatus("running")).toEqual({ label: "进行中", variant: "info" });
    expect(runStatus("succeeded")).toEqual({ label: "成功", variant: "success" });
    expect(runStatus("failed")).toEqual({ label: "失败", variant: "destructive" });
    expect(runStatus("waiting_approval")).toEqual({ label: "待审批", variant: "warning" });
  });

  it("运行 mode、MCP 传输、来源与工具 kind、步骤类型、角色：已知取值全覆盖", () => {
    const table: Array<[(v: string) => string, Record<string, string>]> = [
      [runModeLabel, { api: "API 调用", playground: "调试", evaluation: "评测", chat: "对话" }],
      [transportLabel, { http: "Streamable HTTP", sse: "HTTP + SSE" }],
      [sourceKindLabel, { "mcp-http": "MCP · Streamable HTTP", "mcp-sse": "MCP · SSE" }],
      [toolKindLabel, { http: "HTTP", mcp: "MCP" }],
      [paramLocationLabel, { query: "查询参数", body: "请求体" }],
      [stepTypeLabel, { model_call: "模型调用", tool_call: "工具调用", tool_result: "工具结果", final: "最终输出" }],
      [evaluationKindLabel, { offline: "离线评测", online: "在线抽样" }],
      [alertMetricLabel, { error_rate: "错误率", p95_latency: "p95 延迟", judge_score_drop: "评审均分下降" }],
      [webhookKindLabel, { slack: "Slack", wecom: "企业微信", dingtalk: "钉钉" }],
    ];
    expect(evaluationStatus("running")).toEqual({ label: "评测中", variant: "info" });
    expect(evaluationStatus("completed")).toEqual({ label: "已完成", variant: "success" });
    expect(evaluationStatus("active")).toEqual({ label: "已启用", variant: "success" });
    expect(evaluationStatus("paused")).toEqual({ label: "已暂停", variant: "secondary" });
    for (const [fn, known] of table) {
      for (const [value, text] of Object.entries(known)) {
        expect(fn(value), `${fn.name}(${value})`).toBe(text);
        if (INTERNAL.test(value)) expect(text).not.toBe(value);
      }
    }
  });

  it("映射表没有的取值原样返回，不报错", () => {
    expect(providerTypeLabel("gemini")).toBe("gemini");
    expect(runModeLabel("")).toBe("");
    expect(runStatus("paused")).toEqual({ label: "paused", variant: "secondary" });
  });

  it("告警指标：待审批运行数有文案", () => {
    expect(alertMetricLabel("approval_waiting")).toBe("待审批运行数");
  });

  it("失败原因：审批相关原因显示用户可读文案，其它原样", () => {
    expect(failureReasonText("approval_rejected")).toBe("审批被拒绝");
    expect(failureReasonText("approval_timeout")).toBe("审批超时，已自动拒绝");
    expect(failureReasonText("model_error")).toBe("model_error");
    expect(failureReasonText(null)).toBe("—");
  });
});
