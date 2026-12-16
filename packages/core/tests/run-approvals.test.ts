import { describe, expect, it } from "vitest";
import type { ModelRef, ToolDefinition } from "../src/model-client.ts";
import type { RunPolicy } from "../src/agent-loop.ts";
import { runAgentLoop } from "../src/agent-loop.ts";
import { FakeModelClient, FakeToolExecutor, InMemoryRunStore, toolCall, turn } from "./fixtures.ts";

const model: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" };
const policy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };
const orderLookup: ToolDefinition & { sensitive: boolean } = {
  name: "order_lookup",
  description: "查订单",
  inputSchema: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
  sensitive: false,
};
const refundApi: ToolDefinition & { sensitive: boolean } = {
  name: "refund_api",
  description: "退款",
  inputSchema: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] },
  sensitive: true,
};

function run(
  script: ConstructorParameters<typeof FakeModelClient>[0],
  executor: FakeToolExecutor,
  opts: { tools?: Array<ToolDefinition & { sensitive: boolean }>; approvedToolCallIds?: string[] } = {},
) {
  const modelClient = new FakeModelClient(script);
  const store = new InMemoryRunStore();
  const outcome = runAgentLoop({
    model,
    systemPrompt: "sys",
    userMessage: "hi",
    tools: opts.tools ?? [orderLookup, refundApi],
    policy,
    modelClient,
    toolExecutor: executor,
    store,
    approvedToolCallIds: opts.approvedToolCallIds,
  });
  return { store, modelClient, outcome };
}

describe("敏感工具审批暂停", () => {
  it("触发暂停：sensitive 工具不执行，状态 waiting_approval，待批准项含名称与参数", async () => {
    const executor = new FakeToolExecutor([]);
    const { outcome, store } = run(
      [turn({ toolCalls: [toolCall("refund_api", { amount: 200 })], finishReason: "tool_calls" })],
      executor,
    );
    const o = await outcome;
    expect(o.status).toBe("waiting_approval");
    expect(executor.calls).toHaveLength(0); // 工具未被调用
    expect(store.status).toBe("waiting_approval");
    expect(store.pendingApproval).toEqual({
      stepSeq: 2,
      toolCalls: [{ call: { id: expect.any(String), name: "refund_api", args: { amount: 200 }, rawArgs: expect.any(String) }, sensitive: true }],
    });
    // 待批准的 tool_call 步骤已写，但没有 tool_result
    expect(o.steps.map((s) => s.type)).toEqual(["model_call", "tool_call"]);
  });

  it("非敏感工具不暂停：直接执行", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "订单 123" } }]);
    const { outcome, store } = run(
      [turn({ toolCalls: [toolCall("order_lookup", { order_id: "123" })], finishReason: "tool_calls" }), turn({ content: "已查到。" })],
      executor,
    );
    const o = await outcome;
    expect(o.status).toBe("succeeded");
    expect(executor.calls).toEqual([{ tool: "order_lookup", args: { order_id: "123" } }]);
    expect(store.status).toBe("succeeded");
    expect(store.pendingApproval).toBeNull();
  });

  it("同一步非敏感在前：先执行非敏感，暂停在 sensitive 前", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "订单 123" } }]);
    const { outcome } = run(
      [turn({ toolCalls: [toolCall("order_lookup", { order_id: "123" }), toolCall("refund_api", { amount: 200 })], finishReason: "tool_calls" })],
      executor,
    );
    const o = await outcome;
    expect(o.status).toBe("waiting_approval");
    expect(executor.calls).toEqual([{ tool: "order_lookup", args: { order_id: "123" } }]); // 非敏感已执行
    expect(o.steps.map((s) => s.type)).toEqual(["model_call", "tool_call", "tool_result", "tool_call"]);
  });

  it("批准后继续：原参数只调用一次，随后完成", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]);
    const call = toolCall("refund_api", { amount: 200 });
    const { outcome: paused, store } = run([turn({ toolCalls: [call], finishReason: "tool_calls" })], new FakeToolExecutor([]));
    expect((await paused).status).toBe("waiting_approval");

    // 批准：approvedToolCallIds 注入，同一个 store 恢复
    const modelClient2 = new FakeModelClient([turn({ content: "退款已完成。" })]);
    const o = await runAgentLoop({
      model,
      systemPrompt: "sys",
      userMessage: "hi",
      tools: [orderLookup, refundApi],
      policy,
      modelClient: modelClient2,
      toolExecutor: executor,
      store,
      approvedToolCallIds: [call.id],
    });
    expect(o.status).toBe("succeeded");
    expect(o.finalOutput).toBe("退款已完成。");
    expect(executor.calls).toEqual([{ tool: "refund_api", args: { amount: 200 } }]); // 原参数、只一次
    expect(store.status).toBe("succeeded");
    expect(store.pendingApproval).toBeNull();
  });
});
