import { and, asc, desc, eq, sql } from "drizzle-orm";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { agents, approval_decisions, run_steps, runs, users } from "@agent-base/db/schema";
import { db } from "./db";

export interface PendingApprovalItem {
  id: string;
  agentId: string;
  agentName: string;
  mode: string;
  parentRunId: string | null;
  /** 多个待批准工具用「、」连接 */
  toolNames: string;
  /** 首个调用的参数 JSON，截 60 字 */
  argsSummary: string;
  /** 进入等待审批的时刻：pending_approval.stepSeq 指向的 tool_call 步骤开始时间，缺则 started_at */
  requestedAt: Date | null;
}

type PendingApproval = { stepSeq?: number; toolCalls?: Array<{ call: { name?: string; args?: unknown } }> } | null;

const ARGS_SUMMARY_MAX = 60;

export function summarizeApproval(pending: PendingApproval): Pick<PendingApprovalItem, "toolNames" | "argsSummary"> {
  const calls = pending?.toolCalls?.map((t) => t.call) ?? [];
  const toolNames = calls.map((c) => c.name ?? "?").join("、") || "—";
  const raw = calls[0]?.args === undefined ? "" : JSON.stringify(calls[0].args);
  return { toolNames, argsSummary: raw.length > ARGS_SUMMARY_MAX ? `${raw.slice(0, ARGS_SUMMARY_MAX - 1)}…` : raw || "—" };
}

/** 审批中心列表：全部 waiting_approval 运行（含子运行），等得最久的在前。 */
export async function listPendingApprovals(paging: PagingInput = {}): Promise<Page<PendingApprovalItem>> {
  const stepSeq = sql<number>`coalesce((${runs.pending_approval}->>'stepSeq')::int, 0)`;
  const requestedAt = sql<Date | null>`coalesce(${run_steps.started_at}, ${runs.started_at})`.mapWith(runs.started_at);
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: runs.id,
          agentId: runs.agent_id,
          agentName: agents.name,
          mode: runs.mode,
          parentRunId: runs.parent_run_id,
          pending: runs.pending_approval,
          requestedAt,
          _total: totalField(),
        })
        .from(runs)
        .innerJoin(agents, eq(agents.id, runs.agent_id))
        .leftJoin(run_steps, and(eq(run_steps.run_id, runs.id), eq(run_steps.seq, stepSeq)))
        .where(eq(runs.status, "waiting_approval"))
        .orderBy(asc(requestedAt))
        .limit(limit)
        .offset(offset),
    (r) => ({
      id: r.id,
      agentId: r.agentId,
      agentName: r.agentName,
      mode: r.mode,
      parentRunId: r.parentRunId,
      ...summarizeApproval(r.pending as PendingApproval),
      requestedAt: r.requestedAt,
    }),
  );
}

export interface ApprovalDecisionItem {
  id: string;
  runId: string;
  agentId: string;
  agentName: string;
  /** 多个工具用「、」连接 */
  toolNames: string;
  decision: "approved" | "rejected" | "timeout";
  /** 操作人显示名：名字为空取邮箱；超时自动拒绝为空 */
  operatorName: string | null;
  decidedAt: Date;
  /** 决定时间 - 开始等待时间 */
  waitingMs: number;
}

/** 审批历史（只读）：按决定时间从新到旧。 */
export async function listApprovalDecisions(paging: PagingInput = {}): Promise<Page<ApprovalDecisionItem>> {
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: approval_decisions.id,
          runId: approval_decisions.run_id,
          agentId: runs.agent_id,
          agentName: agents.name,
          toolCalls: approval_decisions.tool_calls,
          decision: approval_decisions.decision,
          operatorName: sql<string | null>`coalesce(nullif(${users.name}, ''), ${users.email})`,
          decidedAt: approval_decisions.decided_at,
          waitingSince: approval_decisions.waiting_since,
          _total: totalField(),
        })
        .from(approval_decisions)
        .innerJoin(runs, eq(runs.id, approval_decisions.run_id))
        .innerJoin(agents, eq(agents.id, runs.agent_id))
        .leftJoin(users, eq(users.id, approval_decisions.decided_by))
        .orderBy(desc(approval_decisions.decided_at), desc(approval_decisions.id))
        .limit(limit)
        .offset(offset),
    (r) => ({
      id: r.id,
      runId: r.runId,
      agentId: r.agentId,
      agentName: r.agentName,
      toolNames: r.toolCalls.map((t) => t.name).join("、") || "—",
      decision: r.decision,
      operatorName: r.operatorName,
      decidedAt: r.decidedAt,
      waitingMs: r.decidedAt.getTime() - r.waitingSince.getTime(),
    }),
  );
}

/** 侧栏角标用。 */
export async function countPendingApprovals(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(runs).where(eq(runs.status, "waiting_approval"));
  return Number(row!.n);
}
