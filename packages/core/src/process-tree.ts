import type { StepRecord } from "./agent-loop";

/** 子智能体嵌套树的最大展示深度；超过后 UI 只给跳转链接。 */
export const MAX_TREE_DEPTH = 5;

export interface ModelNode {
  kind: "model";
  /** 该组首个 model_call 的 seq，用于「从此处重跑」。 */
  seq: number;
  model: string | null;
  /** 归并后切到备选模型时的模型名 */
  fallbackModel: string | null;
  /** 该组 model_call 次数（含失败重试） */
  attempts: number;
  errors: string[];
  switchedFallback: boolean;
  durationMs: number;
  tokens: number | null;
  content: string;
  reasoning: string;
  toolCalls: Array<{ name: string; args: unknown }>;
  error: string | null;
}

export interface ToolNode {
  kind: "tool";
  /** 最早一条 tool_call 的 seq，用于「从此处重跑」。 */
  seq: number;
  callId: string | null;
  name: string;
  args: unknown;
  /** undefined 表示尚无 tool_result（进行中 / 停在审批闸门）。 */
  output: unknown;
  durationMs: number | null;
  approval: "none" | "approved" | "waiting" | "rejected";
  error: string | null;
  /** 子智能体运行 id（来自 tool_result.input.ref.runId），非子智能体为 null。 */
  childRunId: string | null;
  /** 同名同参工具连续失败后的第几次尝试（从 1 起）。 */
  attempt: number;
}

/** 回答本身（final 步骤）：与最后一轮思考分开成节点。 */
export interface FinalNode {
  kind: "final";
  seq: number;
  content: string;
  durationMs: number;
  error: string | null;
}

export type ProcessNode = ModelNode | ToolNode | FinalNode;

export interface ProcessTreeOptions {
  runStatus?: string;
  failureReason?: string | null;
}

type TreeStep = Pick<StepRecord, "seq" | "type" | "input" | "output" | "error" | "durationMs" | "model"> & {
  tokens: { totalTokens?: number } | null;
};

const toolInput = (s: TreeStep) => (s.input ?? {}) as { name?: string; args?: unknown; callId?: string; ref?: { runId?: string } };
// 两次步骤的入参来自同一份运行快照，序列化后键序一致，直接比较字符串即可
const sameArgs = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 把一次运行的步骤归并为过程树节点（design D5）：
 * - 敏感工具：审批闸门之后紧跟一条同名同参的调用 = 批准后的实际执行 → 合并并标 approved
 * - 模型：连续带 error 的 model_call 与紧随其后的 model_call 归并为一个节点（attempts / errors / switchedFallback）
 * - 工具：带 seq / callId / error / childRunId / attempt；缺 callId 的旧步骤按顺序回退配对
 * - final 是回答本身：单列为「最终回答」节点，并把紧随其前那轮思考的正文清空（思考与回答分开）
 */

const finalText = (output: unknown): string => {
  if (typeof output === "string") return output;
  const content = (output as { content?: unknown } | null | undefined)?.content;
  return typeof content === "string" ? content : output == null ? "" : JSON.stringify(output);
};
export function buildProcessTree(steps: ReadonlyArray<TreeStep>, options: ProcessTreeOptions = {}): ProcessNode[] {
  const nodes: ProcessNode[] = [];
  let lastToolCalls: Array<{ id?: string }> = [];
  let legacyCursor = 0;

  for (const s of [...steps].sort((a, b) => a.seq - b.seq)) {
    if (s.type === "model_call") {
      const out = (s.output ?? {}) as { content?: unknown; reasoning?: unknown; toolCalls?: Array<{ id?: string; name?: string; args?: unknown }> };
      const toolCalls = Array.isArray(out.toolCalls) ? out.toolCalls : [];
      const prev = nodes[nodes.length - 1];
      // 上一组模型节点要么自身失败，要么最后一次尝试失败 → 归并到同一思考节点
      const mergeable = prev?.kind === "model" && prev.error !== null;
      if (mergeable && prev.kind === "model") {
        if (s.error) prev.errors.push(s.error);
        prev.attempts += 1;
        prev.durationMs += s.durationMs;
        if (s.model && s.model !== prev.model) {
          prev.switchedFallback = true;
          prev.fallbackModel = s.model;
        }
        if (!s.error) {
          prev.content = typeof out.content === "string" ? out.content : "";
          prev.reasoning = typeof out.reasoning === "string" ? out.reasoning : "";
          prev.toolCalls = toolCalls.map((c) => ({ name: c.name ?? "", args: c.args }));
          prev.tokens = s.tokens?.totalTokens ?? prev.tokens;
          prev.error = null;
        } else {
          prev.error = s.error;
        }
      } else {
        nodes.push({
          kind: "model",
          seq: s.seq,
          model: s.model,
          fallbackModel: null,
          attempts: 1,
          errors: s.error ? [s.error] : [],
          switchedFallback: false,
          durationMs: s.durationMs,
          tokens: s.tokens?.totalTokens ?? null,
          content: typeof out.content === "string" ? out.content : "",
          reasoning: typeof out.reasoning === "string" ? out.reasoning : "",
          toolCalls: toolCalls.map((c) => ({ name: c.name ?? "", args: c.args })),
          error: s.error,
        });
      }
      lastToolCalls = toolCalls;
      legacyCursor = 0;
    } else if (s.type === "tool_call") {
      const { name, args, callId } = toolInput(s);
      const prev = nodes[nodes.length - 1];
      if (prev?.kind === "tool" && prev.output === undefined && prev.name === name && sameArgs(prev.args, args)) {
        prev.approval = "approved";
      } else {
        // 同名同参工具上一次失败后再次调用：attempt 递增
        const sameTool = nodes.findLast((it): it is ToolNode => it.kind === "tool" && it.name === name && sameArgs(it.args, args));
        nodes.push({
          kind: "tool",
          seq: s.seq,
          callId: callId ?? lastToolCalls[legacyCursor]?.id ?? null,
          name: name ?? "",
          args,
          output: undefined,
          durationMs: null,
          approval: "none",
          error: s.error,
          childRunId: null,
          attempt: sameTool && sameTool.error ? sameTool.attempt + 1 : 1,
        });
      }
    } else if (s.type === "tool_result") {
      const { name, args, callId, ref } = toolInput(s);
      const open = nodes.findLast(
        (it): it is ToolNode => it.kind === "tool" && it.output === undefined && it.name === name && sameArgs(it.args, args),
      );
      if (open) {
        open.durationMs = s.durationMs;
        open.output = s.output;
        open.error = s.error;
        open.childRunId = ref?.runId ?? null;
        if (callId) open.callId = callId;
      } else {
        nodes.push({
          kind: "tool",
          seq: s.seq,
          callId: callId ?? null,
          name: name ?? "",
          args,
          output: s.output,
          durationMs: s.durationMs,
          approval: "none",
          error: s.error,
          childRunId: ref?.runId ?? null,
          attempt: 1,
        });
      }
      legacyCursor += 1;
    } else if (s.type === "final") {
      const prev = nodes[nodes.length - 1];
      if (prev?.kind === "model") prev.content = "";
      nodes.push({ kind: "final", seq: s.seq, content: finalText(s.output), durationMs: s.durationMs, error: s.error });
    }
  }
  // 没有后续同名调用的闸门：等待批准，或已被拒绝
  for (const it of nodes) {
    if (it.kind === "tool" && it.output === undefined && it.approval === "none") {
      if (options.runStatus === "waiting_approval") it.approval = "waiting";
      else if (options.runStatus === "failed" && options.failureReason === "approval_rejected") it.approval = "rejected";
    }
  }
  return nodes;
}
