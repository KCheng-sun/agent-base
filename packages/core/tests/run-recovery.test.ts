import { describe, expect, it } from "vitest";
import type { ModelRef, ToolDefinition } from "../src/model-client.ts";
import type { RunPolicy, StepRecord } from "../src/agent-loop.ts";
import { runAgentLoop } from "../src/agent-loop.ts";
import { FakeModelClient, FakeToolExecutor, InMemoryRunStore, toolCall, turn } from "./fixtures.ts";

const model: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" };
const policy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };
const tools: Array<ToolDefinition & { sensitive: boolean }> = [
  { name: "tool_a", description: "A", inputSchema: { type: "object" }, sensitive: false },
  { name: "tool_b", description: "B", inputSchema: { type: "object" }, sensitive: false },
];

function input(store: InMemoryRunStore, modelClient: FakeModelClient, executor: FakeToolExecutor) {
  return {
    model,
    systemPrompt: "sys",
    userMessage: "hi",
    tools,
    policy,
    modelClient,
    toolExecutor: executor,
    store,
  };
}

describe("每步持久化与恢复", () => {
  it("每一步都写入 store：模型调用、工具调用、工具结果、最终输出后状态与历史同步", async () => {
    const store = new InMemoryRunStore();
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "A 结果" } }]);
    const modelClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("tool_a", {})], finishReason: "tool_calls" }),
      turn({ content: "完成。" }),
    ]);
    const outcome = await runAgentLoop(input(store, modelClient, executor));
    expect(outcome.status).toBe("succeeded");
    // store 的状态与内存结果一致（每步持久化的证据）
    expect(store.status).toBe("succeeded");
    expect(store.finalOutput).toBe("完成。");
    expect(store.messages).toEqual(outcome.messages);
    expect(store.steps.map((s) => s.type)).toEqual(["model_call", "tool_call", "tool_result", "model_call", "final"]);
  });

  it("崩溃恢复：已完成工具不重做、无结果的调用重做、步骤不丢", async () => {
    const store = new InMemoryRunStore();
    // 第一段：A 完成；B 执行返回前杀死 store（模拟 tool_call 已写、tool_result 未写时崩溃）
    const executor1 = new FakeToolExecutor((name) => {
      if (name === "tool_b") store.kill();
      return { result: { ok: true, content: `${name} 结果` } };
    });
    const modelClient1 = new FakeModelClient([
      turn({ toolCalls: [toolCall("tool_a", {})], finishReason: "tool_calls" }),
      turn({ toolCalls: [toolCall("tool_b", {})], finishReason: "tool_calls" }),
    ]);
    await expect(runAgentLoop(input(store, modelClient1, executor1))).rejects.toThrow(/杀死/);
    const stepsAtCrash = structuredClone(store.steps);
    expect(stepsAtCrash.map((s) => s.type)).toEqual(["model_call", "tool_call", "tool_result", "model_call", "tool_call"]);

    // 第二段：worker 重启，从持久化状态恢复
    store.revive();
    const executor2 = new FakeToolExecutor((name) => ({ result: { ok: true, content: `${name} 重做结果` } }));
    const modelClient2 = new FakeModelClient([turn({ content: "恢复完成。" })]);
    const outcome = await runAgentLoop(input(store, modelClient2, executor2));

    expect(outcome.status).toBe("succeeded");
    expect(outcome.finalOutput).toBe("恢复完成。");
    // A 不重做，只重做无结果的 B
    expect(executor2.calls.map((c) => c.tool)).toEqual(["tool_b"]);
    // 步骤不丢：崩溃前的步骤原样保留，之后续号
    const before: StepRecord[] = outcome.steps.slice(0, stepsAtCrash.length);
    expect(before).toEqual(stepsAtCrash);
    expect(outcome.steps.slice(stepsAtCrash.length).map((s) => s.type)).toEqual(["tool_call", "tool_result", "model_call", "final"]);
    expect(outcome.steps.map((s) => s.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // 恢复后消息完整：A 的旧结果与 B 的新结果都在
    const toolMsgs = outcome.messages.filter((m) => m.role === "tool") as Array<{ content: string }>;
    expect(toolMsgs.map((m) => m.content)).toEqual(["tool_a 结果", "tool_b 重做结果"]);
  });

  it("同一步两工具中途崩溃：只重做缺结果的那个", async () => {
    const store = new InMemoryRunStore();
    const executor1 = new FakeToolExecutor((name) => {
      if (name === "tool_b") store.kill();
      return { result: { ok: true, content: `${name} 结果` } };
    });
    const modelClient1 = new FakeModelClient([
      turn({ toolCalls: [toolCall("tool_a", {}), toolCall("tool_b", {})], finishReason: "tool_calls" }),
    ]);
    await expect(runAgentLoop(input(store, modelClient1, executor1))).rejects.toThrow(/杀死/);

    store.revive();
    const executor2 = new FakeToolExecutor((name) => ({ result: { ok: true, content: `${name} 恢复结果` } }));
    const modelClient2 = new FakeModelClient([turn({ content: "好。" })]);
    const outcome = await runAgentLoop(input(store, modelClient2, executor2));
    expect(outcome.status).toBe("succeeded");
    expect(executor2.calls.map((c) => c.tool)).toEqual(["tool_b"]);
    const toolMsgs = outcome.messages.filter((m) => m.role === "tool") as Array<{ content: string }>;
    expect(toolMsgs.map((m) => m.content)).toEqual(["tool_a 结果", "tool_b 恢复结果"]);
  });
});
