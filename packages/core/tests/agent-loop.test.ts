import { describe, expect, it } from "vitest";
import type { ModelRef, ToolDefinition } from "../src/model-client.ts";
import type { RunPolicy } from "../src/agent-loop.ts";
import { runAgentLoop, type RunOutcome } from "../src/agent-loop.ts";
import { FakeModelClient, FakeToolExecutor, InMemoryRunStore, toolCall, turn } from "./fixtures.ts";

const model: ModelRef = {
  provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
  model: "m1",
};
const policy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };

const orderTool: ToolDefinition & { sensitive: boolean } = {
  name: "get_order",
  description: "查订单",
  inputSchema: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
  sensitive: false,
};

function loop(
  script: ConstructorParameters<typeof FakeModelClient>[0],
  tools: Array<ToolDefinition & { sensitive: boolean }> = [orderTool],
  executor: FakeToolExecutor = new FakeToolExecutor([]),
) {
  const modelClient = new FakeModelClient(script);
  const store = new InMemoryRunStore();
  return {
    store,
    executor,
    modelClient,
    run: () =>
      runAgentLoop({
        model,
        systemPrompt: "你是退款专员。",
        userMessage: "帮我查订单",
        tools,
        policy,
        modelClient,
        toolExecutor: executor,
        store,
      }),
  };
}

const stepTypes = (o: RunOutcome) => o.steps.map((s) => s.type);

describe("规划循环", () => {
  it("直接回答：步骤为 model_call + final，最终输出为该回答", async () => {
    const { run } = loop([turn({ content: "订单已退款。" })]);
    const outcome = await run();
    expect(outcome.status).toBe("succeeded");
    expect(outcome.finalOutput).toBe("订单已退款。");
    expect(stepTypes(outcome)).toEqual(["model_call", "final"]);
    expect(outcome.failureReason).toBeNull();
  });

  it("多轮工具调用：完整步骤序列", async () => {
    const executor = new FakeToolExecutor([
      { result: { ok: true, content: "订单状态：已发货" } },
      { result: { ok: true, content: "物流：顺丰" } },
    ]);
    const { run, store } = loop(
      [
        turn({ toolCalls: [toolCall("get_order", { order_id: "1" })], finishReason: "tool_calls" }),
        turn({ toolCalls: [toolCall("get_order", { order_id: "2" })], finishReason: "tool_calls" }),
        turn({ content: "订单已发货，顺丰配送。" }),
      ],
      [orderTool],
      executor,
    );
    const outcome = await run();
    expect(outcome.status).toBe("succeeded");
    expect(stepTypes(outcome)).toEqual([
      "model_call",
      "tool_call",
      "tool_result",
      "model_call",
      "tool_call",
      "tool_result",
      "model_call",
      "final",
    ]);
    expect(executor.calls).toEqual([
      { tool: "get_order", args: { order_id: "1" } },
      { tool: "get_order", args: { order_id: "2" } },
    ]);
    // 工具结果按顺序加入历史
    const toolMsgs = outcome.messages.filter((m) => m.role === "tool");
    expect(toolMsgs.map((m) => (m as { content: string }).content)).toEqual(["订单状态：已发货", "物流：顺丰"]);
    expect(store.status).toBe("succeeded");
    expect(store.finalOutput).toBe("订单已发货，顺丰配送。");
  });

  it("参数缺失：工具不被调用，校验错误作为工具结果回喂", async () => {
    const executor = new FakeToolExecutor([]);
    const { run } = loop(
      [
        turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }),
        turn({ content: "请提供订单号。" }),
      ],
      [orderTool],
      executor,
    );
    const outcome = await run();
    expect(outcome.status).toBe("succeeded");
    expect(executor.calls).toHaveLength(0); // 未执行
    const toolMsg = outcome.messages.find((m) => m.role === "tool") as { content: string; isError?: boolean };
    expect(toolMsg.content).toContain("缺少 order_id");
    expect(toolMsg.isError).toBe(true);
    // 错误信息进入历史，模型看到后给出最终回答
    expect(outcome.messages[outcome.messages.length - 1]!.role).toBe("assistant");
  });

  it("一步两个工具：都执行、结果都入历史", async () => {
    const executor = new FakeToolExecutor([
      { result: { ok: true, content: "A 结果" } },
      { result: { ok: true, content: "B 结果" } },
    ]);
    const tools = [
      { ...orderTool, name: "tool_a", inputSchema: { type: "object" } },
      { ...orderTool, name: "tool_b", inputSchema: { type: "object" } },
    ];
    const { run } = loop([turn({ toolCalls: [toolCall("tool_a", {}), toolCall("tool_b", {})], finishReason: "tool_calls" }), turn({ content: "两个工具都完成了。" })], tools, executor);
    const outcome = await run();
    expect(executor.calls.map((c) => c.tool)).toEqual(["tool_a", "tool_b"]);
    expect(stepTypes(outcome)).toEqual(["model_call", "tool_call", "tool_result", "tool_call", "tool_result", "model_call", "final"]);
    expect(outcome.messages.filter((m) => m.role === "tool").map((m) => (m as { content: string }).content)).toEqual(["A 结果", "B 结果"]);
  });

  it("系统提示注入与用户消息进入首次模型请求", async () => {
    const { run, modelClient } = loop([turn({ content: "ok" })]);
    await run();
    expect(modelClient.calls[0]!.messages).toEqual([
      { role: "system", content: "你是退款专员。" },
      { role: "user", content: "帮我查订单" },
    ]);
    // sensitive 是平台元数据，不下传模型
    expect(modelClient.calls[0]!.tools).toEqual([{ name: "get_order", description: "查订单", inputSchema: orderTool.inputSchema }]);
  });
});

describe("会话历史注入", () => {
  it("historyMessages 出现在新运行的模型请求里（系统提示在前、历史在中、新消息在后）", async () => {
    const client = new FakeModelClient([turn({ content: "你是小明。" })]);
    const outcome = await runAgentLoop({
      model,
      systemPrompt: "sys",
      userMessage: "我叫什么？",
      historyMessages: [
        { role: "user", content: "我叫小明" },
        { role: "assistant", content: "你好小明", toolCalls: [] },
      ],
      tools: [],
      policy,
      modelClient: client,
      toolExecutor: new FakeToolExecutor([]),
      store: new InMemoryRunStore(),
    });
    expect(outcome.status).toBe("succeeded");
    const msgs = client.calls[0]!.messages as Array<{ role: string; content?: string }>;
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(msgs[1]!.content).toBe("我叫小明");
    expect(msgs[3]!.content).toBe("我叫什么？");
  });
});

describe("流式回调与思考落库", () => {
  it("每次模型调用先回调 onModelTurnStart(轮次)，增量回调透传，model_call 步骤 output 含 reasoning", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "订单状态：已发货" } }]);
    const modelClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("get_order", { order_id: "1" })], finishReason: "tool_calls", reasoning: "先查订单" }),
      turn({ content: "订单已发货。", reasoning: "组织回答" }),
    ]);
    const store = new InMemoryRunStore();
    const events: string[] = [];
    const outcome = await runAgentLoop({
      model,
      systemPrompt: "你是退款专员。",
      userMessage: "帮我查订单",
      tools: [orderTool],
      policy,
      modelClient,
      toolExecutor: executor,
      store,
      onModelTurnStart: (turnNo) => events.push(`turn-start:${turnNo}`),
      onTextDelta: (chunk) => events.push(`text:${chunk}`),
      onReasoningDelta: (chunk) => events.push(`reasoning:${chunk}`),
    });
    expect(outcome.status).toBe("succeeded");
    expect(events.slice(0, 5)).toEqual(["turn-start:1", "text:a", "reasoning:先查订单", "turn-start:2", "text:a"]);
    const modelCalls = outcome.steps.filter((s) => s.type === "model_call");
    expect(modelCalls.map((s) => s.output)).toEqual([
      { content: "", toolCalls: [expect.objectContaining({ name: "get_order", args: { order_id: "1" } })], reasoning: "先查订单" },
      { content: "订单已发货。", toolCalls: [], reasoning: "组织回答" },
    ]);
  });

  it("模型没有返回 reasoning 时 output 不带 reasoning 键，也不触发思考回调", async () => {
    const reasoning: string[] = [];
    const outcome = await runAgentLoop({
      model,
      systemPrompt: "s",
      userMessage: "u",
      tools: [],
      policy,
      modelClient: new FakeModelClient([turn({ content: "直接回答" })]),
      toolExecutor: new FakeToolExecutor([]),
      store: new InMemoryRunStore(),
      onReasoningDelta: (chunk) => reasoning.push(chunk),
    });
    expect(outcome.steps[0]!.output).toEqual({ content: "直接回答", toolCalls: [] });
    expect(reasoning).toEqual([]);
  });

  it("tool_call 与 tool_result 写入 callId；ToolResult.ref 落入 tool_result.input（Task 5.1）", async () => {
    const call = { id: "call-42", name: "get_order", args: { order_id: "9" }, rawArgs: '{"order_id":"9"}' };
    const outcome = await runAgentLoop({
      model,
      systemPrompt: "s",
      userMessage: "u",
      tools: [orderTool],
      policy,
      modelClient: new FakeModelClient([
        turn({ toolCalls: [call], finishReason: "tool_calls" }),
        turn({ content: "ok" }),
      ]),
      toolExecutor: new FakeToolExecutor([{ result: { ok: true, content: "found", ref: { runId: "child-9" } } }]),
      store: new InMemoryRunStore(),
    });
    const tc = outcome.steps.find((s) => s.type === "tool_call")!;
    const tr = outcome.steps.find((s) => s.type === "tool_result")!;
    expect(tc.input).toEqual({ name: "get_order", args: { order_id: "9" }, callId: "call-42" });
    expect(tr.input).toEqual({ name: "get_order", args: { order_id: "9" }, callId: "call-42", ref: { runId: "child-9" } });
  });
});
