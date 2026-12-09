import { randomUUID } from "node:crypto";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { runs } from "./schema";
import type { Db } from "./client";

/** 一次成功领取得到的运行句柄。 */
export interface ClaimedRun {
  id: string;
  workerId: string;
  claimToken: string;
}

/**
 * 队列领取（agent-runtime spec「运行队列与 worker」）：
 * FOR UPDATE SKIP LOCKED 保证一个运行同时只被一个 worker 执行。
 */
export async function claimRuns({ db, workerId, limit }: { db: Db; workerId: string; limit: number }): Promise<ClaimedRun[]> {
  return db.transaction(async (tx) => {
    const candidates = await tx
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.status, "queued"))
      .orderBy(runs.created_at)
      .limit(limit)
      .for("update", { skipLocked: true });
    if (candidates.length === 0) return [];
    const ids = candidates.map((c) => c.id);
    const rows = await tx
      .update(runs)
      .set({
        status: "running",
        worker_id: workerId,
        claim_token: randomUUID(),
        heartbeat_at: new Date(),
        started_at: sql`coalesce(${runs.started_at}, now())`,
      })
      .where(inArray(runs.id, ids))
      .returning({ id: runs.id, claimToken: runs.claim_token });
    return rows.map((r) => ({ id: r.id, workerId, claimToken: r.claimToken! }));
  });
}

/** 心跳：claim_token 不匹配（被接管/已回收）时影响 0 行并返回 false。 */
export async function heartbeatRun({ db, runId, claimToken }: { db: Db; runId: string; claimToken: string }): Promise<boolean> {
  const rows = await db
    .update(runs)
    .set({ heartbeat_at: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.claim_token, claimToken), eq(runs.status, "running")))
    .returning({ id: runs.id });
  return rows.length > 0;
}

/**
 * 陈旧回收：心跳早于阈值的 running 运行重置回 queued 并清领取标记。
 * 保守阈值 + 心跳频率由调用方配置（worker 默认 5s 心跳、60s 阈值）。
 */
export async function reclaimStaleRuns({ db, thresholdMs }: { db: Db; thresholdMs: number }): Promise<string[]> {
  const rows = await db
    .update(runs)
    .set({ status: "queued", claim_token: null, worker_id: null })
    .where(and(eq(runs.status, "running"), lt(runs.heartbeat_at, new Date(Date.now() - thresholdMs))))
    .returning({ id: runs.id });
  return rows.map((r) => r.id);
}
