import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCipher, DEFAULT_JUDGE_RUBRIC, JUDGE_PROMPT_MARKER } from "@agent-base/core";
import { createDb, migrate } from "@agent-base/db";
import { TEST_DATABASE_URL } from "./setup";
import { scanEvaluations } from "../src/eval-scanner";
import { FakeModelClient, turn } from "../../../packages/core/tests/fixtures.ts";


const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");

let providerId: string;
let agentId: string;
let versionId: string;
let judgeProviderId: string;

async function seedBase() {
  await db.execute(
    sql`insert into model_providers (name, type, base_url, api_key_enc, models) values ('stub', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  providerId = ((await db.execute(sql`select id from model_providers where name = 'stub'`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
  await db.execute(
    sql`insert into model_providers (name, type, base_url, api_key_enc, models) values ('judge-p', 'openai-compatible', 'http://judge/v1', ${cipher.encrypt("sk-judge")}, '[{"id": "judge", "contextWindow": 64000}]'::jsonb)`,
  );
  judgeProviderId = ((await db.execute(sql`select id from model_providers where name = 'judge-p'`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
  agentId = randomUUID();
  const policy = { maxSteps: 5, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 1, tokenBudget: null };
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, 'A', ${providerId}::uuid, 'chat', ${JSON.stringify(policy)}::jsonb)`,
  );
  versionId = randomUUID();
  const config = { systemPrompt: "p", model: { providerId, model: "chat" }, fallbackModel: null, policy, tools: [], skills: [] };
  await db.execute(
    sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
  );
}

async function insertRun(values: { mode?: string; status?: string; input?: string; output?: string | null; failure?: string | null; evaluationId?: string | null; caseId?: string | null; finishedOffsetMs?: number; createdAt?: Date }) {
  const id = randomUUID();
  await db.execute(
    sql`insert into runs (id, agent_id, agent_version_id, mode, status, policy, input, final_output, failure_reason, evaluation_id, dataset_case_id, created_at, finished_at)
        values (${id}::uuid, ${agentId}::uuid, ${versionId}::uuid, ${values.mode ?? "evaluation"}, ${values.status ?? "succeeded"}, '{}'::jsonb, ${values.input ?? "q"}, ${values.output ?? "a"}, ${values.failure ?? null}, ${values.evaluationId ?? null}::uuid, ${values.caseId ?? null}::uuid, ${values.createdAt ?? new Date()}, case when ${values.status ?? "succeeded"} in ('succeeded','failed') then now() - make_interval(secs => ${(values.finishedOffsetMs ?? 0) / 1000}) else null end)`,
  );
  return id;
}

async function insertEval(values: { kind: "offline" | "online"; status: string; sampleRate?: number; datasetId?: string | null; createdAt?: Date; lastScannedAt?: Date | null }) {
  const id = randomUUID();
  await db.execute(
    sql`insert into evaluations (id, name, kind, agent_id, agent_version_id, dataset_id, judge_model_json, rubric, sample_rate, status, created_at, last_scanned_at)
        values (${id}::uuid, ${"e-" + id.slice(0, 6)}, ${values.kind}, ${agentId}::uuid, ${values.kind === "offline" ? versionId : null}::uuid, ${values.datasetId ?? null}::uuid, ${JSON.stringify({ providerId: judgeProviderId, model: "judge" })}::jsonb, 'r', ${values.sampleRate ?? null}, ${values.status}, ${values.createdAt ?? new Date()}, ${values.lastScannedAt ?? null})`,
  );
  return id;
}

const judgeTurns = (n: number, score = 4) =>
  Array.from({ length: n }, () => turn({ content: JSON.stringify({ score, reason: "ok" }) }));

describe("评审扫描器", () => {
  beforeAll(async () => {
    await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table evaluation_scores, evaluations, run_steps, runs, agent_versions, agents, dataset_cases, datasets, model_providers restart identity cascade`);
    await seedBase();
  });

  it("离线评测：全部运行终态后逐例打分并置 completed；judge 收到评分标准与用例", async () => {
    const dsId = randomUUID();
    await db.execute(sql`insert into datasets (id, name) values (${dsId}::uuid, 'ds')`);
    const caseIds = [randomUUID(), randomUUID()];
    for (const c of caseIds) await db.execute(sql`insert into dataset_cases (id, dataset_id, input, expected) values (${c}::uuid, ${dsId}::uuid, ${"input-" + c.slice(0, 4)}, 'ref')`);

    const evalId = await insertEval({ kind: "offline", status: "running", datasetId: dsId });
    await insertRun({ evaluationId: evalId, caseId: caseIds[0]!, input: "input-" + caseIds[0]!.slice(0, 4), output: "out-1" });
    const runningId = await insertRun({ evaluationId: evalId, caseId: caseIds[1]!, input: "input-" + caseIds[1]!.slice(0, 4), status: "running", output: null });

    const client = new FakeModelClient(judgeTurns(1));
    // 还有运行未终态：不评分
    await scanEvaluations({ db, cipher, modelClient: client, now: () => new Date() });
    expect(client.calls).toHaveLength(0);
    expect(((await db.execute(sql`select status from evaluations where id = ${evalId}::uuid`)) as unknown as { rows: Array<{ status: string }> }).rows[0]!.status).toBe("running");

    await db.execute(sql`update runs set status = 'succeeded', final_output = 'out-2', finished_at = now() where id = ${runningId}::uuid`);
    const client2 = new FakeModelClient(judgeTurns(2));
    await scanEvaluations({ db, cipher, modelClient: client2, now: () => new Date() });
    expect(client2.calls).toHaveLength(2);
    const call = client2.calls[0]!;
    const userMsg = call.messages[1] as { content: string };
    expect(userMsg.content).toContain("input-" + caseIds[0]!.slice(0, 4));
    expect(userMsg.content).toContain("out-1");
    expect(userMsg.content).toContain("ref");
    expect((call.messages[0] as { content: string }).content).toContain(JUDGE_PROMPT_MARKER);
    const scores = (await db.execute(sql`select score, reason from evaluation_scores where evaluation_id = ${evalId}::uuid order by score`)) as unknown as { rows: Array<{ score: number; reason: string }> };
    expect(scores.rows).toEqual([{ score: 4, reason: "ok" }, { score: 4, reason: "ok" }]);
    expect(((await db.execute(sql`select status from evaluations where id = ${evalId}::uuid`)) as unknown as { rows: Array<{ status: string }> }).rows[0]!.status).toBe("completed");
    // 幂等：再扫一次不再调用 judge
    const client3 = new FakeModelClient([]);
    await scanEvaluations({ db, cipher, modelClient: client3, now: () => new Date() });
    expect(client3.calls).toHaveLength(0);
  });

  it("离线评测：失败运行记 null 分与原因；judge 两次非法输出降级", async () => {
    const dsId = randomUUID();
    await db.execute(sql`insert into datasets (id, name) values (${dsId}::uuid, 'ds')`);
    const caseIds = [randomUUID(), randomUUID()];
    for (const c of caseIds) await db.execute(sql`insert into dataset_cases (id, dataset_id, input) values (${c}::uuid, ${dsId}::uuid, 'q')`);
    const evalId = await insertEval({ kind: "offline", status: "running", datasetId: dsId });
    await insertRun({ evaluationId: evalId, caseId: caseIds[0]!, status: "failed", output: null, failure: "timeout" });
    await insertRun({ evaluationId: evalId, caseId: caseIds[1]!, output: "out" });

    const client = new FakeModelClient([turn({ content: "bad" }), turn({ content: "still bad" })]);
    await scanEvaluations({ db, cipher, modelClient: client, now: () => new Date() });
    const scores = (await db.execute(sql`select score, reason from evaluation_scores where evaluation_id = ${evalId}::uuid order by reason`)) as unknown as { rows: Array<{ score: number | null; reason: string }> };
    expect(scores.rows).toEqual([
      { score: null, reason: "评审输出无法解析" },
      { score: null, reason: "运行失败：timeout" },
    ]);
    expect(((await db.execute(sql`select status from evaluations where id = ${evalId}::uuid`)) as unknown as { rows: Array<{ status: string }> }).rows[0]!.status).toBe("completed");
  });

  it("在线评审：按比例抽样成功运行，按 finished_at 游标推进且幂等；暂停后不打分", async () => {
    const evalId = await insertEval({ kind: "online", status: "active", sampleRate: 1 });
    // 配置创建之前的生产运行不参与
    await insertRun({ mode: "api", status: "succeeded", input: "before", createdAt: new Date(Date.now() - 10 * 60_000), finishedOffsetMs: 9 * 60_000 });
    await db.execute(sql`update evaluations set created_at = now() - interval '5 minutes' where id = ${evalId}::uuid`);

    const a = await insertRun({ mode: "api", status: "succeeded", input: "a", finishedOffsetMs: 240_000 });
    const b = await insertRun({ mode: "chat", status: "succeeded", input: "b", finishedOffsetMs: 230_000 });
    await insertRun({ mode: "api", status: "failed", input: "f", finishedOffsetMs: 220_000 }); // 非成功不抽
    placeholderRunId = await insertRun({ mode: "api", status: "succeeded", input: "sub", finishedOffsetMs: 210_000 });
    await db.execute(sql`update runs set parent_run_id = ${a}::uuid where id = ${placeholderRunId}::uuid`); // 子运行不参与抽样

    const client = new FakeModelClient(judgeTurns(10));
    await scanEvaluations({ db, cipher, modelClient: client, now: () => new Date() });
    // 2 条成功顶层运行被抽样打分（"before"、"f" 失败、子运行不算）
    expect(client.calls.length).toBe(2);
    const scored = (await db.execute(sql`select run_id from evaluation_scores where evaluation_id = ${evalId}::uuid`)) as unknown as { rows: Array<{ run_id: string }> };
    expect(new Set(scored.rows.map((r) => r.run_id))).toEqual(new Set([a, b]));

    // 游标推进
    const cursor = ((await db.execute(sql`select last_scanned_at from evaluations where id = ${evalId}::uuid`)) as unknown as { rows: Array<{ last_scanned_at: Date | null }> }).rows[0]!.last_scanned_at;
    expect(cursor).not.toBeNull();

    // 幂等：再扫不重复
    const client2 = new FakeModelClient([]);
    await scanEvaluations({ db, cipher, modelClient: client2, now: () => new Date() });
    expect(client2.calls).toHaveLength(0);

    // 新完成一条 → 再扫只打这一条
    const c = await insertRun({ mode: "api", status: "succeeded", input: "c", finishedOffsetMs: 0 });
    const client3 = new FakeModelClient(judgeTurns(1));
    await scanEvaluations({ db, cipher, modelClient: client3, now: () => new Date() });
    expect(client3.calls).toHaveLength(1);
    const after = (await db.execute(sql`select count(*)::int as n from evaluation_scores where evaluation_id = ${evalId}::uuid`)) as unknown as { rows: Array<{ n: number }> };
    expect(after.rows[0]!.n).toBe(3);

    // 暂停后不打分
    await db.execute(sql`update evaluations set status = 'paused' where id = ${evalId}::uuid`);
    await insertRun({ mode: "api", status: "succeeded", input: "d", finishedOffsetMs: 0 });
    const client4 = new FakeModelClient(judgeTurns(1));
    await scanEvaluations({ db, cipher, modelClient: client4, now: () => new Date() });
    expect(client4.calls).toHaveLength(0);
    expect(c).toBeDefined();
  });

  it("在线评审：抽样比例 0 时只推进游标不打分", async () => {
    const evalId = await insertEval({ kind: "online", status: "active", sampleRate: 0.0001 });
    await insertRun({ mode: "api", status: "succeeded", input: "x", finishedOffsetMs: 1000 });
    const client = new FakeModelClient(judgeTurns(1));
    await scanEvaluations({ db, cipher, modelClient: client, now: () => new Date(), random: () => 0.9999 });
    expect(client.calls).toHaveLength(0);
    const cursor = ((await db.execute(sql`select last_scanned_at from evaluations where id = ${evalId}::uuid`)) as unknown as { rows: Array<{ last_scanned_at: Date | null }> }).rows[0]!.last_scanned_at;
    expect(cursor).not.toBeNull();
  });
});

let placeholderRunId = "";
