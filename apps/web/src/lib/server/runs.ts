import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { ReplayStepError, replayMessagesBeforeStep, type AgentVersionConfig, type Message, type StepRecord } from "@agent-base/core";
import type { ChatTarget } from "@/lib/chat-model";
import { db } from "./db";
import { computeRunMetrics, paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { agents, approval_decisions, conversations, evaluation_scores, evaluations, run_steps, runs } from "@agent-base/db/schema";
import { resolveRunTarget } from "./invocation";
import { touchSession } from "./sessions";

export interface RunListItem {
  id: string;
  agentId: string;
  agentName: string;
  mode: string;
  status: string;
  input: string;
  finalOutput: string | null;
  failureReason: string | null;
  tokens: number | null;
  executionMs: number | null;
  stepCount: number;
  parentRunId: string | null;
  forkedFromRunId: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface RunMetrics {
  /** 终态 api 运行的成功率；无终态样本时为 null（而不是 0）。 */
  successRate: number | null;
  avgSteps: number | null;
  avgTokens: number | null;
  p95Ms: number | null;
}

export interface RunFilter {
  agentId?: string;
  status?: string;
  mode?: string;
  sessionId?: string;
  parentRunId?: string;
  forkedFromRunId?: string;
  from?: Date;
  to?: Date;
}

const conditions = (filter: RunFilter): SQL | undefined => {
  const list: Array<SQL> = [];
  if (filter.mode) list.push(eq(runs.mode, filter.mode));
  if (filter.agentId) list.push(eq(runs.agent_id, filter.agentId));
  if (filter.sessionId) list.push(eq(runs.session_id, filter.sessionId));
  if (filter.parentRunId) list.push(eq(runs.parent_run_id, filter.parentRunId));
  if (filter.forkedFromRunId) list.push(eq(runs.forked_from_run_id, filter.forkedFromRunId));
  if (filter.status) list.push(eq(runs.status, filter.status));
  if (filter.from) list.push(gte(runs.created_at, filter.from));
  if (filter.to) list.push(lte(runs.created_at, filter.to));
  return list.length > 0 ? and(...list) : undefined;
};

async function computeMetrics(filter: RunFilter): Promise<RunMetrics> {
  const m = await computeRunMetrics(db, {
    agentId: filter.agentId,
    sessionId: filter.sessionId,
    from: filter.from,
    to: filter.to,
  });
  return {
    successRate: m.successRate,
    avgSteps: m.avgSteps,
    avgTokens: m.avgTokens,
    p95Ms: m.p95Ms,
  };
}

export async function listRuns(
  filter: RunFilter,
  paging: PagingInput = {},
): Promise<Page<RunListItem> & { metrics: RunMetrics; summary: string | null; summarizedRounds: number }> {
  const [page, metrics] = await Promise.all([queryRuns(filter, paging), computeMetrics(filter)]);
  // 对话弹窗还原会话时顺带摘要（session-summary spec「摘要可见」）；其它列表查询不查会话表
  const [conv] = filter.sessionId
    ? await db.select({ summary: conversations.summary, summarizedRounds: conversations.summarized_rounds }).from(conversations).where(eq(conversations.id, filter.sessionId)).limit(1)
    : [];
  return { ...page, metrics, summary: conv?.summary ?? null, summarizedRounds: conv?.summarizedRounds ?? 0 };
}

/** 运行列表查询（含父运行 / 派生来源筛选），不附带指标。 */
export async function queryRuns(filter: RunFilter, paging: PagingInput = {}): Promise<Page<RunListItem>> {
  const where = conditions(filter);
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: runs.id,
          agentId: runs.agent_id,
          agentName: agents.name,
          mode: runs.mode,
          status: runs.status,
          input: runs.input,
          finalOutput: runs.final_output,
          failureReason: runs.failure_reason,
          tokenUsage: runs.token_usage,
          executionMs: runs.execution_ms,
          parentRunId: runs.parent_run_id,
          forkedFromRunId: runs.forked_from_run_id,
          createdAt: runs.created_at,
          finishedAt: runs.finished_at,
          stepCount: sql<number>`(select count(*) from run_steps s where s.run_id = ${runs.id})`,
          _total: totalField(),
        })
        .from(runs)
        .innerJoin(agents, eq(agents.id, runs.agent_id))
        .where(where ?? sql`true`)
        .orderBy(desc(runs.created_at))
        .limit(limit)
        .offset(offset),
    (r) => ({
      id: r.id,
      agentId: r.agentId,
      agentName: r.agentName,
      mode: r.mode,
      status: r.status,
      input: r.input,
      finalOutput: r.finalOutput,
      failureReason: r.failureReason,
      tokens: (r.tokenUsage as { totalTokens?: number } | null)?.totalTokens ?? null,
      executionMs: r.executionMs,
      stepCount: Number(r.stepCount),
      parentRunId: r.parentRunId,
      forkedFromRunId: r.forkedFromRunId,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    }),
  );
}

export interface RunStepItem {
  seq: number;
  type: StepRecord["type"];
  startedAt: Date;
  durationMs: number;
  tokens: Record<string, number> | null;
  model: string | null;
  input: unknown;
  output: unknown;
  error: string | null;
}

export interface PendingApprovalView {
  stepSeq: number;
  toolCalls: Array<{ call: { id: string; name: string; args: Record<string, unknown> }; sensitive: boolean }>;
}

export interface RunEvaluationScoreView {
  evaluationId: string;
  evaluationName: string;
  score: number | null;
  reason: string;
}

export interface RunLinkView {
  id: string;
  agentName: string;
  status: string;
}

/** 运行详情里嵌入的子运行 / 派生运行只带第一页，全部走运行列表筛选。 */
export const EMBEDDED_PAGE_SIZE = 20;

function linkPage(rows: Array<RunLinkView & { _total: number }>): Page<RunLinkView> {
  return { items: rows.map(({ _total, ...r }) => r), total: rows[0]?._total ?? 0, page: 1, pageSize: EMBEDDED_PAGE_SIZE };
}

export interface RunDetail {
  run: RunListItem & {
    tokens: number | null;
    pendingApproval: PendingApprovalView | null;
    evaluationScore: RunEvaluationScoreView | null;
    childRuns: Page<RunLinkView>;
    forkedFromRunId: string | null;
    forkedAtSeq: number | null;
    forkedRuns: Page<RunLinkView>;
  };
  steps: RunStepItem[];
}

export async function getRun(runId: string): Promise<RunDetail | null> {
  const [row] = await db
    .select({
      id: runs.id,
      agentId: runs.agent_id,
      agentName: agents.name,
      mode: runs.mode,
      status: runs.status,
      input: runs.input,
      finalOutput: runs.final_output,
      failureReason: runs.failure_reason,
      tokenUsage: runs.token_usage,
      executionMs: runs.execution_ms,
      parentRunId: runs.parent_run_id,
      forkedFromRunId: runs.forked_from_run_id,
      forkedAtSeq: runs.forked_at_seq,
      createdAt: runs.created_at,
      finishedAt: runs.finished_at,
      pendingApproval: runs.pending_approval,
    })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agent_id))
    .where(eq(runs.id, runId));
  if (!row) return null;
  const [scoreRow, childRows, forkedRows] = await Promise.all([
    db
      .select({
        evaluationId: evaluation_scores.evaluation_id,
        evaluationName: evaluations.name,
        score: evaluation_scores.score,
        reason: evaluation_scores.reason,
      })
      .from(evaluation_scores)
      .innerJoin(evaluations, eq(evaluations.id, evaluation_scores.evaluation_id))
      .where(eq(evaluation_scores.run_id, runId))
      .orderBy(desc(evaluation_scores.created_at))
      .limit(1)
      .then((rs) => rs[0] ?? null),
    db
      .select({ id: runs.id, agentName: agents.name, status: runs.status, _total: totalField() })
      .from(runs)
      .innerJoin(agents, eq(agents.id, runs.agent_id))
      .where(eq(runs.parent_run_id, runId))
      .orderBy(asc(runs.created_at))
      .limit(EMBEDDED_PAGE_SIZE),
    db
      .select({ id: runs.id, agentName: agents.name, status: runs.status, _total: totalField() })
      .from(runs)
      .innerJoin(agents, eq(agents.id, runs.agent_id))
      .where(eq(runs.forked_from_run_id, runId))
      .orderBy(asc(runs.created_at))
      .limit(EMBEDDED_PAGE_SIZE),
  ]);
  const listed: RunDetail["run"] = {
    id: row.id,
    agentId: row.agentId,
    agentName: row.agentName,
    mode: row.mode,
    status: row.status,
    input: row.input,
    finalOutput: row.finalOutput,
    failureReason: row.failureReason,
    tokens: (row.tokenUsage as { totalTokens?: number } | null)?.totalTokens ?? null,
    executionMs: row.executionMs,
    stepCount: 0,
    parentRunId: row.parentRunId,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    pendingApproval: (row.pendingApproval ?? null) as PendingApprovalView | null,
    evaluationScore: scoreRow,
    childRuns: linkPage(childRows),
    forkedFromRunId: row.forkedFromRunId,
    forkedAtSeq: row.forkedAtSeq,
    forkedRuns: linkPage(forkedRows),
  };
  const stepRows = await db.select().from(run_steps).where(eq(run_steps.run_id, runId)).orderBy(asc(run_steps.seq));
  return {
    run: listed,
    steps: stepRows.map((r) => ({
      seq: r.seq,
      type: r.type as StepRecord["type"],
      startedAt: r.started_at,
      durationMs: r.duration_ms,
      tokens: (r.tokens ?? null) as Record<string, number> | null,
      model: r.model,
      input: r.input,
      output: r.output,
      error: r.error,
    })),
  };
}

export async function runExists(runId: string): Promise<boolean> {
  const rows = await db.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)).limit(1);
  return rows.length > 0;
}

/**
 * 从源运行第 seq 步（model_call / tool_call）派生一条调试运行（run-fork spec）：
 * 复制源运行的版本 / 快照 / 策略 / 输入，mode=playground、不关联会话，
 * messages 用 replayMessagesBeforeStep 预填到该步之前；不预批准任何工具，sensitive 重新审批。
 */
export async function forkRun(runId: string, seq: number): Promise<{ id: string } | { error: string } | undefined> {
  const [src] = await db
    .select()
    .from(runs)
    .where(eq(runs.id, runId));
  if (!src) return undefined;
  const stepRows = (await db.select().from(run_steps).where(eq(run_steps.run_id, runId)).orderBy(asc(run_steps.seq))) as Array<
    Omit<typeof run_steps.$inferSelect, "type"> & { type: StepRecord["type"] }
  >;
  const config = (src.agent_version_id ? undefined : (src.snapshot as AgentVersionConfig | null)) ?? null;
  // 已发布版本的运行没有行内快照：从 agent_versions 取（与 resolveRun 一致）
  let systemPrompt = config?.systemPrompt ?? "";
  if (src.agent_version_id) {
    const { agent_versions } = await import("@agent-base/db/schema");
    const [v] = await db.select().from(agent_versions).where(eq(agent_versions.id, src.agent_version_id));
    systemPrompt = (v?.config as AgentVersionConfig | undefined)?.systemPrompt ?? "";
  }
  const baseMessages: Message[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: src.input },
  ];
  let messages: Message[];
  try {
    messages = replayMessagesBeforeStep(baseMessages, stepRows, seq);
  } catch (e) {
    if (e instanceof ReplayStepError) return { error: e.message };
    throw e;
  }
  const [row] = await db
    .insert(runs)
    .values({
      agent_id: src.agent_id,
      agent_version_id: src.agent_version_id,
      snapshot: src.snapshot,
      mode: "playground",
      status: "queued",
      session_id: null,
      policy: src.policy as Record<string, unknown>,
      input: src.input,
      messages: messages as unknown as Array<Record<string, unknown>>,
      forked_from_run_id: runId,
      forked_at_seq: seq,
    })
    .returning({ id: runs.id });
  return { id: row!.id };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Decision = NonNullable<typeof approval_decisions.$inferSelect.decision>;

/** 审批留痕：状态变更与记录写入同一事务；开始等待时刻取闸门步骤的 started_at，缺步骤退回运行的 started_at，再缺取当前时间。 */
async function recordDecision(tx: Tx, runId: string, pending: unknown, decision: Decision, userId: string | null): Promise<void> {
  const p = pending as { stepSeq?: number; toolCalls?: Array<{ call?: { name?: string; args?: unknown } }> } | null;
  const stepSeq = p?.stepSeq ?? 0;
  const toolCalls = (p?.toolCalls ?? []).flatMap((t) => (t.call?.name ? [{ name: t.call.name, args: t.call.args ?? null }] : []));
  const [row] = await tx
    .select({ since: sql<Date>`coalesce(${run_steps.started_at}, ${runs.started_at}, now())`.mapWith(runs.started_at) })
    .from(runs)
    .leftJoin(run_steps, and(eq(run_steps.run_id, runs.id), eq(run_steps.seq, stepSeq)))
    .where(eq(runs.id, runId));
  await tx.insert(approval_decisions).values({
    run_id: runId,
    step_seq: stepSeq,
    decision,
    decided_by: userId,
    decided_at: new Date(),
    tool_calls: toolCalls,
    waiting_since: row!.since,
  });
}

/** 批准：waiting_approval → queued 并清空领取信息，同一事务写审批记录（非 waiting 返回 null、不留记录）。 */
export async function approveRun(runId: string, user: { id: string }): Promise<void | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(runs)
      .set({ status: "queued", worker_id: null, claim_token: null })
      .where(and(eq(runs.id, runId), eq(runs.status, "waiting_approval")))
      .returning({ id: runs.id, pending: runs.pending_approval });
    if (rows.length === 0) return null;
    await recordDecision(tx, runId, rows[0]!.pending, "approved", user.id);
    return undefined;
  });
}

/** 拒绝：waiting_approval → failed / approval_rejected，同一事务写审批记录（非 waiting 返回 null、不留记录）。 */
export async function rejectRun(runId: string, user: { id: string }): Promise<void | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(runs)
      .set({ status: "failed", failure_reason: "approval_rejected", finished_at: new Date() })
      .where(and(eq(runs.id, runId), eq(runs.status, "waiting_approval")))
      .returning({ id: runs.id, pending: runs.pending_approval });
    if (rows.length === 0) return null;
    await recordDecision(tx, runId, rows[0]!.pending, "rejected", user.id);
    return undefined;
  });
}

/** 对话发起的目标：生产版本（缺省，mode = chat）；草稿或指定版本是调试（mode = playground，不计入正式指标）。 */
export type { ChatTarget } from "@/lib/chat-model";
export type StartChatRunError = "agent_not_found" | "no_version" | "version_not_found" | "session_mismatch";

export async function startChatRun(input: {
  agentId: string;
  message: string;
  sessionId?: string;
  target?: ChatTarget;
}): Promise<{ runId: string } | { error: StartChatRunError }> {
  const { agentId, target = "production" } = input;
  const sessionId = input.sessionId ?? null;
  // 会话 id 来自客户端：已存在的会话必须属于该智能体，否则运行会记到别的智能体的对话里
  if (sessionId) {
    const [owner] = await db.select({ agentId: conversations.agent_id }).from(conversations).where(eq(conversations.id, sessionId)).limit(1);
    if (owner && owner.agentId !== agentId) return { error: "session_mismatch" };
  }
  // 带会话的运行：建 / 更新会话记录（标题取首条消息）
  const touch = (mode: "chat" | "playground") =>
    input.sessionId ? touchSession({ sessionId: input.sessionId, agentId, message: input.message, mode }) : Promise.resolve();
  if (target === "draft") {
    // 草稿写即时快照：运行按发起那一刻的草稿执行
    const { buildAgentConfig } = await import("./agents");
    const snapshot = await buildAgentConfig(agentId);
    if (!snapshot) return { error: "agent_not_found" };
    const [row] = await db
      .insert(runs)
      .values({
        agent_id: agentId,
        snapshot,
        mode: "playground",
        status: "queued",
        session_id: sessionId,
        policy: (snapshot.policy ?? {}) as Record<string, unknown>,
        input: input.message,
      })
      .returning({ id: runs.id });
    await touch("playground");
    return { runId: row!.id };
  }
  const version = typeof target === "number" ? target : undefined;
  const resolved = await resolveRunTarget(agentId, version);
  if (!resolved) return { error: "agent_not_found" };
  if ("error" in resolved) return { error: resolved.error };
  const [row] = await db
    .insert(runs)
    .values({
      agent_id: agentId,
      agent_version_id: resolved.versionId,
      mode: version === undefined ? "chat" : "playground",
      status: "queued",
      session_id: sessionId,
      policy: resolved.policy,
      input: input.message,
    })
    .returning({ id: runs.id });
  await touch(version === undefined ? "chat" : "playground");
  return { runId: row!.id };
}
