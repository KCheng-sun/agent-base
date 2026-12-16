import { and, asc, desc, eq, exists, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { StepRecord } from "@agent-base/core";
import { agents, conversations, run_steps, runs } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { db } from "./db";
import type { PendingApprovalView, RunStepItem } from "./runs";

export interface SessionListItem {
  id: string;
  agentId: string;
  agentName: string;
  title: string;
  mode: string;
  runCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRun {
  id: string;
  status: string;
  mode: string;
  input: string;
  finalOutput: string | null;
  failureReason: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  pendingApproval: PendingApprovalView | null;
  steps: RunStepItem[];
}

export interface SessionDetail {
  session: Omit<SessionListItem, "runCount"> & { summary: string | null; summarizedRounds: number };
  runs: Page<SessionRun>;
}

/** 会话标题：首条消息压成单行后的前 40 字（与迁移回填口径一致）。 */
export function sessionTitle(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 40);
}

/** 发起带会话的对话运行后调用：新会话建记录，老会话只更新最近活跃时间（被删过的会话重新出现）。 */
export async function touchSession(input: { sessionId: string; agentId: string; message: string; mode: "chat" | "playground" }): Promise<void> {
  const now = new Date();
  await db
    .insert(conversations)
    .values({
      id: input.sessionId,
      agent_id: input.agentId,
      title: sessionTitle(input.message),
      mode: input.mode,
      created_at: now,
      updated_at: now,
    })
    .onConflictDoUpdate({ target: conversations.id, set: { updated_at: now, deleted_at: null } });
}

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/** 未删除会话，按最近活跃倒序；agentId / 关键词（标题或该会话任一条消息）可选。 */
export async function listSessions(filter: { agentId?: string; q?: string } = {}, paging: PagingInput = {}): Promise<Page<SessionListItem>> {
  const q = filter.q?.trim();
  const where = and(
    isNull(conversations.deleted_at),
    isNull(agents.deleted_at), // 智能体删了，它的会话也跟着从列表消失（运行记录仍在）
    filter.agentId ? eq(conversations.agent_id, filter.agentId) : undefined,
    q
      ? or(
          ilike(conversations.title, likePattern(q)),
          exists(db.select({ one: sql`1` }).from(runs).where(and(eq(runs.session_id, conversations.id), ilike(runs.input, likePattern(q))))),
        )
      : undefined,
  );
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: conversations.id,
          agentId: conversations.agent_id,
          agentName: agents.name,
          title: conversations.title,
          mode: conversations.mode,
          createdAt: conversations.created_at,
          updatedAt: conversations.updated_at,
          runCount: sql<number>`(select count(*) from runs r where r.session_id = ${conversations.id})`,
          _total: totalField(),
        })
        .from(conversations)
        .innerJoin(agents, eq(agents.id, conversations.agent_id))
        .where(where ?? sql`true`)
        .orderBy(desc(conversations.updated_at))
        .limit(limit)
        .offset(offset),
    ({ _total, ...r }) => ({ ...r, runCount: Number(r.runCount) }),
  );
}

/** 会话详情：元数据 + 全部运行（按时间正序）及步骤；软删除的会话仍可读。 */
export async function getSession(id: string, paging: PagingInput = {}): Promise<SessionDetail | null> {
  const [c] = await db
    .select({
      id: conversations.id,
      agentId: conversations.agent_id,
      agentName: agents.name,
      title: conversations.title,
      mode: conversations.mode,
      summary: conversations.summary,
      summarizedRounds: conversations.summarized_rounds,
      createdAt: conversations.created_at,
      updatedAt: conversations.updated_at,
    })
    .from(conversations)
    .innerJoin(agents, eq(agents.id, conversations.agent_id))
    .where(eq(conversations.id, id));
  if (!c) return null;
  const page: Page<Omit<SessionRun, "steps">> = await paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: runs.id,
          status: runs.status,
          mode: runs.mode,
          input: runs.input,
          finalOutput: runs.final_output,
          failureReason: runs.failure_reason,
          createdAt: runs.created_at,
          finishedAt: runs.finished_at,
          pendingApproval: runs.pending_approval,
          _total: totalField(),
        })
        .from(runs)
        .where(eq(runs.session_id, id))
        .orderBy(asc(runs.created_at))
        .limit(limit)
        .offset(offset),
    ({ _total, ...r }) => ({ ...r, pendingApproval: (r.pendingApproval ?? null) as PendingApprovalView | null }),
  );
  const runRows = page.items;
  if (runRows.length === 0) return { session: c, runs: { ...page, items: [] } };
  // 步骤一次取齐再按运行分组，避免逐条运行查库
  const stepRows = await db
    .select()
    .from(run_steps)
    .where(inArray(run_steps.run_id, runRows.map((r) => r.id)))
    .orderBy(asc(run_steps.seq));
  return {
    session: c,
    runs: { ...page, items: runRows.map((r) => ({
      ...r,
      pendingApproval: (r.pendingApproval ?? null) as PendingApprovalView | null,
      steps: stepRows
        .filter((s) => s.run_id === r.id)
        .map((s) => ({
          seq: s.seq,
          type: s.type as StepRecord["type"],
          startedAt: s.started_at,
          durationMs: s.duration_ms,
          tokens: (s.tokens ?? null) as Record<string, number> | null,
          model: s.model,
          input: s.input,
          output: s.output,
          error: s.error,
        })),
    })),
    },
  };
}

/** 软删除：只打标记，运行与步骤保留。返回 false = 不存在或已删除。 */
export async function deleteSession(id: string): Promise<boolean> {
  const rows = await db
    .update(conversations)
    .set({ deleted_at: new Date() })
    .where(and(eq(conversations.id, id), isNull(conversations.deleted_at)))
    .returning({ id: conversations.id });
  return rows.length > 0;
}
