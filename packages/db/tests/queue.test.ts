import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runs } from "../src/schema";
import { claimRuns, heartbeatRun, reclaimStaleRuns } from "../src/queue";
import { createDb } from "../src/client";
import { migrate } from "../src/migrate";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const db = createDb(TEST_DATABASE_URL);

async function insertRun(overrides: Partial<typeof runs.$inferInsert> = {}) {
  const [row] = await db
    .insert(runs)
    .values({ agent_id: randomUUID(), mode: "api", policy: {}, input: "hi", ...overrides })
    .returning();
  return row!;
}

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
});

describe("队列领取", () => {
  it("并发上限：领取 n 个最多 n 个 running，其余保持 queued", async () => {
    for (let i = 0; i < 5; i++) await insertRun();
    const claimed = await claimRuns({ db, workerId: "w1", limit: 2 });
    expect(claimed).toHaveLength(2);
    for (const c of claimed) {
      expect(c.claimToken).toMatch(/.+/);
      expect(c.workerId).toBe("w1");
    }
    const rows = await db.select({ status: runs.status, workerId: runs.worker_id, token: runs.claim_token }).from(runs);
    expect(rows.filter((r) => r.status === "running")).toHaveLength(2);
    expect(rows.filter((r) => r.status === "queued" && r.workerId === null)).toHaveLength(3);
  });

  it("两个 worker 争抢同一运行：只有一个成功", async () => {
    const run = await insertRun();
    const [a, b] = await Promise.all([
      claimRuns({ db, workerId: "w1", limit: 1 }),
      claimRuns({ db, workerId: "w2", limit: 1 }),
    ]);
    const total = a.length + b.length;
    expect(total).toBe(1);
    const winner = a.length === 1 ? a[0]! : b[0]!;
    expect(winner.id).toBe(run.id);
    const [row] = await db.select().from(runs).where(sql`${runs.id} = ${run.id}`);
    expect(row!.status).toBe("running");
  });

  it("claim_token 不匹配的条件更新影响 0 行", async () => {
    const run = await insertRun();
    const [claimed] = await claimRuns({ db, workerId: "w1", limit: 1 });
    expect(claimed!.id).toBe(run.id);
    // 错误 token 的心跳：0 行受影响
    expect(await heartbeatRun({ db, runId: run.id, claimToken: "wrong-token" })).toBe(false);
    // 正确 token 的心跳：成功且刷新 heartbeat_at
    const before = Date.now();
    expect(await heartbeatRun({ db, runId: run.id, claimToken: claimed!.claimToken })).toBe(true);
    const [row] = await db.select().from(runs).where(sql`${runs.id} = ${run.id}`);
    expect(new Date(row!.heartbeat_at!).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("陈旧回收：过期心跳重置为 queued 并清 claim_token，正常心跳不动", async () => {
    await insertRun({ status: "running", worker_id: "w1", claim_token: "t1", heartbeat_at: new Date(Date.now() - 120_000) });
    await insertRun({ status: "running", worker_id: "w2", claim_token: "t2", heartbeat_at: new Date() });
    const reclaimed = await reclaimStaleRuns({ db, thresholdMs: 60_000 });
    expect(reclaimed).toHaveLength(1);
    const rows = await db.select().from(runs).orderBy(runs.created_at);
    expect(rows[0]!.status).toBe("queued");
    expect(rows[0]!.claim_token).toBeNull();
    expect(rows[0]!.worker_id).toBeNull();
    expect(rows[1]!.status).toBe("running");
    expect(rows[1]!.claim_token).toBe("t2");
  });

  it("只领取 queued 状态；waiting_approval 的不领取", async () => {
    await insertRun();
    await insertRun({ status: "waiting_approval" });
    const claimed = await claimRuns({ db, workerId: "w1", limit: 10 });
    expect(claimed).toHaveLength(1);
  });
});
