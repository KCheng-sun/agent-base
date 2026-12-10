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
    };

type ToolItem = Extract<ProcessItem, { kind: "tool" }>;

const toolInput = (s: ChatStep) => (s.input ?? {}) as { name?: string; args?: unknown };
// 两次步骤的入参来自同一份运行快照，序列化后键序一致，直接比较字符串即可
const sameArgs = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 把一次运行的步骤归并成过程面板的条目。 */
export function processItems(steps: ChatStep[], run: RunStatus): ProcessItem[] {
  const items: ProcessItem[] = [];
  for (const s of [...steps].sort((a, b) => a.seq - b.seq)) {
    if (s.type === "model_call") {
      const out = (s.output ?? {}) as { content?: unknown; toolCalls?: Array<{ name?: string; args?: unknown }> };
      items.push({
        kind: "model",
        seq: s.seq,
        title: "思考",
        model: s.model,
        durationMs: s.durationMs,
        tokens: s.tokens?.totalTokens ?? null,
        content: typeof out.content === "string" ? out.content : "",
        toolCalls: (out.toolCalls ?? []).map((c) => ({ name: c.name ?? "", args: c.args })),
        error: s.error,
        note: null,
      });
    } else if (s.type === "tool_call") {
      const { name, args } = toolInput(s);
      const prev = items[items.length - 1];
      // 敏感工具：审批闸门之后紧跟一条同名同参的调用，即批准后的实际执行 → 合并
      if (prev?.kind === "tool" && prev.output === undefined && prev.name === name && sameArgs(prev.args, args)) {
        prev.approval = "approved";
        prev.note = "敏感 · 已批准";
      } else {
        items.push({
          kind: "tool",
          seq: s.seq,
          title: `调用工具 ${name}`,
          name: name ?? "",
          args,
          output: undefined,
          durationMs: null,
          approval: "none",
          note: null,
          error: s.error,
        });
      }
    } else if (s.type === "tool_result") {
      const { name, args } = toolInput(s);
      const open = items.findLast(
        (it): it is ToolItem => it.kind === "tool" && it.output === undefined && it.name === name && sameArgs(it.args, args),
      );
      if (open) {
        open.durationMs = s.durationMs;
        open.output = s.output;
        open.error = s.error;
      } else {
        items.push({
          kind: "tool",
          seq: s.seq,
          title: "工具返回",
          name: name ?? "",
          args,
          output: s.output,
          durationMs: s.durationMs,
          approval: "none",
          note: null,
          error: s.error,
        });
      }
    }
    // final 就是回答本身，不单列
  }
  // 没有后续同名调用的闸门：等待批准，或已被拒绝
  for (const it of items) {
    if (it.kind === "tool" && it.output === undefined && it.approval === "none") {
      if (run.status === "waiting_approval") {
        it.approval = "waiting";
        it.note = "等待批准";
      } else if (run.status === "failed" && run.failureReason === "approval_rejected") {
        it.approval = "rejected";
        it.note = "已拒绝";
      }
    }
  }
  return items;
}

/** 面板标题用的合计：归并后的步数与耗时之和。 */
export function processSummary(items: ProcessItem[]): { count: number; totalMs: number } {
  return { count: items.length, totalMs: items.reduce((sum, it) => sum + (it.durationMs ?? 0), 0) };
}

/** 运行中的状态行：取最后一步的类型。 */
export function runningLabel(items: ProcessItem[]): string {
  const last = items[items.length - 1];
  return !last || last.kind === "model" ? "思考中…" : `调用工具 ${last.name}…`;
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
}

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
  return { runId, phase: "running", text: "", steps: [], pendingApproval: null, decision: null, failureReason: null, error: null };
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
      },
    ]);
}

/** 归约一个事件流事件；refresh=true 表示需要重新拉取运行详情（step / status 事件）。 */
export function applyRunEvent(state: AssistantState, ev: RunEvent): { state: AssistantState; refresh: boolean } {
  if (ev.event === "delta") {
    // 详情已给出最终输出之后再到的 delta 就是同一份内容，不重复追加
    if (state.phase === "done") return { state, refresh: false };
    return { state: { ...state, text: state.text + String(ev.data["text"] ?? "") }, refresh: false };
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
    pendingApproval: state.decision === "rejected" ? state.pendingApproval : (detail.run.pendingApproval ?? null),
    failureReason: detail.run.failureReason,
    text: phase === "done" ? (detail.run.finalOutput ?? state.text) : state.text,
  };
}

/** 用户点了批准 / 拒绝；批准后卡片收起，拒绝后保留工具名。 */
export function decideApproval(state: AssistantState, decision: "approved" | "rejected"): AssistantState {
  return { ...state, decision, pendingApproval: decision === "approved" ? null : state.pendingApproval };
}
