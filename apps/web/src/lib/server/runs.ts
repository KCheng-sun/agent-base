import { and, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { agents, runs } from "@agent-base/db/schema";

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
  from?: Date;
  to?: Date;
}

const conditions = (filter: RunFilter, opts: { forceApi?: boolean } = {}): SQL | undefined => {
  const list: Array<SQL> = [];
  if (opts.forceApi) list.push(eq(runs.mode, "api"));
  else if (filter.mode) list.push(eq(runs.mode, filter.mode));
  if (filter.agentId) list.push(eq(runs.agent_id, filter.agentId));
  if (filter.status) list.push(eq(runs.status, filter.status));
  if (filter.from) list.push(gte(runs.created_at, filter.from));
  if (filter.to) list.push(lte(runs.created_at, filter.to));
  return list.length > 0 ? and(...list) : undefined;
};

/** 指标聚合（postgres percentile_cont 专有语法）：只统计 mode=api；时间/智能体过滤生效，status 与 mode 筛选不影响口径。 */
async function computeMetrics(filter: RunFilter): Promise<RunMetrics> {
  const where = conditions(filter, { forceApi: true });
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
