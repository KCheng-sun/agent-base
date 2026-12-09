import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRuns, reclaimStaleRuns } from "@agent-base/db";
import { createDb } from "@agent-base/db";
import { runs } from "@agent-base/db/schema";
import { migrate } from "@agent-base/db";
import { PostgresRunStore, RunTakenOverError } from "../src/run-store";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
});

async function claimRun() {
  await db.execute(
    sql`insert into runs (agent_id, mode, policy, input) values (${randomUUID()}::uuid, 'api', '{}'::jsonb, 'hi')`,
  );
  const [claimed] = await claimRuns({ db, workerId: "w1", limit: 1 });
  if (!claimed) throw new Error("领取失败");
  return claimed;
}

describe("PostgresRunStore", () => {
  it("saveStep 落 run_steps；被接管后下一次持久化失败", async () => {
    const run = await claimRun();
    const store = new PostgresRunStore(db, run.id, run.claimToken);
    await store.saveStep({
      seq: 1,
      type: "model_call",
      startedAt: new Date(),
      durationMs: 120,
      input: null,
      output: "hi",
      error: null,
      tokens: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      model: "m1",
    });
    const steps = (await db.execute(sql`select seq, type, duration_ms, model from run_steps where run_id = ${run.id}`)) as unknown as {
      rows: Array<Record<string, unknown>>;
    };
    expect(steps.rows).toHaveLength(1);

    // 模拟心跳过期被回收（新 worker 接管）
    await reclaimStaleRuns({ db, thresholdMs: -1 });
    await expect(
      store.saveMessages([{ role: "user", content: "hi" }]),
    ).rejects.toThrow(RunTakenOverError);
  });

  it("saveMessages / setStatus 条件更新写 runs；终态写 finished_at 与累计 execution_ms", async () => {
    const run = await claimRun();
    const store = new PostgresRunStore(db, run.id, run.claimToken);
    await store.setStatus("running");
    await store.saveMessages([
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
    ]);
    await store.saveStep({ seq: 1, type: "model_call", startedAt: new Date(), durationMs: 100, input: null, output: null, error: null, tokens: null, model: "m1" });
    await store.saveStep({ seq: 2, type: "final", startedAt: new Date(), durationMs: 50, input: null, output: "done", error: null, tokens: null, model: null });
    const t0 = Date.now();
    await store.setStatus("succeeded", { finalOutput: "done" });

    const [row] = (await db.select().from(runs).where(sql`${runs.id} = ${run.id}`)) as unknown as Array<Record<string, unknown>>;
    expect(row!["status"]).toBe("succeeded");
    expect(row!["final_output"]).toBe("done");
    expect(row!["messages"]).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
    ]);
    expect(row!["execution_ms"]).toBe(150);
    expect(new Date(row!["finished_at"] as string).getTime()).toBeGreaterThanOrEqual(t0 - 1000);
  });

  it("load 从持久化状态完整重建（步骤、消息、待批准、终态字段）", async () => {
    const run = await claimRun();
    const store = new PostgresRunStore(db, run.id, run.claimToken);
    await store.setStatus("running");
    await store.saveMessages([
      { role: "system", content: "sys" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", args: { a: 1 }, rawArgs: "{}" }] },
    ]);
    await store.saveStep({ seq: 1, type: "model_call", startedAt: new Date("2026-01-01T00:00:00Z"), durationMs: 5, input: { messageCount: 2 }, output: { content: "" }, error: null, tokens: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, model: "m1" });
    await store.setStatus("waiting_approval", {
      pendingApproval: { stepSeq: 2, toolCalls: [{ call: { id: "c1", name: "t", args: { a: 1 }, rawArgs: "{}" }, sensitive: true }] },
    });

    const state = await new PostgresRunStore(db, run.id, run.claimToken).load();
    expect(state.status).toBe("waiting_approval");
    expect(state.messages).toHaveLength(2);
    expect(state.steps).toHaveLength(1);
    expect(state.steps[0]!.type).toBe("model_call");
    expect(state.steps[0]!.tokens).toEqual({ promptTokens: 1, completionTokens: 1, totalTokens: 2 });
    expect(state.pendingApproval?.toolCalls[0]!.call.name).toBe("t");
  });

  it("失败终态写 failure_reason", async () => {
    const run = await claimRun();
    const store = new PostgresRunStore(db, run.id, run.claimToken);
    await store.setStatus("failed", { failureReason: "timeout" });
    const [row] = (await db.select().from(runs).where(sql`${runs.id} = ${run.id}`)) as unknown as Array<Record<string, unknown>>;
    expect(row!["status"]).toBe("failed");
    expect(row!["failure_reason"]).toBe("timeout");
  });
});
