import { and, eq, isNull, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { agents, agent_versions, runs } from "@agent-base/db/schema";
import { db } from "./db";

export type StartRunError = "unauthorized" | "no_version" | "version_not_found";
export type RunTarget = { versionId: string; policy: Record<string, unknown> };
export type RunTargetError = Exclude<StartRunError, "unauthorized">;

/** 发起运行时的版本解析：指定版本则钉住，否则取生产版本。智能体不存在（或已删除）返回 undefined。 */
export async function resolveRunTarget(agentId: string, version?: number): Promise<RunTarget | { error: RunTargetError } | undefined> {
  const [agent] = await db
    .select({ productionVersionId: agents.production_version_id })
    .from(agents)
    .where(and(eq(agents.id, agentId), isNull(agents.deleted_at)));
  if (!agent) return undefined;
  const versionId =
    version !== undefined
      ? (
          await db
            .select({ id: agent_versions.id })
            .from(agent_versions)
            .where(and(eq(agent_versions.agent_id, agentId), eq(agent_versions.version, version)))
        )[0]?.id
      : (agent.productionVersionId ?? undefined);
  if (!versionId) return { error: version !== undefined ? "version_not_found" : "no_version" };
  const [v] = await db.select().from(agent_versions).where(eq(agent_versions.id, versionId));
  if (!v) return { error: "no_version" };
  return { versionId, policy: (v.config as { policy?: Record<string, unknown> }).policy ?? {} };
}

export interface StartRunInput {
  agentId: string;
  apiKey: string;
  message: string;
  sessionId?: string;
  version?: number;
}

/** /v1 发起运行：key 必须属于该智能体；版本按请求钉住，缺省取生产版本。 */
export async function startExternalRun(input: StartRunInput): Promise<{ runId: string } | { error: StartRunError }> {
  const hash = createHash("sha256").update(input.apiKey).digest("hex");
  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, input.agentId), eq(agents.api_key_hash, hash), isNull(agents.deleted_at)));
  if (!agent) return { error: "unauthorized" };

  const target = await resolveRunTarget(agent.id, input.version);
  if (!target || "error" in target) return { error: target && "error" in target ? target.error : "no_version" };

  const runId = randomUUID();
  await db.insert(runs).values({
    id: runId,
    agent_id: agent.id,
    agent_version_id: target.versionId,
    mode: "api",
    status: "queued",
    policy: target.policy,
    input: input.message,
    session_id: input.sessionId ?? null,
  });
  return { runId };
}

/** /v1 查询：key 必须属于该运行所属的智能体。 */
export async function getExternalRun(runId: string, apiKey: string): Promise<
  | {
      status: string;
      final_output: string | null;
      failure_reason: string | null;
      step_count: number;
      tokens: Record<string, number>;
    }
  | "unauthorized"
  | "not_found"
> {
  const hash = createHash("sha256").update(apiKey).digest("hex");
  // key 本身无效 → 401；有效但运行不属于其智能体 → 404（不暴露他人运行的存在性）
  const [owner] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.api_key_hash, hash), isNull(agents.deleted_at)));
  if (!owner) return "unauthorized";
  const [row] = await db
    .select({
      status: runs.status,
      final_output: runs.final_output,
      failure_reason: runs.failure_reason,
      token_usage: runs.token_usage,
    })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agent_id))
    .where(and(eq(runs.id, runId), eq(runs.agent_id, owner.id)));
  if (!row) return "not_found";
  const steps = (await db.execute(
    sqlCountSteps(runId),
  )) as unknown as { rows: Array<{ c: number }> };
  return {
    status: row.status,
    final_output: row.final_output,
    failure_reason: row.failure_reason,
    step_count: Number(steps.rows[0]?.c ?? 0),
    tokens: (row.token_usage ?? {}) as Record<string, number>,
  };
}

function sqlCountSteps(runId: string) {
  return sql`select count(*)::int as c from run_steps where run_id = ${runId}::uuid`;
}
