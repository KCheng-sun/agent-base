import { and, asc, eq } from "drizzle-orm";
import { MAX_SUBAGENT_DEPTH, buildSubagentToolDef, runAgentLoop, subagentToolName } from "@agent-base/core";
import type { AgentVersionConfig, ModelClient, RunPolicy, SubagentSnapshot, ToolExecutor, ToolDefinition, ToolResult } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { agent_versions, runs } from "@agent-base/db/schema";
import { withRunSpan, wrapRunStoreForTracing, wrapToolExecutorForTracing } from "./tracing";
import { buildRunContextFromConfig, type RunnerDeps } from "./runner";

export interface SubagentRunResult {
  ok: boolean;
  content: string;
  ref?: { runId: string };
}

/** 当前运行的祖先链长度（含自身）；达到上限返回错误文案，否则 null。 */
export async function checkSubagentDepth(db: Db, runId: string): Promise<string | null> {
  let depth = 1;
  let cur: string | null = runId;
  const seen = new Set<string>();
  while (cur) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const [row] = await db.select({ parentId: runs.parent_run_id }).from(runs).where(eq(runs.id, cur));
    if (!row?.parentId) break;
    cur = row.parentId;
    depth++;
  }
  return depth >= MAX_SUBAGENT_DEPTH ? "子智能体嵌套超过上限" : null;
}

/**
 * 复用同 (parent_run_id, agent_id, input) 的子运行：取最近一条；失败的不复用（允许重试）。
 */
export async function findReusableChildRun(
  db: Db,
  key: { parentRunId: string; agentId: string; input: string },
): Promise<{ id: string; status: string; finalOutput: string | null; pendingApproval: unknown } | null> {
  const [row] = await db
    .select({
      id: runs.id,
      status: runs.status,
      finalOutput: runs.final_output,
      pendingApproval: runs.pending_approval,
      createdAt: runs.created_at,
    })
    .from(runs)
    .where(and(eq(runs.parent_run_id, key.parentRunId), eq(runs.agent_id, key.agentId), eq(runs.input, key.input)))
    .orderBy(asc(runs.created_at))
    .limit(1);
  if (!row || row.status === "failed") return null;
  return row;
}

/** 为父运行装配子智能体工具（深度检查 → 复用 → 新建子运行并就地执行）。 */
export function buildSubagentToolHandler(opts: {
  db: Db;
  parentRunId: string;
  mode: string;
  subagents: SubagentSnapshot[];
  deps: RunnerDeps;
  cipher: ReturnType<typeof import("@agent-base/core").cipherFromEnv>;
  activeChildren?: Map<string, string>; // childRunId → claimToken，由 worker 心跳定时续租
}): { tools: Array<ReturnType<typeof buildSubagentToolDef>>; execute: (tool: ToolDefinition, args: Record<string, unknown>, callId: string) => Promise<ToolResult> } {
  const { db, parentRunId, mode, subagents, deps, cipher } = opts;
  const byName = new Map(subagents.map((s) => [subagentToolNameOf(s), s] as const));
  return {
    tools: subagents.map((s) => buildSubagentToolDef({ agentId: s.agentId, name: s.name, description: s.description })),
    async execute(tool, args, callId) {
      const sub = byName.get(tool.name);
      if (!sub) return { ok: false, error: `未知子智能体工具: ${tool.name}` };
      const input = String(args.input ?? "");
      const depthErr = await checkSubagentDepth(db, parentRunId);
      if (depthErr) return { ok: false, error: depthErr };

      const reusable = await findReusableChildRun(db, { parentRunId, agentId: sub.agentId, input });
      if (reusable) {
        if (reusable.status === "succeeded") return { ok: true, content: reusable.finalOutput ?? "", ref: { runId: reusable.id } };
        const pending = reusable.pendingApproval as { toolCalls?: Array<{ call: { name: string } }> } | null;
        if (reusable.status === "waiting_approval") {
          const t = pending?.toolCalls?.[0]?.call.name ?? "未知";
          return {
            ok: true,
            content: `子智能体「${sub.name}」的敏感工具「${t}」等待审批；批准后再次调用可获取结果`,
            ref: { runId: reusable.id },
          };
        }
        return { ok: true, content: `子智能体「${sub.name}」正在运行中（${reusable.status}）；稍后再次调用可获取结果`, ref: { runId: reusable.id } };
      }

      // 新建子运行并就地执行
      const [version] = await db.select().from(agent_versions).where(eq(agent_versions.id, sub.versionId));
      if (!version) return { ok: false, error: `子智能体「${sub.name}」运行失败：version_not_found` };
      const config = version.config as AgentVersionConfig;
      const [child] = await db
        .insert(runs)
        .values({
          agent_id: sub.agentId,
          agent_version_id: sub.versionId,
          mode: mode as "api" | "chat",
          status: "running",
          policy: config.policy as RunPolicy,
          input,
          parent_run_id: parentRunId,
          parent_tool_call_id: callId,
          started_at: new Date(),
          claim_token: `sub-${callId}`,
        })
        .returning();
      if (!child) return { ok: false, error: "创建子运行失败" };
      const claimToken = `sub-${callId}`;
      opts.activeChildren?.set(child.id, claimToken);

      try {
        const ctx = await buildRunContextFromConfig(db, { config, runId: child.id, mode, sessionId: null, approvedToolCallIds: [] }, cipher);
        const baseExecutor = await deps.createToolExecutor(config);
        // 递归支持多层子智能体（超过 MAX_SUBAGENT_DEPTH 在 execute 入口被拦截）
        const nestedSub =
          (config.subagents ?? []).length > 0
            ? buildSubagentToolHandler({ db, parentRunId: child.id, mode, subagents: config.subagents!, deps, cipher, activeChildren: opts.activeChildren })
            : null;
        const toolExecutor: ToolExecutor = nestedSub
          ? {
              execute(t, a, o) {
                return nestedSub.tools.some((x) => x.name === t.name)
                  ? nestedSub.execute(t, a, o.callId ?? `sub-${Date.now()}`)
                  : baseExecutor.execute(t, a, o);
              },
            }
          : baseExecutor;
        const store = new (await import("./run-store")).PostgresRunStore(db, child.id, claimToken);
        const outcome = await withRunSpan({ runId: child.id, mode, parentRunId }, async (parent) =>
          runAgentLoop({
            modelClient: deps.createModelClient(config, { runId: child.id, mode, parent }),
            model: ctx.model,
            fallbackModel: ctx.fallbackModel,
            systemPrompt: ctx.systemPrompt,
            userMessage: input,
            historyMessages: [],
            tools: ctx.tools,
            policy: ctx.policy,
            contextWindow: ctx.contextWindow,
            approvedToolCallIds: [],
            toolExecutor: wrapToolExecutorForTracing(toolExecutor, child.id, parent),
            store: wrapRunStoreForTracing(store, child.id, parent),
          }),
        );
        if (outcome.status === "succeeded") {
          return { ok: true, content: outcome.finalOutput ?? "", ref: { runId: child.id } };
        }
        if (outcome.status === "waiting_approval") {
          const pending = (await db.select({ p: runs.pending_approval }).from(runs).where(eq(runs.id, child.id)))[0]?.p as
            | { toolCalls?: Array<{ call: { name: string } }> }
            | null;
          const t = pending?.toolCalls?.[0]?.call.name ?? "未知";
          return {
            ok: true,
            content: `子智能体「${sub.name}」的敏感工具「${t}」等待审批；批准后再次调用可获取结果`,
            ref: { runId: child.id },
          };
        }
        return { ok: false, error: `子智能体「${sub.name}」运行失败：${outcome.failureReason ?? "unknown"}`, ref: { runId: child.id } };
      } catch (e) {
        await db
          .update(runs)
          .set({ status: "failed", failure_reason: "internal_error", finished_at: new Date() })
          .where(eq(runs.id, child.id));
        return { ok: false, error: `子智能体「${sub.name}」运行失败：${(e as Error).message}`, ref: { runId: child.id } };
      } finally {
        opts.activeChildren?.delete(child.id);
      }
    },
  };
}

function subagentToolNameOf(s: SubagentSnapshot): string {
  return subagentToolName(s.name, s.agentId);
}
