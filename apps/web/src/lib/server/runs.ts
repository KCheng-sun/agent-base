import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { ChatTarget } from "@/lib/chat-model";
import { db } from "./db";
import { agents, conversations, run_steps, runs } from "@agent-base/db/schema";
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
  from?: Date;
  to?: Date;
}

const conditions = (filter: RunFilter, opts: { productionOnly?: boolean } = {}): SQL | undefined => {
  const list: Array<SQL> = [];
  if (opts.productionOnly) list.push(inArray(runs.mode, ["api", "chat"]));
  else if (filter.mode) list.push(eq(runs.mode, filter.mode));
  if (filter.agentId) list.push(eq(runs.agent_id, filter.agentId));
  if (filter.sessionId) list.push(eq(runs.session_id, filter.sessionId));
  if (filter.status) list.push(eq(runs.status, filter.status));
  if (filter.from) list.push(gte(runs.created_at, filter.from));
  if (filter.to) list.push(lte(runs.created_at, filter.to));
  return list.length > 0 ? and(...list) : undefined;
};

/** 指标聚合（postgres percentile_cont 专有语法）：只统计正式使用（mode 为 api 或 chat）；时间/智能体过滤生效，status 与 mode 筛选不影响口径。 */
async function computeMetrics(filter: RunFilter): Promise<RunMetrics> {
  const where = conditions(filter, { productionOnly: true });
  const query = sql`
    select
      count(*) filter (where runs.status = 'succeeded') as succeeded,
      count(*) filter (where runs.status = 'failed') as failed,
      avg((select count(*) from run_steps s where s.run_id = runs.id)) as avg_steps,
      avg((runs.token_usage ->> 'totalTokens')::numeric) as avg_tokens,
      percentile_cont(0.95) within group (order by runs.execution_ms) as p95_ms
    from runs
    where ${where ?? sql`true`}`;
  const res = (await db.execute(query)) as unknown as {
    rows: Array<{ succeeded: string; failed: string; avg_steps: string | null; avg_tokens: string | null; p95_ms: string | null }>;
  };
  const r = res.rows[0];
  const succeeded = Number(r?.succeeded ?? 0);
  const failed = Number(r?.failed ?? 0);
  return {
    successRate: succeeded + failed > 0 ? succeeded / (succeeded + failed) : null,
    avgSteps: r?.avg_steps != null ? Number(r.avg_steps) : null,
    avgTokens: r?.avg_tokens != null ? Number(r.avg_tokens) : null,
    p95Ms: r?.p95_ms != null ? Number(r.p95_ms) : null,
  };
}

export async function listRuns(filter: RunFilter): Promise<{ runs: RunListItem[]; metrics: RunMetrics }> {
  const where = conditions(filter);
  const rows = await db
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
      createdAt: runs.created_at,
      finishedAt: runs.finished_at,
      stepCount: sql<number>`(select count(*) from run_steps s where s.run_id = ${runs.id})`,
    })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agent_id))
    .where(where ?? sql`true`)
    .orderBy(desc(runs.created_at));
  const metrics = await computeMetrics(filter);
  return {
    runs: rows.map((r) => ({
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
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    })),
    metrics,
  };
}

export interface RunStepItem {
  seq: number;
  type: string;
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

export interface RunDetail {
  run: RunListItem & { tokens: number | null; pendingApproval: PendingApprovalView | null };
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
      createdAt: runs.created_at,
      finishedAt: runs.finished_at,
      pendingApproval: runs.pending_approval,
    })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agent_id))
    .where(eq(runs.id, runId));
  if (!row) return null;
  const listed: RunListItem & { tokens: number | null; pendingApproval: PendingApprovalView | null } = {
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
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    pendingApproval: (row.pendingApproval ?? null) as PendingApprovalView | null,
  };
  const stepRows = await db.select().from(run_steps).where(eq(run_steps.run_id, runId)).orderBy(asc(run_steps.seq));
  return {
    run: listed,
    steps: stepRows.map((r) => ({
      seq: r.seq,
      type: r.type,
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

/** 批准：waiting_approval → queued 并清空领取信息（原子条件更新；非 waiting 返回 null）。 */
export async function approveRun(runId: string): Promise<void | null> {
  const rows = await db
    .update(runs)
    .set({ status: "queued", worker_id: null, claim_token: null })
    .where(and(eq(runs.id, runId), eq(runs.status, "waiting_approval")))
    .returning({ id: runs.id });
  return rows.length === 0 ? null : undefined;
}

/** 拒绝：waiting_approval → failed / approval_rejected（原子条件更新；非 waiting 返回 null）。 */
export async function rejectRun(runId: string): Promise<void | null> {
  const rows = await db
    .update(runs)
    .set({ status: "failed", failure_reason: "approval_rejected", finished_at: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.status, "waiting_approval")))
    .returning({ id: runs.id });
  return rows.length === 0 ? null : undefined;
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
