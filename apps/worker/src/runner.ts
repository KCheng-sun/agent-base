import { and, asc, eq } from "drizzle-orm";
import { applySummaryToSystemPrompt, buildSubagentToolDef, buildSystemPrompt, cipherFromEnv, planSummaryFold, runAgentLoop, skillAttachmentToolDefinition, summarizeHistory } from "@agent-base/core";
import type { AgentVersionConfig, Cipher, LoopTool, Message, ModelClient, ModelRef, RunOutcome, RunPolicy, ToolExecutor } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { agent_versions, conversations, model_providers, runs } from "@agent-base/db/schema";
import { runStreamHub } from "./run-stream-hub";
import { PostgresRunStore, RunTakenOverError } from "./run-store";
import { buildSubagentToolHandler, type SubagentRunResult } from "./subagent-runner";
import { withRunSpan, wrapRunStoreForTracing, wrapToolExecutorForTracing, type SpanContextLike } from "./tracing";

export interface ClaimedRunHandle {
  id: string;
  workerId: string;
  claimToken: string;
}

/** 解析后的运行装配：版本快照/草稿快照 → 循环输入（凭证在此解密，design D5/D7）。 */
export interface RunAssembly {
  mode: string;
  model: ModelRef;
  historyMessages: Message[];
  fallbackModel: ModelRef | null;
  systemPrompt: string;
  userMessage: string;
  tools: LoopTool[];
  policy: RunPolicy;
  contextWindow: number | null;
  approvedToolCallIds: string[];
}

export async function resolveModelRef(
  db: Db,
  ref: { providerId: string; model: string },
  cipher: Cipher,
): Promise<{ model: ModelRef; contextWindow: number | null }> {
  const [provider] = await db.select().from(model_providers).where(eq(model_providers.id, ref.providerId));
  if (!provider) throw new Error(`模型供应商不存在: ${ref.providerId}`);
  return {
    model: {
      provider: {
        id: provider.id,
        name: provider.name,
        type: provider.type as ModelRef["provider"]["type"],
        baseUrl: provider.base_url,
        apiKey: cipher.decrypt(provider.api_key_enc),
      },
      model: ref.model,
    },
    contextWindow:
      (provider.models as Array<{ id: string; contextWindow?: number }>).find((m) => m.id === ref.model)?.contextWindow ?? null,
  };
}

/** 从版本/草稿快照装配循环输入（不含会话历史与审批恢复）。父运行与子运行共用。 */
export async function buildRunContextFromConfig(
  db: Db,
  opts: {
    config: AgentVersionConfig;
    runId: string;
    mode: string;
    sessionId: string | null;
    approvedToolCallIds: string[];
    userMessage?: string;
  },
  cipher: Cipher,
): Promise<{ model: ModelRef; fallbackModel: ModelRef | null; systemPrompt: string; tools: LoopTool[]; policy: RunPolicy; contextWindow: number | null }> {
  const { config } = opts;
  const model = await resolveModelRef(db, config.model, cipher);
  const fallbackModel = config.fallbackModel ? (await resolveModelRef(db, config.fallbackModel, cipher)).model : null;
  return {
    model: model.model,
    fallbackModel,
    systemPrompt: buildSystemPrompt(config.systemPrompt, config.skills),
    tools: [
      ...config.tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: t.inputSchema,
        sensitive: t.sensitive,
      })),
      // 子智能体：内置工具，永不 sensitive（敏感工具审批落在子运行内部）
      ...(config.subagents ?? []).map((s) => buildSubagentToolDef({ agentId: s.agentId, name: s.name, description: s.description })),
      // 挂载的 Skill 含附件时才暴露内置只读工具
      ...(config.skills.some((s) => (s.attachments?.length ?? 0) > 0) ? [{ ...skillAttachmentToolDefinition, sensitive: false }] : []),
    ],
    policy: config.policy,
    contextWindow: model.contextWindow,
  };
}

async function resolveRun(
  db: Db,
  runId: string,
  cipher: Cipher,
  deps: RunnerDeps,
): Promise<{ config: AgentVersionConfig; assembly: RunAssembly; parentRunId: string | null }> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) throw new Error(`运行不存在: ${runId}`);
  let config: AgentVersionConfig;
  if (run.agent_version_id) {
    const [version] = await db.select().from(agent_versions).where(eq(agent_versions.id, run.agent_version_id));
    if (!version) throw new Error(`运行引用的版本不存在: ${run.agent_version_id}`);
    config = version.config as AgentVersionConfig;
  } else if (run.snapshot) {
    config = run.snapshot as AgentVersionConfig; // playground 草稿运行的即时快照
  } else {
    throw new Error("运行既无版本也无快照");
  }
  const ctx = await buildRunContextFromConfig(
    db,
    { config, runId, mode: run.mode, sessionId: run.session_id, approvedToolCallIds: [] },
    cipher,
  );
  // 会话历史：同 session 已成功运行（不含本轮）的输入/输出对（派生，无需会话表）
  let historyMessages: Message[] = run.session_id
    ? (
        await db
          .select({ input: runs.input, finalOutput: runs.final_output, createdAt: runs.created_at })
          .from(runs)
          .where(and(eq(runs.session_id, run.session_id), eq(runs.agent_id, run.agent_id), eq(runs.status, "succeeded")))
          .orderBy(asc(runs.created_at))
      ).flatMap((r) =>
        r.finalOutput === null
          ? []
          : [
              { role: "user", content: r.input } as Message,
              { role: "assistant", content: r.finalOutput, toolCalls: [] } as Message,
            ],
      )
    : [];
  // 滚动摘要（session-summary spec）：只对有 conversations 行的 chat / playground 会话；API 会话仅靠截断
  let summary: string | null = null;
  let summarizedRounds = 0;
  if (run.session_id && run.mode !== "api" && ctx.contextWindow) {
    const [conv] = await db.select({ summary: conversations.summary, summarizedRounds: conversations.summarized_rounds }).from(conversations).where(eq(conversations.id, run.session_id));
    if (conv) {
      summary = conv.summary;
      summarizedRounds = conv.summarizedRounds;
      const plan = planSummaryFold({
        systemPrompt: ctx.systemPrompt,
        existingSummary: summary,
        historyMessages,
        currentUserMessage: run.input,
        contextWindow: ctx.contextWindow,
      });
      if (plan) {
        const folded = historyMessages.length - plan.remainingHistory.length > 0 ? historyMessages.slice(0, historyMessages.length - plan.remainingHistory.length) : [];
        const rounds = [];
        for (let i = 0; i < folded.length; i += 2) {
          const u = folded[i];
          const a = folded[i + 1];
          if (u?.role === "user" && a?.role === "assistant") rounds.push({ input: u.content, output: a.content });
        }
        const next = await summarizeHistory({
          modelClient: deps.createModelClient(config, { runId, mode: run.mode, parent: null }),
          model: ctx.model,
          existingSummary: summary,
          rounds,
          alreadySummarizedRounds: summarizedRounds,
        });
        if (next !== null) {
          summary = next;
          summarizedRounds += plan.foldRounds;
          await db.update(conversations).set({ summary, summarized_rounds: summarizedRounds }).where(eq(conversations.id, run.session_id));
          historyMessages = plan.remainingHistory;
        }
      }
    }
  }
  const pending = (run.pending_approval ?? null) as { toolCalls?: Array<{ call: { id: string } }> } | null;
  return {
    config,
    parentRunId: run.parent_run_id,
    assembly: {
      mode: run.mode,
      historyMessages,
      model: ctx.model,
      fallbackModel: ctx.fallbackModel,
      systemPrompt: applySummaryToSystemPrompt(ctx.systemPrompt, summary, summarizedRounds),
      userMessage: run.input,
      tools: ctx.tools,
      policy: ctx.policy,
      contextWindow: ctx.contextWindow,
      // 领取到 queued 且带 pending_approval 的运行 = 已被批准（approve 动作负责重排队）
      approvedToolCallIds: pending?.toolCalls?.map((t) => t.call.id) ?? [],
    },
  };
}

/** 模型客户端与工具执行器的装配工厂：生产 index.ts 装真实实现，测试装 Fake。 */
export interface RunnerDeps {
  createModelClient(config: AgentVersionConfig, info: { runId: string; mode: string; parent: SpanContextLike | null }): ModelClient;
  createToolExecutor(config: AgentVersionConfig): Promise<ToolExecutor>;
}

/**
 * worker 核心：领取到的运行 → 解析装配 → 执行循环 → 持久化。
 */
export async function processClaimedRun({
  db,
  run,
  deps,
  activeChildren,
}: {
  db: Db;
  run: ClaimedRunHandle;
  deps: RunnerDeps;
  activeChildren?: Map<string, string>;
}): Promise<RunOutcome | "taken_over"> {
  const cipher = cipherFromEnv();
  const store = new PostgresRunStore(db, run.id, run.claimToken);
  try {
    const { config, assembly, parentRunId } = await resolveRun(db, run.id, cipher, deps);
    const baseExecutor = await deps.createToolExecutor(config);
    // 子智能体工具：内置处理器，与普通执行器组合（普通工具仍走 deps）
    const subHandler =
      (config.subagents ?? []).length > 0
        ? buildSubagentToolHandler({ db, parentRunId: run.id, mode: assembly.mode, subagents: config.subagents!, deps, cipher, activeChildren })
        : null;
    const toolExecutor: ToolExecutor = subHandler
      ? {
          async execute(tool, args, opts) {
            if (subHandler.tools.some((t) => t.name === tool.name)) {
              return subHandler.execute(tool, args, opts.callId ?? `sub-${Date.now()}`);
            }
            return baseExecutor.execute(tool, args, opts);
          },
        }
      : baseExecutor;
    const outcome = await withRunSpan({ runId: run.id, mode: assembly.mode, parentRunId }, async (parent: SpanContextLike | null) =>
      runAgentLoop({
        // 在 run span 内创建：模型调用 span 才能挂到这棵树上（同一 trace）
        modelClient: deps.createModelClient(config, { runId: run.id, mode: assembly.mode, parent }),
        model: assembly.model,
        fallbackModel: assembly.fallbackModel,
        systemPrompt: assembly.systemPrompt,
        userMessage: assembly.userMessage,
        historyMessages: assembly.historyMessages,
        tools: assembly.tools,
        policy: assembly.policy,
        contextWindow: assembly.contextWindow,
        approvedToolCallIds: assembly.approvedToolCallIds,
        toolExecutor: wrapToolExecutorForTracing(toolExecutor, run.id, parent),
        // 落库后经 hub 唤醒事件流订阅者；模型增量经 hub 实时广播（不落库）
        store: runStreamHub.wrapStore(wrapRunStoreForTracing(store, run.id, parent), run.id),
        onModelTurnStart: () => runStreamHub.startTurn(run.id),
        onTextDelta: (text) => runStreamHub.pushText(run.id, text),
        onReasoningDelta: (text) => runStreamHub.pushReasoning(run.id, text),
      }),
    );
    // token 用量汇总（终态后写；接管竞态下静默放弃）
    if (outcome.status === "succeeded" || outcome.status === "failed") {
      const usage = outcome.steps.reduce(
        (acc, s) =>
          s.tokens
            ? { promptTokens: acc.promptTokens + s.tokens.promptTokens, completionTokens: acc.completionTokens + s.tokens.completionTokens, totalTokens: acc.totalTokens + s.tokens.totalTokens }
            : acc,
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      );
      await db
        .update(runs)
        .set({ token_usage: usage })
        .where(eq(runs.id, run.id));
    }
    return outcome;
  } catch (e) {
    if (e instanceof RunTakenOverError) return "taken_over";
    // 意外异常：尽力标记失败，避免卡在 running
    try {
      await store.setStatus("failed", { failureReason: "internal_error" });
    } catch {
      // 标记失败本身失败（被接管）——忽略
    }
    throw e;
  } finally {
    runStreamHub.finish(run.id);
  }
}
