import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  agent_versions,
  alert_events,
  alert_rules,
  conversations,
  dataset_cases,
  datasets,
  evaluations,
  evaluation_scores,
  runs,
  skills,
  tool_sources,
  tools,
} from "@agent-base/db/schema";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { GET as listSkillsRoute } from "../src/app/api/skills/route";
import { GET as listRunsRoute } from "../src/app/api/runs/route";
import { createAgent, listAgents, listVersions } from "../src/lib/server/agents";
import { listAlertEvents, listAlertRules } from "../src/lib/server/alerts";
import { createDataset, getDataset, listDatasets } from "../src/lib/server/datasets";
import { findEvaluation, getEvaluationReport, listEvaluations } from "../src/lib/server/evaluations";
import { createProvider, listProviders } from "../src/lib/server/model-providers";
import { listSources, listTools } from "../src/lib/server/tools";
import { getRun, listRuns } from "../src/lib/server/runs";
import { getSession, listSessions } from "../src/lib/server/sessions";
import { listSkills } from "../src/lib/server/skills";
import { db } from "../src/lib/server/db";
import { mustCookie, post, resetDb } from "./setup";

let cookie: string;
let providerId: string;
let agentId: string;

async function times(n: number, fn: (i: number) => Promise<unknown>) {
  for (let i = 0; i < n; i++) await fn(i);
}

async function seedRun(o: { sessionId?: string; parentId?: string } = {}): Promise<string> {
  const id = crypto.randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, token_usage, execution_ms, created_at, started_at, finished_at, session_id, parent_run_id)
        values (${id}::uuid, ${agentId}::uuid, 'api', 'succeeded', '{}'::jsonb, 'hi', 'ok', '{}'::jsonb, 100, now(), now(), now(), ${o.sessionId ?? null}::uuid, ${o.parentId ?? null}::uuid)`,
  );
  return id;
}

beforeAll(async () => {
  await resetDb();
  await setup(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await login(post({ email: "admin@example.com", password: "admin-password" })));
  providerId = (await createProvider({ name: "p", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", models: [{ id: "m", contextWindow: 1000 }] })).id;
  const created = await createAgent({ name: "a", providerId, model: "m" });
  if ("error" in created) throw new Error(created.error);
  agentId = created.id;
});

beforeEach(async () => {
  await db.delete(alert_events);
  await db.delete(alert_rules);
  await db.delete(evaluation_scores);
  await db.delete(evaluations);
  await db.delete(agent_versions);
  await db.delete(conversations);
  await db.delete(runs);
  await db.delete(dataset_cases);
  await db.delete(datasets);
  await db.delete(tools);
  await db.delete(tool_sources);
  await db.delete(skills);
});

describe("列表分页", () => {
  it("简单列表：21 条 → 第 1 页 20 条 / 第 2 页 1 条，total 21", async () => {
    await times(21, (i) => db.insert(skills).values({ name: `s-${String(i).padStart(2, "0")}`, body: "b" }));
    const p1 = await listSkills();
    expect(p1).toMatchObject({ page: 1, pageSize: 20, total: 21 });
    expect(p1.items).toHaveLength(20);
    expect((await listSkills({ page: 2 })).items.map((s) => s.name)).toEqual(["s-20"]);
    expect((await listSkills({ page: 9 })).total).toBe(21);
  });

  it("其它列表函数都带回 total 与一页 items", async () => {
    await times(21, (i) => db.insert(tools).values({ kind: "http", name: `t-${i}`, input_schema: {} }));
    await times(21, (i) => db.insert(tool_sources).values({ kind: "mcp-http", name: `src-${i}`, url: "http://127.0.0.1:9/mcp" }));
    await times(21, (i) => createProvider({ name: `p-${i}`, type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", models: [{ id: "m", contextWindow: 1000 }] }));
    await times(21, (i) => createAgent({ name: `a-${i}`, providerId, model: "m" }));
    await times(21, (i) => createDataset({ name: `d-${i}`, description: "" }));
    await times(21, (i) => db.insert(evaluations).values({ name: `e-${i}`, kind: "online", agent_id: agentId, judge_model_json: { providerId, model: "m" }, status: "paused" }));
    await times(21, (i) => db.insert(alert_rules).values({ name: `r-${i}`, metric: "error_rate", threshold: 0.5, webhook_kind: "slack", webhook_url: "http://127.0.0.1:9/hook" }));
    const rules = await db.select({ id: alert_rules.id }).from(alert_rules).limit(21);
    await times(21, (i) => db.insert(alert_events).values({ rule_id: rules[i]!.id, metric_value: 0.6, threshold: 0.5, window_minutes: 60, notified: true }));

    const results = await Promise.all([
      listTools(), listSources(), listProviders(), listAgents(), listDatasets(), listEvaluations(), listAlertRules(), listAlertEvents(),
    ]);
    for (const r of results) expect(r.items).toHaveLength(20);
    // 供应商 / 智能体各多一条 beforeAll 造的基础行
    expect(results.map((r) => r.total)).toEqual([21, 21, 22, 22, 21, 21, 21, 21]);
    expect((await listAgents({ pageSize: 3 })).items.map((a) => a.name)).toEqual(["a", "a-0", "a-1"]);
  });

  it("HTTP：不合法的分页参数 400；响应带 pagination", async () => {
    await times(21, (i) => db.insert(skills).values({ name: `s-${i}`, body: "b" }));
    const ok = await listSkillsRoute(new Request("http://localhost/api/skills?page=2", { headers: { cookie } }));
    const body = await ok.json();
    expect(ok.status).toBe(200);
    expect(body.skills).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 2, pageSize: 20, total: 21, totalPages: 2 });
    expect((await listSkillsRoute(new Request("http://localhost/api/skills?page=0", { headers: { cookie } }))).status).toBe(400);
    expect((await listSkillsRoute(new Request("http://localhost/api/skills?pageSize=500", { headers: { cookie } }))).status).toBe(400);
    expect((await listSkillsRoute(new Request("http://localhost/api/skills?pageSize=100", { headers: { cookie } }))).status).toBe(200);
  });

  it("会话：列表分页；回放按 runPage 分页且步骤只取本页", async () => {
    const [conv] = await db.insert(conversations).values({ id: crypto.randomUUID(), agent_id: agentId, title: "c1", mode: "chat" }).returning();
    const runIds: string[] = [];
    await times(25, async () => runIds.push(await seedRun({ sessionId: conv!.id })));
    await db.execute(sql`insert into run_steps (run_id, seq, type, started_at, duration_ms) values (${runIds[0]}::uuid, 1, 'model_call', now(), 1)`);
    expect(await listSessions()).toMatchObject({ total: 1, page: 1 });
    const page1 = await getSession(conv!.id);
    expect(page1!.runs).toMatchObject({ total: 25, page: 1, pageSize: 20 });
    expect(page1!.runs.items).toHaveLength(20);
    expect(page1!.runs.items[0]).toMatchObject({ id: runIds[0], steps: [{ seq: 1 }] });
    const page2 = await getSession(conv!.id, { page: 2 });
    expect(page2!.runs.items).toHaveLength(5);
    expect(page2!.runs.items.every((r) => r.steps.length === 0)).toBe(true);
    const [conv2] = await db.insert(conversations).values({ id: crypto.randomUUID(), agent_id: agentId, title: "c2", mode: "chat" }).returning();
    await seedRun({ sessionId: conv2!.id });
    expect((await listSessions({}, { page: 2, pageSize: 1 })).items.map((s) => s.title)).toEqual(["c1"]);
  });

  it("版本：22 个版本 → 两页", async () => {
    await times(22, (i) => db.insert(agent_versions).values({ agent_id: agentId, version: i + 1, config: {} }));
    const p1 = await listVersions(agentId);
    expect(p1).toMatchObject({ total: 22, page: 1 });
    expect(p1.items.map((v) => v.version)[0]).toBe(1);
    expect((await listVersions(agentId, { page: 2 })).items.map((v) => v.version)).toEqual([21, 22]);
    expect(await listVersions(crypto.randomUUID())).toMatchObject({ items: [], total: 0 });
  });

  it("用例集：用例表分页，caseCount 按全部用例", async () => {
    const ds = await createDataset({ name: "d", description: "" });
    await times(21, (i) => db.insert(dataset_cases).values({ dataset_id: ds.id, input: `in-${i}`, expected: "ok" }));
    const p1 = await getDataset(ds.id);
    expect(p1!.caseCount).toBe(21);
    expect(p1!.cases).toMatchObject({ total: 21, page: 1 });
    expect(p1!.cases.items).toHaveLength(20);
    expect((await getDataset(ds.id, { page: 2 }))!.cases.items.map((c) => c.input)).toEqual(["in-20"]);
  });

  it("运行：60 条取第 1 页 20 条，指标按全部 60 条；按父运行筛选；详情子运行只带第一页", async () => {
    await times(60, () => seedRun());
    const page1 = await listRuns({}, { pageSize: 20 });
    expect(page1.items).toHaveLength(20);
    expect(page1.total).toBe(60);
    const [row] = await db.select({ id: runs.id }).from(runs).limit(1);
    await db.execute(sql`update runs set status = 'failed' where id = ${row!.id}::uuid`);
    const again = await listRuns({});
    expect(again.total).toBe(60);
    expect(again.metrics.successRate).toBeCloseTo(59 / 60, 5);

    const parentId = await seedRun();
    await times(25, () => seedRun({ parentId }));
    const children = await listRuns({ parentRunId: parentId });
    expect(children.total).toBe(25);
    expect((await getRun(parentId))!.run.childRuns).toMatchObject({ total: 25, page: 1 });
    expect((await getRun(parentId))!.run.childRuns.items).toHaveLength(20);
    const res = await listRunsRoute(new Request(`http://localhost/api/runs?parent=${parentId}&pageSize=5`, { headers: { cookie } }));
    expect(await res.json()).toMatchObject({ pagination: { page: 1, pageSize: 5, total: 25, totalPages: 5 } });
  });

  it("评测报告：用例表分页，汇总按全部评分行", async () => {
    const ds = await createDataset({ name: "d", description: "" });
    const [ev] = await db.insert(evaluations).values({ name: "e", kind: "offline", agent_id: agentId, judge_model_json: { providerId, model: "m" }, status: "completed", dataset_id: ds.id, agent_version_id: null }).returning();
    const cases = await db.select({ id: dataset_cases.id }).from(dataset_cases).limit(0);
    await times(22, async (i) => {
      const [c] = await db.insert(dataset_cases).values({ dataset_id: ds.id, input: `in-${i}`, expected: "ok" }).returning();
      cases.push(c!);
      const runId = crypto.randomUUID();
      await db.execute(
        sql`insert into runs (id, agent_id, mode, status, policy, input, final_output, token_usage, execution_ms, created_at, started_at, finished_at, evaluation_id, dataset_case_id)
            values (${runId}::uuid, ${agentId}::uuid, 'evaluation', 'succeeded', '{}'::jsonb, 'in', 'ok', '{}'::jsonb, 1, now(), now(), now(), ${ev!.id}::uuid, ${c!.id}::uuid)`,
      );
      await db.insert(evaluation_scores).values({ run_id: runId, evaluation_id: ev!.id, score: i < 2 ? 3 : 5, reason: "r" });
    });
    const report = (await getEvaluationReport(ev!.id))!;
    expect(report.cases).toMatchObject({ total: 22, page: 1 });
    expect(report.cases.items).toHaveLength(20);
    expect(report.scoreSummary).toMatchObject({ scored: 22, mean: (2 * 3 + 20 * 5) / 22 });
    expect((await getEvaluationReport(ev!.id, { page: 2 }))!.cases.items).toHaveLength(2);
    expect((await findEvaluation(ev!.id))!.caseCount).toBe(22);
  });
});
