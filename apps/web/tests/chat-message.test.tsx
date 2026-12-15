import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChatMessageView } from "@/components/chat/chat-message";
import { newAssistant, type AssistantState } from "@/lib/chat-model";

// 过程面板的「从此处重跑」用 useRouter 跳转；静态渲染没有应用路由上下文
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const render = (state: AssistantState) => renderToStaticMarkup(createElement(ChatMessageView, { message: { role: "assistant", ...state }, onDecide: () => undefined }));

describe("失败原因的呈现（ui-patterns §3：Alert，不用红字）", () => {
  it("运行失败：destructive Alert，标题「运行失败」，描述为原因", () => {
    const html = render({ ...newAssistant("r1"), phase: "failed", failureReason: "model_error" });
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/运行失败/);
    expect(html).toContain("model_error");
    expect(html).not.toContain("运行失败：");
  });
});

describe("思考过程区块的显示条件", () => {
  it("模型不返回思考内容：不渲染思考区块，正文照常显示", () => {
    const html = render({ ...newAssistant("r1"), phase: "done", text: "直接回答" });
    expect(html).not.toContain("data-reasoning");
    expect(html).toContain("直接回答");
  });

  it("历史步骤里有 reasoning：渲染可展开的思考区块，已结束的运行标记为 done", () => {
    const html = render({
      ...newAssistant("r1"),
      phase: "done",
      text: "回答",
      steps: [{ seq: 1, type: "model_call", durationMs: 10, tokens: null, model: "m", input: null, output: { reasoning: "先想一想" }, error: null }],
    });
    expect(html).toMatch(/<details[^>]*data-reasoning="done"/);
    expect(html).toContain("先想一想");
  });
});

describe("运行中的状态行跟得上当前活动", () => {
  const modelCall = { seq: 1, type: "model_call", durationMs: 10, tokens: null, model: "m", input: null, output: { content: "", reasoning: "想一想" }, error: null };
  const toolCall = { seq: 2, type: "tool_call", durationMs: 0, tokens: null, model: null, input: { name: "get_time", args: {} }, output: null, error: null };
  const toolResult = { seq: 3, type: "tool_result", durationMs: 5, tokens: null, model: null, input: { name: "get_time", args: {} }, output: "12:00", error: null };

  it("工具已返回、正文在输出：显示「正在回答…」，不再挂着「调用工具」", () => {
    const html = render({ ...newAssistant("r1"), liveReasoning: "想一想", liveText: "现在是", steps: [modelCall, toolCall, toolResult] });
    expect(html).toContain("正在回答…");
    expect(html).not.toContain("调用工具 get_time…");
  });

  it("工具还在执行：即使之前有旁白，仍显示「调用工具」", () => {
    const html = render({ ...newAssistant("r1"), liveReasoning: "想一想", liveText: "我先查一下。", toolStarted: true, steps: [modelCall, toolCall] });
    expect(html).toContain("调用工具 get_time…");
    expect(html).not.toContain("正在回答…");
  });
});
