import { and, asc, desc, eq, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { JudgeModelRef } from "@agent-base/db/schema";
import { agent_versions, agents, dataset_cases, datasets, evaluation_scores, evaluations, runs } from "@agent-base/db/schema";
import { normalizePaging, paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { db } from "./db";

export const judgeModelRefSchema = z.object({
  providerId: z.string().uuid(),
  model: z.string().min(1),
});

export const evaluationCreateSchema = z
  .object({
    kind: z.enum(["offline", "online"]),
    name: z.string().trim().min(1, "请填写评测名称").max(120),
    agentId: z.string().uuid(),
    versionId: z.string().uuid().optional(),
    datasetId: z.string().uuid().optional(),
    judge: judgeModelRefSchema,
    rubric: z.string().max(10_000).optional().default(""),
    sampleRate: z.number().min(0.01).max(1).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "offline") {
      if (!v.versionId) ctx.addIssue({ code: "custom", path: ["versionId"], message: "请选择要评测的版本" });
      if (!v.datasetId) ctx.addIssue({ code: "custom", path: ["datasetId"], message: "请选择用例集" });
    } else if (v.sampleRate === undefined) {
      ctx.addIssue({ code: "custom", path: ["sampleRate"], message: "请填写抽样比例" });
    }
  });

export type EvaluationCreateInput = z.input<typeof evaluationCreateSchema>;

export const evaluationUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  rubric: z.string().max(10_000).optional(),
  sampleRate: z.number().min(0.01).max(1).optional(),
  judge: judgeModelRefSchema.optional(),
});

export const onlineStatusSchema = z.enum(["active", "paused"]);

export type EvaluationStatus = "running" | "completed" | "active" | "paused";

export interface EvaluationListItem {
  id: string;
  name: string;
  kind: "offline" | "online";
  agentId: string;
  agentName: string;
  versionId: string | null;
  version: number | null;
  datasetId: string | null;
  datasetName: string | null;
  caseCount: number;
  sampleRate: number | null;
  rubric: string;
  judge: JudgeModelRef;
  status: EvaluationStatus;
  scoreMean: number | null;
  createdAt: Date;
  finishedAt: Date | null;
}

const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

const scoreMeanSub = sql<number | null>`(
  select avg(es.score)::float8 from evaluation_scores es
  where es.evaluation_id = ${evaluations.id} and es.score is not null
)`;

export function listEvaluations(paging: PagingInput = {}): Promise<Page<EvaluationListItem>> {
  return queryEvaluations(paging);
}

/** 单条（按 id）；与列表同构，供更新 / 报告 / 删除后回读。 */
export async function findEvaluation(id: string): Promise<EvaluationListItem | undefined> {
  return (await queryEvaluations({ pageSize: 1 }, eq(evaluations.id, id))).items[0];
}

async function queryEvaluations(paging: PagingInput, where?: SQL): Promise<Page<EvaluationListItem>> {
  const page = await paginate(
    paging,
    (limit, offset) =>
      db
        .select({
      id: evaluations.id,
      name: evaluations.name,
      kind: evaluations.kind,
      agentId: evaluations.agent_id,
      agentName: agents.name,
      datasetId: evaluations.dataset_id,
      datasetName: datasets.name,
      sampleRate: evaluations.sample_rate,
      rubric: evaluations.rubric,
      judge: evaluations.judge_model_json,
      status: evaluations.status,
      createdAt: evaluations.created_at,
      finishedAt: evaluations.finished_at,
      scoreMean: scoreMeanSub,
      versionId: evaluations.agent_version_id,
      version: agent_versions.version,
      _total: totalField(),
    })
    .from(evaluations)
    .innerJoin(agents, eq(agents.id, evaluations.agent_id))
    .leftJoin(agent_versions, eq(agent_versions.id, evaluations.agent_version_id))
    .leftJoin(datasets, eq(datasets.id, evaluations.dataset_id))
    .where(where ?? sql`true`)
    .orderBy(desc(evaluations.created_at))
    .limit(limit)
    .offset(offset),
    ({ _total, ...r }) => r,
  );
  const rows = page.items;
  const caseCounts = await db
    .select({ evaluationId: runs.evaluation_id, n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(runs)
    .where(sql`${runs.evaluation_id} is not null`)
    .groupBy(runs.evaluation_id);
  const countMap = new Map(caseCounts.map((c) => [c.evaluationId!, c.n]));
  return { ...page, items: rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind as "offline" | "online",
    agentId: r.agentId,
    agentName: r.agentName,
    versionId: r.versionId,
    version: r.version ?? null,
    datasetId: r.datasetId,
    datasetName: r.datasetName,
    caseCount: countMap.get(r.id) ?? 0,
    sampleRate: r.sampleRate,
    rubric: r.rubric,
    judge: r.judge,
    status: r.status as EvaluationStatus,
    scoreMean: r.scoreMean != null ? Number(r.scoreMean) : null,
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
  })) };
}

export async function getEvaluation(id: string) {
  const [row] = await db.select().from(evaluations).where(eq(evaluations.id, id));
  return row ?? null;
}

/** 评审参数，供 worker 评审扫描使用。 */
export async function getEvaluationJudge(id: string): Promise<{ judge: JudgeModelRef; rubric: string } | null> {
  const [row] = await db
    .select({ judge: evaluations.judge_model_json, rubric: evaluations.rubric })
    .from(evaluations)
    .where(eq(evaluations.id, id));
  return row ? { judge: row.judge, rubric: row.rubric } : null;
}

export async function createEvaluation(raw: EvaluationCreateInput): Promise<EvaluationListItem> {
  const input = evaluationCreateSchema.parse(raw);
  const status: EvaluationStatus = input.kind === "offline" ? "running" : "active";
  let id: string;
  try {
    id = await db.transaction(async (tx) => {
      const [ev] = await tx
        .insert(evaluations)
        .values({
          name: input.name,
          kind: input.kind,
          agent_id: input.agentId,
          agent_version_id: input.kind === "offline" ? input.versionId : null,
          dataset_id: input.kind === "offline" ? input.datasetId : null,
          judge_model_json: input.judge,
          rubric: input.rubric ?? "",
          sample_rate: input.kind === "online" ? input.sampleRate : null,
          status,
        })
        .returning({ id: evaluations.id });
      if (input.kind === "offline") {
        // 每个用例对应一条 evaluation 运行；策略取自被评版本的快照
        const [ver] = await tx
          .select({ policy: agent_versions.config })
          .from(agent_versions)
          .where(eq(agent_versions.id, input.versionId!));
        const policy = ((ver?.policy as { policy?: Record<string, unknown> } | null)?.policy ?? {}) as Record<string, unknown>;
        const cases = await tx
          .select({ id: dataset_cases.id, input: dataset_cases.input })
          .from(dataset_cases)
          .where(eq(dataset_cases.dataset_id, input.datasetId!))
          .orderBy(asc(dataset_cases.created_at));
        if (cases.length > 0) {
          await tx.insert(runs).values(
            cases.map((c) => ({
              agent_id: input.agentId,
              agent_version_id: input.versionId!,
              mode: "evaluation",
              status: "queued",
              policy,
              input: c.input,
              evaluation_id: ev!.id,
              dataset_case_id: c.id,
            })),
          );
        }
      }
      return ev!.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new Error("该智能体已有 active 的在线评审配置，请先暂停现有配置");
    throw e;
  }
  return (await findEvaluation(id))!;
}

/** 编辑评测（design D3）：都可改名；评分标准 / judge / 抽样率只对在线评测开放，离线评测已跑完，改了就对不上已存分数。 */
export async function updateEvaluation(
  id: string,
  input: z.infer<typeof evaluationUpdateSchema>,
): Promise<{ evaluation: EvaluationListItem } | { error: string } | undefined> {
  const current = await findEvaluation(id);
  if (!current) return undefined;
  const beyondName = input.rubric !== undefined || input.sampleRate !== undefined || input.judge !== undefined;
  if (current.kind === "offline" && beyondName) return { error: "离线评测已结束，只能改名" };
  const patch: Partial<typeof evaluations.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.rubric !== undefined) patch.rubric = input.rubric;
  if (input.sampleRate !== undefined) patch.sample_rate = input.sampleRate;
  if (input.judge !== undefined) patch.judge_model_json = input.judge;
  await db.update(evaluations).set(patch).where(eq(evaluations.id, id));
  return { evaluation: (await findEvaluation(id))! };
}

export async function setOnlineStatus(
  id: string,
  status: "active" | "paused",
): Promise<EvaluationListItem | undefined> {
  const [row] = await db
    .update(evaluations)
    .set({ status })
    .where(and(eq(evaluations.id, id), eq(evaluations.kind, "online")))
    .returning({ id: evaluations.id });
  if (!row) return undefined;
  return findEvaluation(row.id);
}

export interface EvaluationReportCase {
  caseId: string;
  runId: string;
  input: string;
  expected: string | null;
  output: string | null;
  runStatus: string;
  failureReason: string | null;
  score: number | null;
  reason: string;
  baselineScore: number | null;
  delta: number | null;
}

export interface EvaluationRecentScore {
  runId: string;
  input: string;
  output: string | null;
  score: number | null;
  reason: string;
  createdAt: Date;
}

export interface EvaluationReport {
  evaluation: EvaluationListItem;
  scoreSummary: { mean: number | null; scored: number; distribution: Record<1 | 2 | 3 | 4 | 5, number> };
  baseline: { evaluationId: string; name: string; version: number } | null;
  cases: Page<EvaluationReportCase>;
  recentScores: Page<EvaluationRecentScore>;
}

const emptyPage = (paging: PagingInput): Page<never> => ({ items: [], total: 0, ...normalizePaging(paging) });

async function scoreSummaryOf(evaluationId: string): Promise<EvaluationReport["scoreSummary"]> {
  const rows = await db.select({ score: evaluation_scores.score }).from(evaluation_scores).where(eq(evaluation_scores.evaluation_id, evaluationId));
  const scores = rows.map((r) => r.score).filter((s): s is number => s != null);
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const s of scores) distribution[s as 1 | 2 | 3 | 4 | 5]++;
  return {
    mean: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    scored: scores.length,
    distribution,
  };
}

/** 报告：均分 / 分布 / 逐用例；基线 = 同用例集、同智能体其他版本最近一次已完成评测。 */
export async function getEvaluationReport(id: string, paging: PagingInput = {}): Promise<EvaluationReport | null> {
  const item = await findEvaluation(id);
  if (!item) return null;
  // 汇总按全部评分行算，用例表 / 最近评分只取一页
  const scoreSummary = await scoreSummaryOf(id);

  if (item.kind === "online") {
    const recentScores = await paginate(
      paging,
      (limit, offset) =>
        db
          .select({
            runId: evaluation_scores.run_id,
            input: runs.input,
            output: runs.final_output,
            score: evaluation_scores.score,
            reason: evaluation_scores.reason,
            createdAt: evaluation_scores.created_at,
            _total: totalField(),
          })
          .from(evaluation_scores)
          .innerJoin(runs, eq(runs.id, evaluation_scores.run_id))
          .where(eq(evaluation_scores.evaluation_id, id))
          .orderBy(desc(evaluation_scores.created_at))
          .limit(limit)
          .offset(offset),
      ({ _total, ...r }) => r,
    );
    return {
      evaluation: item,
      scoreSummary,
      baseline: null,
      cases: emptyPage(paging),
      recentScores,
    };
  }

  const rows = await paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          caseId: dataset_cases.id,
          input: dataset_cases.input,
          expected: dataset_cases.expected,
          runId: runs.id,
          output: runs.final_output,
          runStatus: runs.status,
          failureReason: runs.failure_reason,
          score: evaluation_scores.score,
          reason: evaluation_scores.reason,
          caseCreatedAt: dataset_cases.created_at,
          _total: totalField(),
        })
        .from(runs)
        .innerJoin(dataset_cases, eq(dataset_cases.id, runs.dataset_case_id))
        .leftJoin(evaluation_scores, and(eq(evaluation_scores.run_id, runs.id), eq(evaluation_scores.evaluation_id, id)))
        .where(eq(runs.evaluation_id, id))
        .orderBy(asc(dataset_cases.created_at))
        .limit(limit)
        .offset(offset),
    ({ _total, ...r }) => r,
  );

  let baseline: EvaluationReport["baseline"] = null;
  let baselineScores = new Map<string, number | null>();
  if (item.kind === "offline" && item.datasetId) {
    const [base] = await db
      .select({ id: evaluations.id, name: evaluations.name, version: agent_versions.version })
      .from(evaluations)
      .innerJoin(agent_versions, eq(agent_versions.id, evaluations.agent_version_id))
      .where(
        and(
          eq(evaluations.dataset_id, item.datasetId),
          eq(evaluations.kind, "offline"),
          eq(evaluations.status, "completed"),
          ne(evaluations.id, id),
          ne(evaluations.agent_version_id, item.versionId!),
        ),
      )
      .orderBy(desc(evaluations.finished_at))
      .limit(1);
    if (base) {
      baseline = { evaluationId: base.id, name: base.name, version: base.version };
      const baseRows = await db
        .select({ caseId: runs.dataset_case_id, score: evaluation_scores.score })
        .from(evaluation_scores)
        .innerJoin(runs, eq(runs.id, evaluation_scores.run_id))
        .where(eq(evaluation_scores.evaluation_id, base.id));
      baselineScores = new Map(baseRows.map((b) => [b.caseId!, b.score]));
    }
  }

  return {
    evaluation: item,
    scoreSummary,
    baseline,
    recentScores: emptyPage(paging),
    cases: { ...rows, items: rows.items.map((r) => {
      const baselineScore = baselineScores.get(r.caseId) ?? null;
      return {
        caseId: r.caseId,
        runId: r.runId,
        input: r.input,
        expected: r.expected,
        output: r.output,
        runStatus: r.runStatus,
        failureReason: r.failureReason,
        score: r.score,
        // 未打分的失败运行在报告层直接给出原因，不依赖评审扫描是否已写入分数行
        reason: r.reason || (r.runStatus === "failed" ? `运行失败：${r.failureReason ?? "unknown"}` : ""),
        baselineScore,
        delta: r.score != null && baselineScore != null ? r.score - baselineScore : null,
      };
    }) },
  };
}
