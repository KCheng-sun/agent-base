import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "./client";
import { runs } from "./schema";

export interface RunMetricsFilter {
  agentId?: string;
  sessionId?: string;
  from?: Date;
  to?: Date;
}

export interface RunMetricsResult {
  terminalCount: number;
  successRate: number | null;
  errorRate: number | null;
  avgSteps: number | null;
  avgTokens: number | null;
  p95Ms: number | null;
  avgJudgeScore: number | null;
  judgeCount: number;
}

/**
 * 共享指标口径（运行列表与告警扫描共用）：
 * 仅统计顶层（parent_run_id IS NULL）且 mode 为 api 或 chat 的正式运行。
 */
export async function computeRunMetrics(db: Db, filter: RunMetricsFilter): Promise<RunMetricsResult> {
  const conds: SQL[] = [isNull(runs.parent_run_id), inArray(runs.mode, ["api", "chat"])];
  if (filter.agentId) conds.push(eq(runs.agent_id, filter.agentId));
  if (filter.sessionId) conds.push(eq(runs.session_id, filter.sessionId));
  if (filter.from) conds.push(gte(runs.created_at, filter.from));
  if (filter.to) conds.push(lte(runs.created_at, filter.to));
  const where = and(...conds);

  const query = sql`
    with scoped as (
      select id, status, execution_ms, token_usage
      from runs
      where ${where}
    )
    select
      count(*) filter (where status = 'succeeded') as succeeded,
      count(*) filter (where status = 'failed') as failed,
      avg((select count(*) from run_steps s where s.run_id = scoped.id)) as avg_steps,
      avg((scoped.token_usage ->> 'totalTokens')::numeric) as avg_tokens,
      percentile_cont(0.95) within group (order by scoped.execution_ms) as p95_ms,
      (select avg(es.score)::numeric from evaluation_scores es join scoped sc on sc.id = es.run_id where es.score is not null) as avg_judge_score,
      (select count(*) from evaluation_scores es join scoped sc on sc.id = es.run_id where es.score is not null) as judge_count
    from scoped
  `;

  const res = (await db.execute(query)) as unknown as {
    rows: Array<{
      succeeded: string;
      failed: string;
      avg_steps: string | null;
      avg_tokens: string | null;
      p95_ms: string | null;
      avg_judge_score: string | null;
      judge_count: string | null;
    }>;
  };
  const r = res.rows[0];
  const succeeded = Number(r?.succeeded ?? 0);
  const failed = Number(r?.failed ?? 0);
  const terminalCount = succeeded + failed;
  const judgeCount = Number(r?.judge_count ?? 0);
  return {
    terminalCount,
    successRate: terminalCount > 0 ? succeeded / terminalCount : null,
    errorRate: terminalCount > 0 ? failed / terminalCount : null,
    avgSteps: r?.avg_steps != null ? Number(r.avg_steps) : null,
    avgTokens: r?.avg_tokens != null ? Number(r.avg_tokens) : null,
    p95Ms: r?.p95_ms != null ? Number(r.p95_ms) : null,
    avgJudgeScore: r?.avg_judge_score != null ? Number(r.avg_judge_score) : null,
    judgeCount,
  };
}
