import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { agent_versions, evaluation_scores, evaluations, run_steps, runs } from "@agent-base/db/schema";
import { mustCookie, patch, post, resetDb } from "./setup";
import { createAgent, publishAgent, type AgentView } from "../src/lib/server/agents";
import { createDataset, createDatasetCase } from "../src/lib/server/datasets";
import {
  createEvaluation,
  findEvaluation,
  getEvaluationReport,
  listEvaluations,
  setOnlineStatus,
} from "../src/lib/server/evaluations";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { PATCH as patchRoute } from "../src/app/api/evaluations/[id]/route";

const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null };
let cookie: string;

async function seedAgent(name: string): Promise<AgentView> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${"p-" + randomUUID().slice(0, 8)}, 'openai-compatible', 'http://stub/v1', 'enc', '[]'::jsonb)`,
  );
  return (await createAgent({
    name,
    description: "",
    systemPrompt: "你是退款专员。",
    providerId,
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: POLICY,
    toolIds: [],
    skillIds: [],
  })) as AgentView;
}

const JUDGE = { providerId: randomUUID(), model: "judge" };

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table evaluation_scores, evaluations, run_steps, runs, agent_versions, agents, datasets, dataset_cases restart identity cascade`);
});

describe("离线评测", () => {
  it("发起评测：为每个用例创建 mode=evaluation 的排队运行，评测状态 running", async () => {
    const agent = await seedAgent("A");
    await publishAgent(agent.id);
    const ds = await createDataset({ name: "退款", description: "" });
    for (const q of ["q1", "q2", "q3", "q4", "q5"]) await createDatasetCase(ds.id, { input: q });

    const eval_ = await createEvaluation({
      kind: "offline",
      name: "v1 基线",
      agentId: agent.id,
      versionId: (await listVersionsOf(agent.id))[0]!.id,
      datasetId: ds.id,
      judge: JUDGE,
      rubric: "严格",
    });

    expect(eval_.status).toBe("running");
    const evalRuns = await db.select().from(runs).where(eq(runs.evaluation_id, eval_.id));
    expect(evalRuns).toHaveLength(5);
    for (const r of evalRuns) {
      expect(r.mode).toBe("evaluation");
      expect(r.status).toBe("queued");
      expect(r.agent_version_id).toBe((await listVersionsOf(agent.id))[0]!.id);
      expect(r.dataset_case_id).toBeDefined();
    }
    expect((await listEvaluations()).items.map((e) => e.name)).toEqual(["v1 基线"]);
  });

  it("报告：均分、分布、逐用例对比上一版本，含失败运行与无法解析的评审", async () => {
    const agent = await seedAgent("B");
    await publishAgent(agent.id);
    const v1 = (await listVersionsOf(agent.id))[0]!;
    await db.execute(sql`update agents set system_prompt = 'v2' where id = ${agent.id}::uuid`);
    await publishAgent(agent.id);
    const v2 = (await listVersionsOf(agent.id))[1]!;

    const ds = await createDataset({ name: "ds", description: "" });
    const c1 = await createDatasetCase(ds.id, { input: "q1", expected: "a1" });
    const c2 = await createDatasetCase(ds.id, { input: "q2" });
    const c3 = await createDatasetCase(ds.id, { input: "q3" });
    const c4 = await createDatasetCase(ds.id, { input: "q4" });

    const e1 = await createEvaluation({ kind: "offline", name: "e-v1", agentId: agent.id, versionId: v1.id, datasetId: ds.id, judge: JUDGE });
    const e2 = await createEvaluation({ kind: "offline", name: "e-v2", agentId: agent.id, versionId: v2.id, datasetId: ds.id, judge: JUDGE });

    // 给两次评测各补 4 条运行并打分
    for (const [ev, scores] of [[e1, [3, 4, 2, 5]], [e2, [5, null, 4, 4]]] as const) {
      const evalRuns = await db.select().from(runs).where(eq(runs.evaluation_id, ev.id));
      for (const [i, r] of evalRuns.entries()) {
        await db.execute(
          sql`update runs set status = ${i === 1 && ev.id === e2.id ? "failed" : "succeeded"}, final_output = ${"out-" + i}, failure_reason = ${i === 1 && ev.id === e2.id ? "timeout" : null} where id = ${r.id}::uuid`,
        );
        const s = scores[i]!;
        if (s !== null) {
          await db.insert(evaluation_scores).values({ evaluation_id: ev.id, run_id: r.id, dataset_case_id: r.dataset_case_id, score: s, reason: "r" + s });
        }
      }
      await db.execute(sql`update evaluations set status = 'completed', finished_at = now() where id = ${ev.id}::uuid`);
    }

    const report = (await getEvaluationReport(e2.id))!;
    expect(report.scoreSummary.mean).toBeCloseTo((5 + 4 + 4) / 3);
    expect(report.scoreSummary.distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 });
    expect(report.baseline).toEqual({ evaluationId: e1.id, name: "e-v1", version: 1 });
    // 逐用例核对（按用例创建顺序）
    expect(report.cases.items.map((c) => c.caseId)).toEqual([c1.id, c2.id, c3.id, c4.id]);
    // 每条用例带所属运行 id（报告页「查看运行」链接依赖它）
    const e2Runs = await db.select({ id: runs.id, caseId: runs.dataset_case_id }).from(runs).where(eq(runs.evaluation_id, e2.id));
    for (const c of report.cases.items) expect(c.runId).toBe(e2Runs.find((r) => r.caseId === c.caseId)!.id);
    const byCase = new Map(report.cases.items.map((c) => [c.caseId, c]));
    expect(byCase.get(c1.id)).toMatchObject({ score: 5, baselineScore: 3, delta: 2, output: "out-0", reason: "r5" });
    expect(byCase.get(c2.id)).toMatchObject({ score: null, baselineScore: 4, delta: null, reason: "运行失败：timeout" });
    expect(byCase.get(c3.id)).toMatchObject({ score: 4, baselineScore: 2, delta: 2 });
    expect(byCase.get(c4.id)).toMatchObject({ score: 4, baselineScore: 5, delta: -1 });
    expect(c3.id).toBeDefined();
  });

  it("没有可比版本时报告不出现对比列；运行失败用例分数为空并带原因", async () => {
    const agent = await seedAgent("C");
    await publishAgent(agent.id);
    const v1 = (await listVersionsOf(agent.id))[0]!;
    const ds = await createDataset({ name: "ds", description: "" });
    await createDatasetCase(ds.id, { input: "q1" });
    await createDatasetCase(ds.id, { input: "q2" });
    const ev = await createEvaluation({ kind: "offline", name: "solo", agentId: agent.id, versionId: v1.id, datasetId: ds.id, judge: JUDGE });
    const evalRuns = await db.select().from(runs).where(eq(runs.evaluation_id, ev.id));
    for (const [i, r] of evalRuns.entries()) {
      await db.execute(
        sql`update runs set status = ${i === 0 ? "succeeded" : "failed"}, final_output = ${i === 0 ? "ok" : null}, failure_reason = ${i === 0 ? null : "model_error"} where id = ${r.id}::uuid`,
      );
    }
    await db.execute(sql`update evaluations set status = 'completed', finished_at = now() where id = ${ev.id}::uuid`);
    const report = (await getEvaluationReport(ev.id))!;
    expect(report.baseline).toBeNull();
    const failed = report.cases.items.find((c) => c.reason.startsWith("运行失败"))!;
    expect(failed.score).toBeNull();
    expect(failed.reason).toBe("运行失败：model_error");
  });

  it("在线评审配置：同智能体只允许一条 active，暂停后可再建", async () => {
    const agent = await seedAgent("D");
    const first = await createEvaluation({ kind: "online", name: "在线", agentId: agent.id, judge: JUDGE, sampleRate: 0.5 });
    expect(first.status).toBe("active");
    await expect(
      createEvaluation({ kind: "online", name: "第二条", agentId: agent.id, judge: JUDGE, sampleRate: 0.3 }),
    ).rejects.toThrow(/先暂停|active/i);
    await setOnlineStatus(first.id, "paused");
    const second = await createEvaluation({ kind: "online", name: "第二条", agentId: agent.id, judge: JUDGE, sampleRate: 0.3 });
    expect(second.status).toBe("active");
  });
});

describe("编辑评测", () => {
  const patchEval = (id: string, body: unknown) => patchRoute(patch(body, cookie), { params: Promise.resolve({ id }) });

  it("在线评测可改名称 / 评分标准 / judge / 抽样率，回读到新值", async () => {
    const agent = await seedAgent("E");
    const ev = await createEvaluation({ kind: "online", name: "在线", agentId: agent.id, judge: JUDGE, sampleRate: 0.2, rubric: "旧标准" });
    const judge = { providerId: randomUUID(), model: "judge-2" };
    const res = await patchEval(ev.id, { name: "在线-改", rubric: "回答必须引用条款", sampleRate: 0.5, judge });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { evaluation: unknown }).evaluation).toMatchObject({ name: "在线-改", rubric: "回答必须引用条款", sampleRate: 0.5, judge });
    expect(await findEvaluation(ev.id)).toMatchObject({ name: "在线-改", rubric: "回答必须引用条款", sampleRate: 0.5, judge });
  });

  it("离线评测改名称以外的字段返回 409「离线评测已结束，只能改名」，配置不变；只改名可以", async () => {
    const agent = await seedAgent("F");
    await publishAgent(agent.id);
    const ds = await createDataset({ name: "退款", description: "" });
    await createDatasetCase(ds.id, { input: "q1" });
    const { id: versionId } = (await listVersionsOf(agent.id))[0]!;
    const ev = await createEvaluation({ kind: "offline", name: "离线", agentId: agent.id, versionId, datasetId: ds.id, judge: JUDGE, rubric: "标准" });
    const conflict = await patchEval(ev.id, { judge: { providerId: randomUUID(), model: "judge-2" }, rubric: "新标准" });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe("离线评测已结束，只能改名");
    expect(await findEvaluation(ev.id)).toMatchObject({ name: "离线", rubric: "标准", judge: JUDGE });
    const renamed = await patchEval(ev.id, { name: "离线-改" });
    expect(renamed.status).toBe(200);
    expect(await findEvaluation(ev.id)).toMatchObject({ name: "离线-改", rubric: "标准", judge: JUDGE });
  });
});

async function listVersionsOf(agentId: string) {
  const rows = await db.select().from(agent_versions).where(eq(agent_versions.agent_id, agentId)).orderBy(agent_versions.version);
  return rows.map((r) => ({ id: r.id, version: r.version }));
}
