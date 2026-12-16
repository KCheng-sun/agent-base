import { describe, expect, it } from "vitest";
import type { StepRecord } from "../src";
import { buildProcessTree, MAX_TREE_DEPTH } from "../src/process-tree";

function step(seq: number, type: StepRecord["type"], extra: Partial<StepRecord> = {}): StepRecord {
  return {
    seq,
    type,
    startedAt: new Date(seq * 1000),
    durationMs: 0,
    tokens: null,
    model: type === "model_call" ? "primary" : null,
    input: null,
    output: null,
    error: null,
    ...extra,
  };
}

const calls = (id: string, name: string, args: Record<string, unknown> = {}) => ({
  content: "",
  toolCalls: [{ id, name, args, rawArgs: JSON.stringify(args) }],
});

describe("buildProcessTree（Task 6.1）", () => {
  it("普通流程：思考 → 工具 → 思考 → 最终回答；最后一轮思考不再带正文；工具节点带 seq/callId，无 ref 时 childRunId 为 null", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { output: calls("c1", "get_order", { id: "1" }), durationMs: 100, tokens: { promptTokens: 30, completionTokens: 20, totalTokens: 50 } }),
      step(2, "tool_call", { input: { name: "get_order", args: { id: "1" }, callId: "c1" } }),
      step(3, "tool_result", { input: { name: "get_order", args: { id: "1" }, callId: "c1" }, output: { ok: true }, durationMs: 300 }),
      step(4, "model_call", { output: { content: "订单已发货", toolCalls: [] }, durationMs: 200 }),
      step(5, "final", { output: { content: "订单已发货" } }),
    ]);
    expect(tree).toHaveLength(4);
    expect(tree[0]).toMatchObject({ kind: "model", seq: 1, attempts: 1, errors: [], switchedFallback: false, durationMs: 100, tokens: 50 });
    expect(tree[1]).toMatchObject({ kind: "tool", seq: 2, callId: "c1", name: "get_order", attempt: 1, childRunId: null, error: null, durationMs: 300, approval: "none" });
    expect(tree[2]).toMatchObject({ kind: "model", seq: 4, content: "", reasoning: "" });
    expect(tree[3]).toEqual({ kind: "final", seq: 5, content: "订单已发货", durationMs: 0, error: null });
  });

  it("final 的 output 是字符串时原样作为回答；失败运行没有 final 时保持原样（思考节点仍带正文）", () => {
    const text = buildProcessTree([step(1, "model_call", { output: { content: "退款已完成。", toolCalls: [] } }), step(2, "final", { output: "退款已完成。" })]);
    expect(text.map((n) => (n.kind === "final" ? n.content : n.kind))).toEqual(["model", "退款已完成。"]);
    const noFinal = buildProcessTree([step(1, "model_call", { output: { content: "草稿", toolCalls: [] }, error: "断流" })]);
    expect(noFinal[0]).toMatchObject({ kind: "model", content: "草稿", error: "断流" });
  });

  it("连续失败的 model_call 与紧随其后的 model_call 归并为一个思考节点（attempts / errors / switchedFallback / seq 取首步）", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { error: "502 bad gateway", durationMs: 10, model: "primary" }),
      step(2, "model_call", { error: "timeout", durationMs: 10, model: "primary" }),
      step(3, "model_call", { output: { content: "ok", toolCalls: [] }, durationMs: 300, model: "primary" }),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({
      kind: "model",
      seq: 1,
      attempts: 3,
      errors: ["502 bad gateway", "timeout"],
      switchedFallback: false,
      content: "ok",
      durationMs: 320,
    });
  });

  it("重试后切到备选模型：switchedFallback=true 并记录 fallbackModel", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { error: "rate_limited", model: "primary" }),
      step(2, "model_call", { output: { content: "ok", toolCalls: [] }, model: "backup" }),
    ]);
    expect(tree[0]).toMatchObject({ kind: "model", attempts: 2, switchedFallback: true, fallbackModel: "backup" });
  });

  it("同工具连续失败重试：第二次调用 attempt=2 并保留上一次 error", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { output: calls("c1", "fetch", { url: "a" }) }),
      step(2, "tool_call", { input: { name: "fetch", args: { url: "a" }, callId: "c1" } }),
      step(3, "tool_result", { input: { name: "fetch", args: { url: "a" }, callId: "c1" }, error: "ECONNRESET" }),
      step(4, "model_call", { output: calls("c2", "fetch", { url: "a" }) }),
      step(5, "tool_call", { input: { name: "fetch", args: { url: "a" }, callId: "c2" } }),
      step(6, "tool_result", { input: { name: "fetch", args: { url: "a" }, callId: "c2" }, output: "ok" }),
    ]);
    expect(tree.map((n) => n.kind)).toEqual(["model", "tool", "model", "tool"]);
    expect(tree[1]).toMatchObject({ kind: "tool", attempt: 1, error: "ECONNRESET" });
    expect(tree[3]).toMatchObject({ kind: "tool", attempt: 2, error: null, output: "ok" });
  });

  it("敏感工具：闸门 + 执行 + 返回合并为一条并标 approved；闸门后无同名调用按运行状态标 waiting / rejected", () => {
    const base = [
      step(1, "model_call", { output: calls("c1", "notify", { msg: "x" }) }),
      step(2, "tool_call", { input: { name: "notify", args: { msg: "x" }, callId: "c1" } }),
    ];
    const approved = buildProcessTree([
      ...base,
      step(3, "tool_call", { input: { name: "notify", args: { msg: "x" }, callId: "c1" } }),
      step(4, "tool_result", { input: { name: "notify", args: { msg: "x" }, callId: "c1" }, output: "sent", durationMs: 20 }),
    ]);
    expect(approved).toHaveLength(2);
    expect(approved[1]).toMatchObject({ kind: "tool", approval: "approved", durationMs: 20, output: "sent" });

    expect(buildProcessTree(base, { runStatus: "waiting_approval" })[1]).toMatchObject({ approval: "waiting" });
    expect(buildProcessTree(base, { runStatus: "failed", failureReason: "approval_rejected" })[1]).toMatchObject({ approval: "rejected" });
  });

  it("子智能体节点：tool_result.input.ref.runId 落到 childRunId", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { output: calls("c1", "run_subagent_research", { q: "x" }) }),
      step(2, "tool_call", { input: { name: "run_subagent_research", args: { q: "x" }, callId: "c1" } }),
      step(3, "tool_result", {
        input: { name: "run_subagent_research", args: { q: "x" }, callId: "c1", ref: { runId: "child-1" } },
        output: "子任务完成",
        durationMs: 5000,
      }),
    ]);
    expect(tree[1]).toMatchObject({ kind: "tool", name: "run_subagent_research", childRunId: "child-1", output: "子任务完成" });
  });

  it("旧步骤无 callId 时按顺序配对（不抛错）", () => {
    const tree = buildProcessTree([
      step(1, "model_call", { output: calls("leg-1", "t1") }),
      step(2, "tool_call", { input: { name: "t1", args: {} } }),
      step(3, "tool_result", { input: { name: "t1", args: {} }, output: "r" }),
    ]);
    expect(tree[1]).toMatchObject({ kind: "tool", name: "t1", output: "r", callId: "leg-1" });
  });

  it("MAX_TREE_DEPTH 为 5，超过深度的子树由 UI 显示跳转链接", () => {
    expect(MAX_TREE_DEPTH).toBe(5);
  });
});
