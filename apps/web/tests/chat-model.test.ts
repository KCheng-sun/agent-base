import { describe, expect, it } from "vitest";
import {
  applyRunDetail,
  applyRunEvent,
  decideApproval,
  isTerminalStatus,
  newAssistant,
  processItems,
  processSummary,
  runningLabel,
  runsToMessages,
  triggersRefresh,
  type ChatRun,
  type AssistantState,
  type ChatStep,
} from "../src/lib/chat-model";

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

function run(id: string, status: string, extra: Partial<ChatRun> = {}): ChatRun {
  return { id, status, input: `问 ${id}`, finalOutput: null, failureReason: null, createdAt: new Date(), ...extra };
}

describe("runsToMessages：历史运行还原为消息", () => {
  it("按创建时间正序还原为「用户 / 助手」消息对，回答取最终输出", () => {
    const older = run("r1", "succeeded", { input: "你好", finalOutput: "你好！", createdAt: new Date("2026-12-09T01:00:00Z") });
    const newer = run("r2", "succeeded", { input: "现在几点？", finalOutput: "11 点。", createdAt: new Date("2026-12-09T01:05:00Z") });
    const msgs = runsToMessages([newer, older]); // 接口按时间倒序返回

    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs[0]).toEqual({ role: "user", text: "你好" });
    expect(msgs[1]).toMatchObject({ role: "assistant", runId: "r1", phase: "done", text: "你好！", steps: [], failureReason: null });
    expect(msgs[2]).toEqual({ role: "user", text: "现在几点？" });
    expect(msgs[3]).toMatchObject({ runId: "r2", text: "11 点。" });
  });

  it("失败带原因；非终态标为进行中，等待批准的标 waiting_approval", () => {
    const msgs = runsToMessages([
      run("r1", "failed", { failureReason: "model_error" }),
      run("r2", "running"),
      run("r3", "waiting_approval"),
    ]);
    expect(msgs[1]).toMatchObject({ phase: "failed", failureReason: "model_error", text: "" });
    expect(msgs[3]).toMatchObject({ phase: "running", text: "" });
    expect(msgs[5]).toMatchObject({ phase: "waiting_approval" });
  });

  it("没有运行 → 空列表", () => {
    expect(runsToMessages([])).toEqual([]);
  });
});

describe("applyRunEvent / applyRunDetail", () => {
  it("delta 累加文本且不触发刷新；step 只触发刷新；status 归约 phase 并触发刷新", () => {
    let cur = { state: newAssistant("r1"), refresh: false };

    cur = applyRunEvent(cur.state, { event: "step", data: { seq: 1, type: "model_call" } });
    expect(cur).toEqual({ state: newAssistant("r1"), refresh: true });

    cur = applyRunEvent(cur.state, { event: "delta", data: { text: "退款" } });
    expect(cur).toEqual({ state: { ...newAssistant("r1"), text: "退款" }, refresh: false });

    cur = applyRunEvent(cur.state, { event: "status", data: { status: "waiting_approval" } });
    expect(cur.state.phase).toBe("waiting_approval");
    expect(cur.refresh).toBe(true);

    cur = applyRunEvent(cur.state, { event: "status", data: { status: "succeeded" } });
    expect(cur.state.phase).toBe("done");
    cur = applyRunEvent(cur.state, { event: "status", data: { status: "failed" } });
    expect(cur.state.phase).toBe("failed");
  });

  it("未知事件忽略", () => {
    const state = newAssistant("r1");
    expect(applyRunEvent(state, { event: "ping", data: {} })).toEqual({ state, refresh: false });
  });

  it("详情合并步骤 / 待审批 / 失败原因；运行结束且没有 delta 时取最终输出（刷新后重连）", () => {
    const steps: ChatStep[] = [step(1, "model_call", { model: "chat", durationMs: 100, output: { content: "", toolCalls: [] } })];
    const detail = {
      run: { ...run("r1", "succeeded", { finalOutput: "答案" }), pendingApproval: null },
      steps,
    };
    const done = applyRunDetail(newAssistant("r1"), detail);
    expect(done).toMatchObject({ phase: "done", text: "答案", steps, pendingApproval: null, failureReason: null });

    // 详情先到、delta 后到：不重复追加
    expect(applyRunEvent(done, { event: "delta", data: { text: "答案" } }).state.text).toBe("答案");

    const waiting = applyRunDetail(newAssistant("r2"), {
      run: { ...run("r2", "waiting_approval"), pendingApproval: { stepSeq: 2, toolCalls: [] } },
      steps: [],
    });
    expect(waiting).toMatchObject({ phase: "waiting_approval", pendingApproval: { stepSeq: 2, toolCalls: [] } });
  });

  it("运行中已累加的 delta 不会被详情覆盖", () => {
    const state = { ...newAssistant("r1"), text: "部分文本" };
    const next = applyRunDetail(state, { run: { ...run("r1", "running"), pendingApproval: null }, steps: [] });
    expect(next.text).toBe("部分文本");
  });
});

describe("decideApproval：审批后的本地状态", () => {
  const pending = { stepSeq: 1, toolCalls: [{ call: { id: "c1", name: "notify", args: { message: "x" } }, sensitive: true }] };
  const waiting: AssistantState = { ...newAssistant("r1"), phase: "waiting_approval", pendingApproval: pending };

  it("批准：记下决定，待审批清空（卡片变成一行「已批准」）", () => {
    expect(decideApproval(waiting, "approved")).toMatchObject({ decision: "approved", pendingApproval: null });
  });

  it("拒绝：记下决定并保留工具名；之后的详情不再把它清掉", () => {
    const rejected = decideApproval(waiting, "rejected");
    expect(rejected).toMatchObject({ decision: "rejected", pendingApproval: pending });
    const after = applyRunDetail(rejected, {
      run: { ...run("r1", "failed", { failureReason: "approval_rejected" }), pendingApproval: null },
      steps: [],
    });
    expect(after).toMatchObject({ phase: "failed", decision: "rejected", pendingApproval: pending });
  });
});

describe("triggersRefresh / isTerminalStatus", () => {
  it("step 与 status 事件要重新拉详情；delta 与未知事件不用", () => {
    expect(triggersRefresh({ event: "step", data: {} })).toBe(true);
    expect(triggersRefresh({ event: "status", data: {} })).toBe(true);
    expect(triggersRefresh({ event: "delta", data: {} })).toBe(false);
    expect(triggersRefresh({ event: "ping", data: {} })).toBe(false);
  });

  it("终态只有 succeeded 与 failed", () => {
    expect(isTerminalStatus("succeeded")).toBe(true);
    expect(isTerminalStatus("failed")).toBe(true);
    expect(["queued", "running", "waiting_approval"].map(isTerminalStatus)).toEqual([false, false, false]);
  });
});
