import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@agent-base/db";
import { approval_decisions, run_steps, runs } from "@agent-base/db/schema";

export interface ApprovalTimeoutDeps {
  db: Db;
  now?: Date;
}

/** 迭代 4 之前创建的策略没有该字段，按设计默认 60 分钟处理。 */
const DEFAULT_TIMEOUT_MINUTES = 60;

/**
 * 把等待审批超过策略时长的运行自动了结为 failed / approval_timeout。
 * 只动 waiting_approval，更新带状态守卫，和批准 / 拒绝的并发以先到者为准。
 */
export async function expireApprovalTimeouts(deps: ApprovalTimeoutDeps): Promise<string[]> {
  const now = deps.now ?? new Date();
  const waiting = await deps.db
    .select({ id: runs.id, policy: runs.policy, started_at: runs.started_at, pending_approval: runs.pending_approval })
    .from(runs)
    .where(eq(runs.status, "waiting_approval"));
  if (waiting.length === 0) return [];

  // 申请时刻 = pending_approval.stepSeq 指向的 tool_call 步骤开始时间；循环先落步骤再置状态
  const steps = await deps
    .db
    .select({ run_id: run_steps.run_id, seq: run_steps.seq, started_at: run_steps.started_at })
    .from(run_steps)
    .where(inArray(run_steps.run_id, waiting.map((w) => w.id)));
  const requestedAt = new Map<string, Date>();
  for (const w of waiting) {
    const seq = (w.pending_approval as { stepSeq?: number } | null)?.stepSeq;
    const step = seq == null ? undefined : steps.find((s) => s.run_id === w.id && s.seq === seq);
    requestedAt.set(w.id, step?.started_at ?? w.started_at ?? now);
  }

  const expired: string[] = [];
  for (const w of waiting) {
    const minutes = (w.policy as Record<string, unknown> | null)?.approvalTimeoutMinutes as number | null | undefined;
    const timeoutMinutes = minutes === undefined ? DEFAULT_TIMEOUT_MINUTES : minutes;
    if (timeoutMinutes == null) continue;
    if (requestedAt.get(w.id)!.getTime() + timeoutMinutes * 60_000 > now.getTime()) continue;
    // 状态变更与超时留痕同一事务；守卫落空（已被人工处理）则不留记录
    const done = await deps.db.transaction(async (tx) => {
      const changed = await tx
        .update(runs)
        .set({ status: "failed", failure_reason: "approval_timeout", finished_at: now, worker_id: null, claim_token: null })
        .where(and(eq(runs.id, w.id), eq(runs.status, "waiting_approval")))
        .returning({ id: runs.id });
      for (const r of changed) {
        const pending = w.pending_approval as { stepSeq?: number; toolCalls?: Array<{ call?: { name?: string; args?: unknown } }> } | null;
        await tx.insert(approval_decisions).values({
          run_id: r.id,
          step_seq: pending?.stepSeq ?? 0,
          decision: "timeout",
          decided_by: null,
          decided_at: now,
          tool_calls: (pending?.toolCalls ?? []).flatMap((t) => (t.call?.name ? [{ name: t.call.name, args: t.call.args ?? null }] : [])),
          waiting_since: requestedAt.get(r.id)!,
        });
      }
      return changed.map((r) => r.id);
    });
    expired.push(...done);
  }
  return expired;
}
