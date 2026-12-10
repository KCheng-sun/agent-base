import { describe, expect, it } from "vitest";
import { processItems, processSummary, runningLabel, type ChatStep } from "../src/lib/chat-model";

function step(seq: number, type: string, extra: Partial<ChatStep> = {}): ChatStep {
  return { seq, type, durationMs: 0, tokens: null, model: null, input: null, output: null, error: null, ...extra };
}

const notifyArgs = { message: "退款已处理" };
const gate = (seq: number) => step(seq, "tool_call", { input: { name: "notify", args: notifyArgs }, output: null });
const exec = (seq: number) => step(seq, "tool_call", { input: { name: "notify", args: notifyArgs }, output: null, durationMs: 40 });
const result = (seq: number) =>
  step(seq, "tool_result", { input: { name: "notify", args: notifyArgs }, output: { ok: true }, durationMs: 300 });

describe("processItems：步骤归并为过程项", () => {
  const thinking = step(1, "model_call", { model: "chat", durationMs: 1200, tokens: { totalTokens: 50 }, output: { content: "", toolCalls: [{ id: "c1", name: "refund_api", args: { amount: 200 } }] } });

  it("普通工具：call + result 归一条，耗时与输出取 result；思考项带模型 / 耗时 / token；final 不单列", () => {
    const items = processItems(
      [
        thinking,
        step(2, "tool_call", { input: { name: "refund_api", args: { amount: 200 } }, output: null }),
        step(3, "tool_result", { input: { name: "refund_api", args: { amount: 200 } }, output: { ok: true }, durationMs: 250 }),
        step(4, "model_call", { model: "chat", durationMs: 800, tokens: { totalTokens: 20 }, output: { content: "退款已完成。", toolCalls: [] } }),
        step(5, "final", { output: "退款已完成。" }),
      ],
      { status: "succeeded", failureReason: null },
    );

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      kind: "model",
      title: "思考",
      model: "chat",
      durationMs: 1200,
      tokens: 50,
      content: "",
      toolCalls: [{ name: "refund_api", args: { amount: 200 } }],
      note: null,
    });
    expect(items[1]).toMatchObject({
      kind: "tool",
      title: "调用工具 refund_api",
      args: { amount: 200 },
      durationMs: 250,
      output: { ok: true },
      approval: "none",
      note: null,
    });
    expect(items[2]).toMatchObject({ kind: "model", content: "退款已完成。", toolCalls: [] });
  });

  it("敏感工具已批准：闸门 + 执行 + 返回合并为一条，标注「敏感 · 已批准」", () => {
    const items = processItems([thinking, gate(2), exec(3), result(4)], { status: "succeeded", failureReason: null });

    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      kind: "tool",
      title: "调用工具 notify",
      approval: "approved",
      note: "敏感 · 已批准",
      durationMs: 300,
      output: { ok: true },
    });
  });

  it("闸门之后没有同名调用：waiting_approval → 等待批准", () => {
    const items = processItems([thinking, gate(2)], { status: "waiting_approval", failureReason: null });
    expect(items[1]).toMatchObject({ approval: "waiting", note: "等待批准", durationMs: null, output: undefined });
  });

  it("闸门之后没有同名调用：failed 且原因为 approval_rejected → 已拒绝", () => {
    const items = processItems([thinking, gate(2)], { status: "failed", failureReason: "approval_rejected" });
    expect(items[1]).toMatchObject({ approval: "rejected", note: "已拒绝" });
  });

  it("已批准但结果还没到（执行中）仍是「已批准」，不误判成等待", () => {
    const items = processItems([thinking, gate(2), exec(3)], { status: "running", failureReason: null });
    expect(items[1]).toMatchObject({ approval: "approved", note: "敏感 · 已批准", durationMs: null });
  });

  it("运行中普通工具的调用尚未返回：不算等待批准", () => {
    const items = processItems(
      [thinking, step(2, "tool_call", { input: { name: "refund_api", args: { amount: 200 } }, output: null })],
      { status: "running", failureReason: null },
    );
    expect(items[1]).toMatchObject({ approval: "none", note: null, durationMs: null });
  });

  it("步骤带 error 时原样露出", () => {
    const items = processItems(
      [step(1, "model_call", { model: "chat", error: "model timeout", output: null })],
      { status: "failed", failureReason: "timeout" },
    );
    expect(items[0]).toMatchObject({ kind: "model", error: "model timeout", toolCalls: [] });
  });
});

describe("processSummary / runningLabel", () => {
  it("合计：归并后的项数与各项耗时之和", () => {
    const items = processItems(
      [
        step(1, "model_call", { durationMs: 1200, output: { content: "", toolCalls: [] } }),
        step(2, "tool_call", { input: { name: "refund_api", args: {} }, output: null }),
        step(3, "tool_result", { input: { name: "refund_api", args: {} }, output: "ok", durationMs: 250 }),
      ],
      { status: "succeeded", failureReason: null },
    );
    expect(processSummary(items)).toEqual({ count: 2, totalMs: 1450 });
  });

  it("运行中的状态行取最后一步的类型", () => {
    const modelOnly = processItems([step(1, "model_call", { output: { content: "", toolCalls: [] } })], { status: "running", failureReason: null });
    expect(runningLabel([])).toBe("思考中…");
    expect(runningLabel(modelOnly)).toBe("思考中…");
    const withTool = processItems(
      [
        step(1, "model_call", { output: { content: "", toolCalls: [] } }),
        step(2, "tool_call", { input: { name: "refund_api", args: {} }, output: null }),
      ],
      { status: "running", failureReason: null },
    );
    expect(runningLabel(withTool)).toBe("调用工具 refund_api…");
  });
});
