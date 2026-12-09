import { describe, expect, it } from "vitest";
import type { Message, ModelRef, ToolDefinition } from "../src/model-client.ts";
import { estimateTokens, messageTokens, truncateMessages } from "../src/context-truncation.ts";
import type { RunPolicy } from "../src/agent-loop.ts";
import { runAgentLoop } from "../src/agent-loop.ts";
import { toolCall, turn, FakeModelClient, FakeToolExecutor, InMemoryRunStore } from "./fixtures.ts";

const msg = (content: string): Message => ({ role: "user", content });

describe("token 保守估算（D10）", () => {
  it("CJK 约每字符 1 token，拉丁约 4 字符 1 token", () => {
    expect(estimateTokens("退款")).toBe(2);
    expect(estimateTokens("abcdabcd")).toBe(2);
    expect(estimateTokens("你好abcd")).toBe(2 + 1);
  });
});

describe("上下文窗口截断", () => {
  const system: Message = { role: "system", content: "你是退款专员。" };

  it("超窗时最早消息被移除，系统提示与最近消息保留", () => {
    const rest = Array.from({ length: 8 }, (_, i) => msg(`消息${i} `.repeat(20)));
    const messages = [system, ...rest];
    // 窗口只够放系统提示 + 最后 3 条（含 512 安全余量）
    const cost = messageTokens(rest[0]!);
    const window = messageTokens(system) + 3 * cost + 512 + Math.floor(cost / 2);
    const truncated = truncateMessages(messages, window);
    expect(truncated[0]).toEqual(system);
    expect(truncated.length).toBe(4);
    expect(truncated[truncated.length - 1]).toEqual(rest[rest.length - 1]);
    expect(truncated).not.toContainEqual(rest[0]!);
  });

  it("不超窗时原样返回", () => {
    const messages = [system, msg("hi"), msg("there")];
    expect(truncateMessages(messages, 100_000)).toEqual(messages);
  });

  it("最新一条自身超窗也至少保留它（不能全删）", () => {
    const messages = [system, msg("旧消息"), msg("很长的最新消息".repeat(500))];
    const truncated = truncateMessages(messages, 50);
    expect(truncated[0]).toEqual(system);
    expect(truncated[truncated.length - 1]!.content).toContain("很长的最新消息");
    expect(truncated.length).toBe(2);
  });
});

describe("循环中的截断", () => {
  const model: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" };
  const tool: ToolDefinition & { sensitive: boolean } = { name: "t", description: "d", inputSchema: { type: "object" }, sensitive: false };
  const policy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null };

  it("请求模型前截断，完整历史仍在 store", async () => {
    const modelClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("t", {})], finishReason: "tool_calls" }),
      turn({ content: "done" }),
    ]);
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "很长的工具结果".repeat(100) } }]);
    const store = new InMemoryRunStore();
    const outcome = await runAgentLoop({
      model,
      systemPrompt: "你是退款专员。",
      userMessage: "帮我查订单",
      tools: [tool],
      policy,
      modelClient,
      toolExecutor: executor,
      store,
      contextWindow: 300,
    });
    expect(outcome.status).toBe("succeeded");
    const secondCall = modelClient.calls[1]!;
    expect(secondCall.messages[0]).toEqual({ role: "system", content: "你是退款专员。" });
    expect(secondCall.messages.length).toBeLessThan(outcome.messages.length);
    const lastMsg = secondCall.messages[secondCall.messages.length - 1] as Message;
    expect(lastMsg.role).toBe("tool");
    // 完整历史（含最终 assistant 回答）不受截断影响
    expect(outcome.messages.length).toBe(5);
    expect(store.messages.length).toBe(5);
  });
});
