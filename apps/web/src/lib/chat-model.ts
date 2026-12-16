import { buildProcessTree, type StepRecord } from "@agent-base/core";

/** 客户端用的运行详情形状：与 GET /api/runs/{id} 的 JSON 一致（不从 lib/server 导入，避免前端代码带上服务端模块）。 */
export interface ChatStep {
  seq: number;
  type: string;
  durationMs: number;
  tokens: Record<string, number> | null;
  model: string | null;
  input: unknown;
  output: unknown;
  error: string | null;
}

export interface RunStatus {
  status: string;
  failureReason: string | null;
}

export type ProcessItem =
  | {
      kind: "model";
      seq: number;
      title: "思考";
      model: string | null;
      durationMs: number;
      tokens: number | null;
      content: string;
      /** 模型的思考过程（不输出思考的模型为空串） */
      reasoning: string;
      toolCalls: Array<{ name: string; args: unknown }>;
      error: string | null;
      note: null;
    }
  | {
      kind: "tool";
      seq: number;
      title: string;
      name: string;
      args: unknown;
      /** output 为 undefined 表示还没有对应的 tool_result（进行中，或停在审批闸门）。 */
      output: unknown;
      durationMs: number | null;
      approval: "none" | "approved" | "waiting" | "rejected";
      note: string | null;
      error: string | null;
    }
  | {
      /** 回答本身：与最后一轮思考分开（core 的 buildProcessTree 同口径） */
      kind: "final";
      seq: number;
      title: "最终回答";
      content: string;
      note: null;
      error: string | null;
    };

const toolInput = (s: ChatStep) => (s.input ?? {}) as { name?: string; args?: unknown };

/** 把一次运行的步骤归并成过程面板的条目：归并规则在 core 的 buildProcessTree（与运行详情页同一口径）。 */
export function processItems(steps: ChatStep[], run: RunStatus): ProcessItem[] {
  return buildProcessTree(steps as unknown as StepRecord[], { runStatus: run.status, failureReason: run.failureReason }).map((n): ProcessItem => {
    if (n.kind === "model") {
      return {
        kind: "model",
        seq: n.seq,
        title: "思考",
        model: n.model,
        durationMs: n.durationMs,
        tokens: n.tokens,
        content: n.content,
        reasoning: n.reasoning,
        toolCalls: n.toolCalls,
        error: n.error,
        note: null,
      };
    }
    if (n.kind === "final") return { kind: "final", seq: n.seq, title: "最终回答", content: n.content, note: null, error: n.error };
    const note = n.approval === "approved" ? "敏感 · 已批准" : n.approval === "waiting" ? "等待批准" : n.approval === "rejected" ? "已拒绝" : null;
    return {
      kind: "tool",
      seq: n.seq,
      title: `调用工具 ${n.name}`,
      name: n.name,
      args: n.args,
      output: n.output,
      durationMs: n.durationMs,
      approval: n.approval,
      note,
      error: n.error,
    };
  });
}

/** 面板标题用的合计：归并后的步数与耗时之和。 */
export function processSummary(items: ProcessItem[]): { count: number; totalMs: number } {
  return { count: items.length, totalMs: items.reduce((sum, it) => sum + (it.kind === "final" ? 0 : (it.durationMs ?? 0)), 0) };
}

/**
 * 运行中的状态行。answering = 本轮已有正文在输出。
 * 工具返回后、下一次模型调用入库前，最后一步仍是那个已完成的工具：这时不能再说「调用工具」。
 */
export function runningLabel(items: ProcessItem[], answering = false): string {
  const last = items[items.length - 1];
  if (last?.kind === "tool" && last.output === undefined) return `调用工具 ${last.name}…`;
  return answering ? "正在回答…" : "思考中…";
}

// ---- 历史还原与事件归约 ----

export interface PendingApproval {
  stepSeq: number;
  toolCalls: Array<{ call: { id: string; name: string; args: Record<string, unknown> }; sensitive: boolean }>;
}

/** 运行列表项（GET /api/runs 的 JSON）。 */
export interface ChatRun {
  id: string;
  status: string;
  input: string;
  finalOutput: string | null;
  failureReason: string | null;
  createdAt: string | Date;
}

export interface AssistantState {
  runId: string;
  phase: "running" | "waiting_approval" | "done" | "failed";
  /** 来自 delta；运行结束而流里没有 delta 时（刷新后重连）取最终输出 */
  text: string;
  steps: ChatStep[];
  pendingApproval: PendingApproval | null;
  /** 用户对这次待审批的操作；拒绝后保留 pendingApproval 里的工具名用于展示 */
  decision: "approved" | "rejected" | null;
  failureReason: string | null;
  /** 请求或网络层面的错误 */
  error: string | null;
  /** 实时流：当前轮次、本轮正文、累计思考（跨轮）；streamed=true 表示正文以实时累积为准 */
  liveTurn: number | null;
  liveText: string;
  liveReasoning: string;
  /** 本轮已有工具开始执行（工具跑着的时候思考区不再展开） */
  toolStarted: boolean;
  streamed: boolean;
}

/** 对话目标：生产版本 / 草稿 / 指定历史版本号（见 startChatRun）。 */
export type ChatTarget = "production" | "draft" | number;

export type ChatMessage = { role: "user"; text: string } | ({ role: "assistant" } & AssistantState);

export interface RunEvent {
  event: string;
  data: Record<string, unknown>;
}

/** GET /api/runs/{id} 的 JSON。 */
export interface ChatRunDetail {
  run: ChatRun & { pendingApproval: PendingApproval | null };
  steps: ChatStep[];
}

const phaseOf = (status: string): AssistantState["phase"] =>
  status === "succeeded" ? "done" : status === "failed" || status === "waiting_approval" ? status : "running";

export const isTerminalStatus = (status: string) => status === "succeeded" || status === "failed";

/** step / status 事件意味着运行详情变了，需要重新拉取。 */
export const triggersRefresh = (ev: RunEvent) => ev.event === "step" || ev.event === "status";

export function newAssistant(runId: string): AssistantState {
  return {
    runId,
    phase: "running",
    text: "",
    steps: [],
    pendingApproval: null,
    decision: null,
    failureReason: null,
    error: null,
    liveTurn: null,
    liveText: "",
    liveReasoning: "",
    toolStarted: false,
    streamed: false,
  };
}

/** 同一会话的历史运行 → 「用户 / 助手」消息对，按创建时间正序。 */
export function runsToMessages(runs: ChatRun[]): ChatMessage[] {
  return [...runs]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .flatMap((r) => [
      { role: "user" as const, text: r.input },
      {
        role: "assistant" as const,
        runId: r.id,
        phase: phaseOf(r.status),
        text: r.status === "succeeded" ? (r.finalOutput ?? "") : "",
        steps: [],
        pendingApproval: null,
        decision: null,
        failureReason: r.failureReason,
        error: null,
        liveTurn: null,
        liveText: "",
        liveReasoning: "",
        toolStarted: false,
        streamed: false,
      },
    ]);
}

/** 重连前清空实时缓冲：新连接会从头补发；已结束的回答保留。 */
export function resetLive(state: AssistantState): AssistantState {
  if (state.phase === "done" || state.phase === "failed") return state;
  return { ...state, liveTurn: null, liveText: "", liveReasoning: "", streamed: false, text: "" };
}

/** 思考过程：未结束时优先实时增量（跨轮累计），其余从已落库的模型调用步骤还原。 */
export function reasoningOf(state: AssistantState): string {
  if ((state.phase === "running" || state.phase === "waiting_approval") && state.liveReasoning) return state.liveReasoning;
  const saved = state.steps.flatMap((s) => {
    const r = (s.output ?? {}) as { reasoning?: unknown };
    return s.type === "model_call" && typeof r.reasoning === "string" && r.reasoning ? [r.reasoning] : [];
  });
  return saved.length > 0 ? saved.join("\n\n") : state.liveReasoning;
}

/** 思考区是否展开：正在运行、新一轮已有思考、还没出正文也没有工具在跑。 */
export const isThinking = (state: AssistantState) =>
  state.phase === "running" && !state.toolStarted && state.liveReasoning !== "" && state.liveText === "";

/** 归约一个事件流事件；refresh=true 表示需要重新拉取运行详情（step / status 事件）。 */
export function applyRunEvent(state: AssistantState, ev: RunEvent): { state: AssistantState; refresh: boolean } {
  const text = String(ev.data["text"] ?? "");
  if (ev.event === "reasoning_delta") {
    // 新一轮开始思考：上一轮的旁白不算数，思考区重新展开
    const turn = Number(ev.data["turn"]);
    const newTurn = ev.data["turn"] !== undefined && state.liveTurn !== turn;
    return {
      state: {
        ...state,
        liveTurn: newTurn ? turn : state.liveTurn,
        liveText: newTurn ? "" : state.liveText,
        toolStarted: newTurn ? false : state.toolStarted,
        liveReasoning: (newTurn && state.liveReasoning ? state.liveReasoning + "\n\n" : state.liveReasoning) + text,
      },
      refresh: false,
    };
  }
  if (ev.event === "step" && (ev.data["type"] === "tool_call" || ev.data["type"] === "tool_result")) {
    return { state: { ...state, toolStarted: true }, refresh: true };
  }
  if (ev.event === "delta") {
    // 详情已给出最终输出、或本连接已收过实时正文：之后不带轮次的 delta 是同一份内容的兼容补发
    if (state.phase === "done" || (state.streamed && ev.data["turn"] === undefined)) return { state, refresh: false };
    const hasTurn = ev.data["turn"] !== undefined;
    const turn = Number(ev.data["turn"]);
    // 轮次变了（下一轮，或重连后的补发）：前面的旁白不是最终回答，从空白重新累积
    const liveText = state.liveTurn === turn ? state.liveText + text : text;
    return {
      state: {
        ...state,
        liveTurn: hasTurn ? turn : state.liveTurn,
        liveText: hasTurn ? liveText : state.liveText,
        text: hasTurn ? liveText : state.text + text,
        streamed: state.streamed || hasTurn,
      },
      refresh: false,
    };
  }
  // step / status：步骤与终态以运行详情为准，由调用方重新拉取
  return {
    state: ev.event === "status" ? { ...state, phase: phaseOf(String(ev.data["status"] ?? "")) } : state,
    refresh: triggersRefresh(ev),
  };
}

/** 用运行详情更新消息：步骤、待审批、失败原因以详情为准。 */
export function applyRunDetail(state: AssistantState, detail: ChatRunDetail): AssistantState {
  const phase = phaseOf(detail.run.status);
  return {
    ...state,
    phase,
    steps: detail.steps,
    // toolStarted 不从详情推导：详情是异步往返，晚于下一轮思考增量到达会把刚展开的思考区重新折叠
    pendingApproval: state.decision === "rejected" ? state.pendingApproval : (detail.run.pendingApproval ?? null),
    failureReason: detail.run.failureReason,
    text: phase === "done" ? (detail.run.finalOutput ?? state.text) : state.text,
  };
}

/** 用户点了批准 / 拒绝；批准后卡片收起，拒绝后保留工具名。 */
export function decideApproval(state: AssistantState, decision: "approved" | "rejected"): AssistantState {
  return { ...state, decision, pendingApproval: decision === "approved" ? null : state.pendingApproval };
}
