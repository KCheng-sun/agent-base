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

describe("按组截断（Task 7.1：不拆配对、不丢最后一条 user）", () => {
  const system: Message = { role: "system", content: "sys" };
  const user = (c: string): Message => ({ role: "user", content: c });
  const assistantWithTools = (id: string, c = ""): Message => ({
    role: "assistant",
    content: c,
    toolCalls: [{ id, name: "t", args: {}, rawArgs: "{}" }],
  });
  const tool = (id: string, c: string): Message => ({ role: "tool", toolCallId: id, name: "t", content: c });

  it("边界落在工具调用组中间：整组一起丢，不会只剩 tool 没有 assistant", () => {
    // 第 1 轮：user + assistant(c1) + tool(c1)[很长]；第 2 轮：user + assistant(c2) + tool(c2)
    const m1 = [user("第一轮问题"), assistantWithTools("c1", "查一下"), tool("c1", "很长的工具结果".repeat(200))];
    const m2 = [user("第二轮问题"), assistantWithTools("c2", "再查"), tool("c2", "短结果")];
    const messages = [system, ...m1, ...m2];
    // 窗口刚好容不下第 1 轮的 tool(c1)：旧实现会丢掉它而留下孤立的 assistant(c1)
    // 先找出能放下 system + 第 2 轮全部 + 第 1 轮 user + 第 1 轮 assistant(c1) 但放不下 tool(c1) 的窗口
    const costUpToAssistant1 = messageTokens(system) + messageTokens(m1[0]!) + messageTokens(m1[1]!) + m2.reduce((s, x) => s + messageTokens(x), 0);
    const tight = costUpToAssistant1 + 512 + 10;
    expect(tight).toBeLessThan(messageTokens(system) + [...m1, ...m2].reduce((s, x) => s + messageTokens(x), 0) + 512);
    const truncated = truncateMessages(messages, tight);
    // 要么第 1 轮的 assistant(c1) 与 tool(c1) 都在，要么都不在
    const hasA1 = truncated.some((m) => m.role === "assistant" && m.toolCalls.some((c) => c.id === "c1"));
    const hasT1 = truncated.some((m) => m.role === "tool" && m.toolCallId === "c1");
    expect(hasA1).toBe(hasT1);
    // 任何 tool 消息前必有一条带对应 toolCallId 的 assistant
    for (let i = 0; i < truncated.length; i++) {
      if (truncated[i]!.role !== "tool") continue;
      const id = (truncated[i] as { toolCallId: string }).toolCallId;
      const prevAssistant = truncated.slice(0, i).findLast((x) => x.role === "assistant");
      expect(prevAssistant?.toolCalls.some((c) => c.id === id)).toBe(true);
    }
    expect(truncated[0]).toEqual(system);
    expect(truncated[truncated.length - 1]).toEqual(m2[2]);
  });

  it("预算只够系统提示 + 最后一条 user 时：仍保留最后一条 user，之前的全丢", () => {
    const messages = [system, user("旧问题".repeat(50)), assistantWithTools("c0"), tool("c0", "r"), user("当前问题")];
    const tight = messageTokens(system) + messageTokens(user("当前问题")) + 512 + 5;
    const truncated = truncateMessages(messages, tight);
    expect(truncated).toEqual([system, user("当前问题")]);
  });

  it("最后一条是 tool 结果时（运行中恢复）：其配对的 assistant 与同组其它 tool 一并保留", () => {
    const a = { role: "assistant", content: "", toolCalls: [{ id: "x1", name: "t", args: {}, rawArgs: "{}" }, { id: "x2", name: "t", args: {}, rawArgs: "{}" }] } as Message;
    const messages = [system, user("q"), a, tool("x1", "r1"), tool("x2", "r2")];
    // 放不下 system + user + 整组 assistant+2 tool → 整组必须一起保留（至少保留最新一组）
    const truncated = truncateMessages(messages, 100);
    const idx = truncated.findIndex((m) => m.role === "assistant");
    expect(idx).toBeGreaterThan(0);
    expect(truncated.slice(idx).map((m) => m.role)).toEqual(["assistant", "tool", "tool"]);
  });

  it("不超窗原样返回", () => {
    const messages = [system, user("q"), assistantWithTools("c"), tool("c", "r")];
    expect(truncateMessages(messages, 1_000_000)).toEqual(messages);
  });
});

describe("循环中的截断", () => {
  const model: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" };
  const tool: ToolDefinition & { sensitive: boolean } = { name: "t", description: "d", inputSchema: { type: "object" }, sensitive: false };
  const policy: RunPolicy = { maxSteps: 20, timeoutMs: 300_000, perToolTimeoutMs: 60_000, maxRetries: 3, tokenBudget: null, approvalTimeoutMinutes: 60 };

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
