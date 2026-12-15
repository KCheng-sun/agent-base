import { and, asc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { cipherFromEnv, judgeScore, type ModelClient } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { dataset_cases, evaluation_scores, evaluations, runs } from "@agent-base/db/schema";
import { resolveModelRef } from "./runner";

export interface ScanEvaluationsOpts {
  db: Db;
  cipher: ReturnType<typeof cipherFromEnv>;
  modelClient: ModelClient;
  now?: () => Date;
  random?: () => number;
}

const TERMINAL = new Set(["succeeded", "failed"]);

/**
 * 评审扫描：
 * 1) 离线评测（running）：待关联 runs 全部终态后逐例调用 judge 落分，置 completed。
 * 2) 在线评测（active）：按 finished_at 游标扫描该智能体新的顶层 api/chat 成功运行，按 sample_rate 抽样打分。
 */
export async function scanEvaluations(opts: ScanEvaluationsOpts): Promise<void> {
  const now = opts.now ?? (() => new Date());
  const random = opts.random ?? Math.random;

  await scanOffline(opts, now);
  await scanOnline(opts, random);
}

async function scanOffline(opts: ScanEvaluationsOpts, now: () => Date): Promise<void> {
  const runningEvals = await opts.db
    .select()
    .from(evaluations)
    .where(and(eq(evaluations.kind, "offline"), eq(evaluations.status, "running")));

  for (const ev of runningEvals) {
    const evalRuns = await opts.db
      .select({
        id: runs.id,
        status: runs.status,
        input: runs.input,
        finalOutput: runs.final_output,
        failureReason: runs.failure_reason,
        caseId: runs.dataset_case_id,
      })
      .from(runs)
      .where(eq(runs.evaluation_id, ev.id))
      .orderBy(asc(runs.created_at));

    if (evalRuns.some((r) => !TERMINAL.has(r.status))) continue;

    // 预取参考答案与 judge 模型引用
    const caseIds = evalRuns.map((r) => r.caseId).filter((id): id is string => id != null);
    const caseRows = caseIds.length
      ? await opts.db.select({ id: dataset_cases.id, expected: dataset_cases.expected }).from(dataset_cases).where(inArray(dataset_cases.id, caseIds))
      : [];
    const expectedByCase = new Map(caseRows.map((c) => [c.id, c.expected]));

    const judgeRef = (await resolveModelRef(opts.db, ev.judge_model_json, opts.cipher)).model;

    for (const r of evalRuns) {
      if (r.status === "failed") {
        await opts.db
          .insert(evaluation_scores)
          .values({
            evaluation_id: ev.id,
            run_id: r.id,
            dataset_case_id: r.caseId,
            score: null,
            reason: `运行失败：${r.failureReason ?? "unknown"}`,
          })
          .onConflictDoNothing();
        continue;
      }

      const judged = await judgeScore({
        modelClient: opts.modelClient,
        judge: judgeRef,
        rubric: ev.rubric,
        input: r.input,
        expected: r.caseId ? (expectedByCase.get(r.caseId) ?? null) : null,
        output: r.finalOutput ?? "",
      });

      await opts.db
        .insert(evaluation_scores)
        .values({
          evaluation_id: ev.id,
          run_id: r.id,
          dataset_case_id: r.caseId,
          score: judged.score,
          reason: judged.reason,
        })
        .onConflictDoNothing();
    }

    await opts.db
      .update(evaluations)
      .set({ status: "completed", finished_at: now() })
      .where(eq(evaluations.id, ev.id));
  }
}

async function scanOnline(opts: ScanEvaluationsOpts, random: () => number): Promise<void> {
  const activeEvals = await opts.db
    .select()
    .from(evaluations)
    .where(and(eq(evaluations.kind, "online"), eq(evaluations.status, "active")));

  for (const ev of activeEvals) {
    const rate = ev.sample_rate ?? 0;
    const conds = [
      eq(runs.agent_id, ev.agent_id),
      isNull(runs.parent_run_id),
      inArray(runs.mode, ["api", "chat"]),
      eq(runs.status, "succeeded"),
      isNotNull(runs.finished_at),
      gte(runs.created_at, ev.created_at),
    ];
    if (ev.last_scanned_at) {
      conds.push(sql`${runs.finished_at} > (select last_scanned_at from evaluations where id = ${ev.id}::uuid)`);
    }

    const candidates = await opts.db
      .select({
        id: runs.id,
        input: runs.input,
        finalOutput: runs.final_output,
        finishedAt: runs.finished_at,
      })
      .from(runs)
      .where(and(...conds))
      .orderBy(asc(runs.finished_at));

    if (candidates.length === 0) continue;

    let judgeRef: Awaited<ReturnType<typeof resolveModelRef>>["model"] | null = null;
    const scannedIds: string[] = [];

    for (const r of candidates) {
      scannedIds.push(r.id);
      if (random() >= rate) continue;
      if (!judgeRef) judgeRef = (await resolveModelRef(opts.db, ev.judge_model_json, opts.cipher)).model;
      const judged = await judgeScore({
        modelClient: opts.modelClient,
        judge: judgeRef,
        rubric: ev.rubric,
        input: r.input,
        output: r.finalOutput ?? "",
      });
      await opts.db
        .insert(evaluation_scores)
        .values({
          evaluation_id: ev.id,
          run_id: r.id,
          dataset_case_id: null,
          score: judged.score,
          reason: judged.reason,
        })
        .onConflictDoNothing();
    }

    // 用数据库自身 max(finished_at) 推进游标，保留 Postgres 微秒精度避免同批被重扫
    if (scannedIds.length > 0) {
      await opts.db
        .update(evaluations)
        .set({
          last_scanned_at: sql`(select max(finished_at) from runs where id in (${sql.join(scannedIds.map((id) => sql`${id}::uuid`), sql`, `)}))`,
        })
        .where(eq(evaluations.id, ev.id));
    }
  }
}
