import { and, asc, eq } from "drizzle-orm";
import type { Message } from "@agent-base/core";
import type { PendingApproval, PersistedRunState, RunStatus, RunStore, StepRecord } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { runs, run_steps } from "@agent-base/db/schema";

/** 写入失败因为运行已被别的 worker 接管/回收——调用方应立即停止执行。 */
export class RunTakenOverError extends Error {
  constructor() {
    super("运行已被其他 worker 接管，停止写入");
    this.name = "RunTakenOverError";
  }
}

/**
 * core RunStore 的 Postgres 实现：所有写入都带 claim_token 条件，
 * 被接管后下一次持久化即失败（design 风险条目：不会出现两个写入者）。
 * execution_ms 由步骤时长逐步累计（不含等待审批）。
 */
export class PostgresRunStore implements RunStore {
  private executionMs = 0;

  constructor(
    private readonly db: Db,
    private readonly runId: string,
    private readonly claimToken: string,
  ) {}

  /** 条件更新 runs 行；0 行命中即被接管。 */
  private async guardedUpdate(patch: Partial<typeof runs.$inferInsert>): Promise<void> {
    const rows = await this.db
      .update(runs)
      .set(patch)
      .where(and(eq(runs.id, this.runId), eq(runs.claim_token, this.claimToken)))
      .returning({ id: runs.id });
    if (rows.length === 0) throw new RunTakenOverError();
  }

  async saveStep(step: StepRecord): Promise<void> {
    this.executionMs += step.durationMs;
    await this.guardedUpdate({ heartbeat_at: new Date() });
    await this.db.insert(run_steps).values({
      run_id: this.runId,
      seq: step.seq,
      type: step.type,
      started_at: step.startedAt,
      duration_ms: step.durationMs,
      input: (step.input ?? null) as Record<string, unknown> | null,
      output: (step.output ?? null) as Record<string, unknown> | null,
      error: step.error,
      tokens: (step.tokens ?? null) as unknown as Record<string, number> | null,
      model: step.model,
    });
  }

  async saveMessages(messages: Message[]): Promise<void> {
    await this.guardedUpdate({ messages: messages as unknown as Array<Record<string, unknown>>, heartbeat_at: new Date() });
  }

  async setStatus(
    status: RunStatus,
    opts?: { finalOutput?: string; failureReason?: string; pendingApproval?: PendingApproval | null },
  ): Promise<void> {
    const terminal = status === "succeeded" || status === "failed";
    await this.guardedUpdate({
      status,
      ...(opts?.finalOutput !== undefined ? { final_output: opts.finalOutput } : {}),
      ...(opts?.failureReason !== undefined ? { failure_reason: opts.failureReason } : {}),
      ...(opts?.pendingApproval !== undefined
        ? { pending_approval: opts.pendingApproval as unknown as Record<string, unknown> | null }
        : {}),
      ...(terminal ? { finished_at: new Date(), execution_ms: this.executionMs } : {}),
      heartbeat_at: new Date(),
    });
  }

  async load(): Promise<PersistedRunState> {
    const [run] = await this.db.select().from(runs).where(eq(runs.id, this.runId));
    if (!run) throw new Error(`运行不存在: ${this.runId}`);
    const stepRows = await this.db
      .select()
      .from(run_steps)
      .where(eq(run_steps.run_id, this.runId))
      .orderBy(asc(run_steps.seq));
    const steps: StepRecord[] = stepRows.map((r) => ({
      seq: r.seq,
      type: r.type as StepRecord["type"],
      startedAt: r.started_at,
      durationMs: r.duration_ms,
      input: (r.input ?? null) as unknown,
      output: (r.output ?? null) as unknown,
      error: r.error,
      tokens: (r.tokens ?? null) as unknown as StepRecord["tokens"],
      model: r.model,
    }));
    this.executionMs = steps.reduce((sum, s) => sum + s.durationMs, 0);
    return {
      status: run.status as RunStatus,
      messages: (run.messages ?? []) as Message[],
      steps,
      pendingApproval: (run.pending_approval ?? null) as PendingApproval | null,
      finalOutput: run.final_output,
      failureReason: run.failure_reason,
    };
  }
}
