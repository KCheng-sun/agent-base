import { describe, expect, it } from "vitest";
import type { ModelRef, ToolDefinition } from "../src/model-client.ts";
import { ModelError } from "../src/model-client.ts";
import type { RunPolicy } from "../src/agent-loop.ts";
import { runAgentLoop, type LoopInput } from "../src/agent-loop.ts";
import { runPolicySchema } from "../src/schemas.ts";
import { FakeModelClient, FakeToolExecutor, InMemoryRunStore, toolCall, turn } from "./fixtures.ts";

const primary: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "primary" };
const fallback: ModelRef = { provider: primary.provider, model: "fallback" };
const basePolicy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };
const tool: ToolDefinition & { sensitive: boolean } = {
  name: "get_order",
  description: "查订单",
  inputSchema: { type: "object" },
  sensitive: false,
};

function run(
  script: ConstructorParameters<typeof FakeModelClient>[0],
  executor: FakeToolExecutor,
  overrides: { policy?: Partial<RunPolicy>; fallbackModel?: ModelRef | null } = {},
) {
  const modelClient = new FakeModelClient(script);
  const store = new InMemoryRunStore();
  return {
    modelClient,
    executor,
    outcome: runAgentLoop({
      model: primary,
      fallbackModel: overrides.fallbackModel ?? null,
      systemPrompt: "sys",
      userMessage: "hi",
      tools: [tool],
      policy: { ...basePolicy, ...overrides.policy },
      modelClient,
      toolExecutor: executor,
      store,
    }),
  };
}

const retryable = () => new ModelError("429 Too Many Requests", true, 429);

describe("runPolicySchema", () => {
  it("approvalTimeoutMinutes：缺省 60，null 原样保留，越界或非整数拒绝", () => {
    const parsed = runPolicySchema.parse({ maxSteps: 1, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 1, tokenBudget: null });
    expect(parsed.approvalTimeoutMinutes).toBe(60);
    expect(runPolicySchema.parse({ approvalTimeoutMinutes: null }).approvalTimeoutMinutes).toBeNull();
    for (const bad of [0, 10081, 1.5]) {
      expect(runPolicySchema.safeParse({ approvalTimeoutMinutes: bad }).success).toBe(false);
    }
  });
});

describe("运行策略", () => {
  it("步数上限：超限终止，超限请求的工具不被调用", async () => {
    const executor = new FakeToolExecutor([]);
    const { outcome } = run([turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }), turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" })], executor, {
      policy: { maxSteps: 1 },
    });
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("step_limit_exceeded");
    expect(executor.calls).toHaveLength(1); // 第二次请求的工具未执行
  });

  it("运行超时：实际执行时长超限即失败", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "慢" }, delayMs: 700 }]);
    const { outcome } = run([turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }), turn({ content: "done" })], executor, {
      policy: { timeoutMs: 300, perToolTimeoutMs: 60_000 },
    });
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("timeout");
  });

  it("工具超时：中止调用、超时错误回喂、运行继续", async () => {
    const executor = new FakeToolExecutor(["hang"]);
    const { outcome } = run([turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }), turn({ content: "工具太慢了。" })], executor, {
      policy: { perToolTimeoutMs: 100 },
    });
    const o = await outcome;
    expect(o.status).toBe("succeeded");
    expect(o.finalOutput).toBe("工具太慢了。");
    const toolMsg = o.messages.find((m) => m.role === "tool") as { content: string };
    expect(toolMsg.content).toContain("工具超时");
    const toolResultStep = o.steps.find((s) => s.type === "tool_result")!;
    expect(toolResultStep.error).toContain("工具超时");
  });

  it("模型可重试错误：退避重试成功，失败的那次在步骤里可见", async () => {
    const { outcome, modelClient } = run([retryable(), turn({ content: "重试成功。" })], new FakeToolExecutor([]));
    const o = await outcome;
    expect(o.status).toBe("succeeded");
    expect(o.finalOutput).toBe("重试成功。");
    expect(modelClient.calls).toHaveLength(2);
    expect(o.steps[0]!.type).toBe("model_call");
    expect(o.steps[0]!.error).toContain("429");
  });

  it("切换备选模型：该次及后续调用使用 fallbackModel", async () => {
    const { outcome, modelClient } = run([retryable(), retryable(), turn({ content: "备选成功。" })], new FakeToolExecutor([]), {
      policy: { maxRetries: 1 },
      fallbackModel: fallback,
    });
    const o = await outcome;
    expect(o.status).toBe("succeeded");
    expect(modelClient.calls.map((c) => c.model)).toEqual(["primary", "primary", "fallback"]);
    expect(o.finalOutput).toBe("备选成功。");
  });

  it("主备全失败：failed，原因 model_error", async () => {
    const { outcome, modelClient } = run([retryable(), retryable(), retryable(), retryable()], new FakeToolExecutor([]), {
      policy: { maxRetries: 1 },
      fallbackModel: fallback,
    });
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("model_error");
    expect(modelClient.calls.map((c) => c.model)).toEqual(["primary", "primary", "fallback", "fallback"]);
  });

  it("不可重试错误：立即失败不再重试", async () => {
    const { outcome, modelClient } = run([new ModelError("400 Bad Request", false, 400)], new FakeToolExecutor([]), { fallbackModel: fallback });
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("model_error");
    expect(modelClient.calls).toHaveLength(1);
  });

  it("单次工具错误：错误回喂模型，运行继续", async () => {
    const executor = new FakeToolExecutor([{ result: { ok: false, error: "服务不可用" } }]);
    const { outcome } = run([turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }), turn({ content: "稍后再试。" })], executor);
    const o = await outcome;
    expect(o.status).toBe("succeeded");
    expect((o.messages.find((m) => m.role === "tool") as { content: string }).content).toBe("服务不可用");
  });

  it("连续三次工具失败：终止，原因 repeated_tool_failures", async () => {
    const executor = new FakeToolExecutor(() => ({ result: { ok: false, error: "服务不可用" } }));
    const { outcome, modelClient } = run(
      [
        turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }),
        turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }),
        turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls" }),
      ],
      executor,
    );
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("repeated_tool_failures");
    expect(executor.calls).toHaveLength(3);
    expect(modelClient.calls).toHaveLength(3); // 失败后不再有第 4 次模型调用
  });

  it("token 预算：累计超限即失败", async () => {
    const { outcome } = run(
      [
        turn({ toolCalls: [toolCall("get_order", {})], finishReason: "tool_calls", usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 } }),
        turn({ content: "done", usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 } }),
      ],
      new FakeToolExecutor([{ result: { ok: true, content: "ok" } }]),
      { policy: { tokenBudget: 100 } },
    );
    const o = await outcome;
    expect(o.status).toBe("failed");
    expect(o.failureReason).toBe("budget_exceeded");
  });

  it("tokenBudget 不限时不检查", async () => {
    const { outcome } = run([turn({ content: "ok", usage: { promptTokens: 10_000, completionTokens: 10_000, totalTokens: 20_000 } })], new FakeToolExecutor([]), {
      policy: { tokenBudget: null },
    });
    const o = await outcome;
    expect(o.status).toBe("succeeded");
  });
});
