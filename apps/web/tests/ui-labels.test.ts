import { describe, expect, it } from "vitest";
import { providerTypeSchema } from "@agent-base/core";
import {
  providerTypeLabel,
  paramLocationLabel,
  runModeLabel,
  runStatus,
  sourceKindLabel,
  stepTypeLabel,
  toolKindLabel,
  transportLabel,
  userRoleLabel,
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
      [runModeLabel, { api: "API 调用", playground: "Playground", evaluation: "评测", chat: "聊天页" }],
      [transportLabel, { http: "Streamable HTTP", sse: "HTTP + SSE" }],
      [sourceKindLabel, { "mcp-http": "MCP · Streamable HTTP", "mcp-sse": "MCP · SSE" }],
      [toolKindLabel, { http: "HTTP", mcp: "MCP" }],
      [paramLocationLabel, { query: "查询参数", body: "请求体" }],
      [stepTypeLabel, { model_call: "模型调用", tool_call: "工具调用", tool_result: "工具结果", final: "最终输出" }],
      [userRoleLabel, { admin: "管理员", member: "成员" }],
    ];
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
});
