import { describe, expect, it } from "vitest";
import type { Message, ModelRef } from "../src/model-client";
import { estimateTokens, messageTokens } from "../src/context-truncation";
import { SUMMARY_PROMPT_MARKER, applySummaryToSystemPrompt, planSummaryFold, summarizeHistory } from "../src/summary";
import { FakeModelClient, turn } from "./fixtures";

const model: ModelRef = { provider: { name: "p", type: "openai-compatible", baseUrl: "http://x", apiKey: "k" }, model: "m1" };

const rounds = [
  { input: "我叫小明", output: "你好小明！" },
  { input: "我喜欢蓝色", output: "记住了，蓝色。" },
  { input: "我在做退款功能", output: "退款功能，了解。" },
];

describe("summarizeHistory（Task 7.2）", () => {
  it("把已有摘要与新折叠轮次交给运行模型，返回新摘要文本；提示词带标记且不含工具", async () => {
    const client = new FakeModelClient([turn({ content: "用户叫小明，喜欢蓝色。" })]);
    const out = await summarizeHistory({
      modelClient: client,
      model,
      existingSummary: "用户叫小明。",
      rounds: rounds.slice(1),
    });
    expect(out).toBe("用户叫小明，喜欢蓝色。");
    const call = client.calls[0]!;
    expect(call.tools).toEqual([]);
    const msgs = call.messages as Array<{ role: string; content: string }>;
    expect(msgs[0]!.content.startsWith(SUMMARY_PROMPT_MARKER)).toBe(true);
    expect(msgs[0]!.content).toContain("合并");
    expect(msgs[1]!.content).toContain("## 现有摘要\n用户叫小明。");
    expect(msgs[1]!.content).toContain("第 1–2 轮");
    expect(msgs[1]!.content).not.toContain("我叫小明");
  });

  it("模型失败或空输出时返回 null（调用方保留旧摘要，不中断运行）", async () => {
    const failing = new FakeModelClient([new Error("boom")]);
    expect(await summarizeHistory({ modelClient: failing, model, existingSummary: null, rounds })).toBeNull();
    const empty = new FakeModelClient([turn({ content: "   " })]);
    expect(await summarizeHistory({ modelClient: empty, model, existingSummary: null, rounds })).toBeNull();
  });
});

describe("planSummaryFold（Task 7.2：阈值 0.7、只折叠整轮、至少 1 轮、最多到阈值）", () => {
  const history: Message[] = rounds.flatMap((r): Message[] => [
    { role: "user", content: r.input },
    { role: "assistant", content: r.output, toolCalls: [] },
  ]);
  const system = "sys";
  const current = "当前问题";
  const total = () => estimateTokens(system) + history.reduce((s, m) => s + messageTokens(m), 0) + estimateTokens(current);

  it("未超 70%：不折叠", () => {
    const window = Math.ceil(total() / 0.5); // 占比 50%
    expect(planSummaryFold({ systemPrompt: system, existingSummary: null, historyMessages: history, currentUserMessage: current, contextWindow: window })).toBeNull();
  });

  it("超 70%：从最早整轮开始折叠，直到低于阈值；返回折叠轮数与剩余历史", () => {
    const window = Math.ceil(total() / 0.9); // 占比 90%
    const plan = planSummaryFold({ systemPrompt: system, existingSummary: null, historyMessages: history, currentUserMessage: current, contextWindow: window });
    expect(plan).not.toBeNull();
    expect(plan!.foldRounds).toBeGreaterThan(0);
    expect(plan!.foldRounds).toBeLessThanOrEqual(rounds.length);
    expect(plan!.remainingHistory.length).toBe(history.length - plan!.foldRounds * 2);
    // 剩余 + 当前低于阈值（单轮就超时也至少折叠 1 轮）
    const after = estimateTokens(system) + plan!.remainingHistory.reduce((s, m) => s + messageTokens(m), 0) + estimateTokens(current);
    if (plan!.foldRounds < rounds.length) expect(after).toBeLessThanOrEqual(window * 0.7);
  });

  it("已有摘要计入估算：摘要本身很长时也触发折叠", () => {
    const longSummary = "很长的摘要".repeat(200);
    const window = Math.ceil((total() + estimateTokens(longSummary)) / 0.5);
    const plan = planSummaryFold({ systemPrompt: system, existingSummary: longSummary, historyMessages: history, currentUserMessage: current, contextWindow: window });
    // 以 50% 构造，加上 30% 余量仍不够 -> 不触发；再缩窗口验证摘要被计入
    expect(plan).toBeNull();
    const tight = Math.ceil((total() + estimateTokens(longSummary)) / 0.95);
    expect(planSummaryFold({ systemPrompt: system, existingSummary: longSummary, historyMessages: history, currentUserMessage: current, contextWindow: tight })).not.toBeNull();
  });

  it("历史为空（首轮）永不折叠", () => {
    expect(planSummaryFold({ systemPrompt: system, existingSummary: null, historyMessages: [], currentUserMessage: current, contextWindow: 10 })).toBeNull();
  });
});

describe("applySummaryToSystemPrompt", () => {
  it("有摘要时在系统提示末尾追加「# 此前对话摘要（第 1–N 轮）」；无摘要原样返回", () => {
    expect(applySummaryToSystemPrompt("你是助手。", null, 0)).toBe("你是助手。");
    const out = applySummaryToSystemPrompt("你是助手。", "用户叫小明。", 3);
    expect(out).toBe("你是助手。\n\n# 此前对话摘要（第 1–3 轮）\n用户叫小明。");
  });
});
