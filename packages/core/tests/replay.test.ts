import { describe, expect, it } from "vitest";
import type { Message, StepRecord } from "../src";
import { replayMessagesBeforeStep } from "../src/replay";

const base: Message[] = [
  { role: "system", content: "你是助手" },
  { role: "user", content: "帮我查单并退款" },
];

const step = (seq: number, type: StepRecord["type"], input: unknown, output: unknown, error: string | null = null): StepRecord => ({
  seq,
  type,
  startedAt: new Date(seq * 1000),
  durationMs: 10,
  input,
  output,
  error,
  tokens: null,
  model: type === "model_call" ? "m" : null,
});

const stepsWithCallId: StepRecord[] = [
  // seq 1: 失败的模型重试（应被忽略，不污染 messages）
  step(1, "model_call", null, null, "502"),
  // seq 2: 成功的模型调用，发起两个并行工具调用 c1、c2
  step(2, "model_call", null, {
    content: "先查订单再查余额",
    toolCalls: [
      { id: "c1", name: "get_order", args: { id: "1" } },
      { id: "c2", name: "get_balance", args: { uid: "u1" } },
    ],
  }),
  step(3, "tool_call", { name: "get_order", args: { id: "1" }, callId: "c1" }, null),
  step(4, "tool_result", { name: "get_order", args: { id: "1" }, callId: "c1" }, "订单=已支付"),
  step(5, "tool_call", { name: "get_balance", args: { uid: "u1" }, callId: "c2" }, null),
  step(6, "tool_result", { name: "get_balance", args: { uid: "u1" }, callId: "c2" }, null, "余额服务超时"),
  step(7, "model_call", null, { content: "余额查不到，请重试", toolCalls: [] }),
  step(8, "final", null, { content: "余额查不到，请重试" }),
];

describe("replayMessagesBeforeStep（Task 5.2）", () => {
  it("从模型节点重跑：不包含该 model_call 的输出", () => {
    // 重跑 seq 2 → 回到 base（忽略 seq 1 失败尝试）
    expect(replayMessagesBeforeStep(base, stepsWithCallId, 2)).toEqual(base);

    // 重跑 seq 7 → 保留首轮 assistant(c1,c2) + c1 结果 + c2 错误结果，不含 seq 7 的回答
    const before7 = replayMessagesBeforeStep(base, stepsWithCallId, 7);
    expect(before7).toHaveLength(5);
    expect(before7[2]).toMatchObject({ role: "assistant", content: "先查订单再查余额" });
    expect(before7[3]).toEqual({ role: "tool", toolCallId: "c1", name: "get_order", content: "订单=已支付", isError: false });
    expect(before7[4]).toEqual({ role: "tool", toolCallId: "c2", name: "get_balance", content: "余额服务超时", isError: true });
  });

  it("从多工具并行中途的 tool_call 节点重跑：保留之前的 tool_result，目标工具及后续尚无结果", () => {
    // 重跑 seq 5（第二个工具 get_balance）→ 有 assistant(c1,c2) + c1 的 tool_result，缺 c2（unresolvedToolCalls 会续跑 c2）
    const before5 = replayMessagesBeforeStep(base, stepsWithCallId, 5);
    expect(before5).toHaveLength(4);
    expect(before5[2]).toMatchObject({ role: "assistant" });
    expect(before5[3]).toEqual({ role: "tool", toolCallId: "c1", name: "get_order", content: "订单=已支付", isError: false });
  });

  it("旧步骤无 callId 时按顺序回退配对上一条 assistant 的 toolCalls", () => {
    const legacy: StepRecord[] = [
      step(1, "model_call", null, {
        content: "",
        toolCalls: [
          { id: "leg-1", name: "t1", args: {} },
          { id: "leg-2", name: "t2", args: {} },
        ],
      }),
      step(2, "tool_call", { name: "t1", args: {} }, null),
      step(3, "tool_result", { name: "t1", args: {} }, "r1"),
      step(4, "tool_call", { name: "t2", args: {} }, null),
      step(5, "tool_result", { name: "t2", args: {} }, "r2"),
      step(6, "model_call", null, { content: "done", toolCalls: [] }),
    ];
    const before4 = replayMessagesBeforeStep(base, legacy, 4);
    expect(before4).toHaveLength(4);
    expect(before4[3]).toEqual({ role: "tool", toolCallId: "leg-1", name: "t1", content: "r1", isError: false });
  });

  it("非法步骤类型（tool_result / final）或不存在的 seq 抛错", () => {
    expect(() => replayMessagesBeforeStep(base, stepsWithCallId, 4)).toThrow(/只能从/);
    expect(() => replayMessagesBeforeStep(base, stepsWithCallId, 8)).toThrow(/只能从/);
    expect(() => replayMessagesBeforeStep(base, stepsWithCallId, 99)).toThrow(/不存在/);
  });
});
