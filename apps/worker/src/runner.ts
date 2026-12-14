import { and, asc, eq } from "drizzle-orm";
import { buildSystemPrompt, cipherFromEnv, runAgentLoop, skillAttachmentToolDefinition } from "@agent-base/core";
import type { AgentVersionConfig, LoopTool, Message, ModelClient, ModelRef, RunOutcome, RunPolicy, ToolExecutor } from "@agent-base/core";
import type { Db } from "@agent-base/db";
import { agent_versions, model_providers, runs } from "@agent-base/db/schema";
import { runStreamHub } from "./run-stream-hub";
import { PostgresRunStore, RunTakenOverError } from "./run-store";
import { withRunSpan, wrapRunStoreForTracing, wrapToolExecutorForTracing, type SpanContextLike } from "./tracing";

export interface ClaimedRunHandle {
  id: string;
  workerId: string;
  claimToken: string;
}

/** 解析后的运行装配：版本快照/草稿快照 → 循环输入（凭证在此解密，design D5/D7）。 */
interface RunAssembly {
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

async function resolveModelRef(
  db: Db,
  ref: { providerId: string; model: string },
  cipher: ReturnType<typeof cipherFromEnv>,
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

async function resolveRun(
  db: Db,
  runId: string,
  cipher: ReturnType<typeof cipherFromEnv>,
): Promise<{ config: AgentVersionConfig; assembly: RunAssembly }> {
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
  const model = await resolveModelRef(db, config.model, cipher);
  const fallbackModel = config.fallbackModel ? (await resolveModelRef(db, config.fallbackModel, cipher)).model : null;
  // 会话历史：同 session 已成功运行（不含本轮）的输入/输出对（派生，无需会话表）
  const historyMessages: Message[] = run.session_id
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
  const pending = (run.pending_approval ?? null) as RunAssembly["approvedToolCallIds"] extends never
    ? null
    : { toolCalls?: Array<{ call: { id: string } }> } | null;
  return {
    config,
    assembly: {
    mode: run.mode,
    historyMessages,
    model: model.model,
    fallbackModel,
    systemPrompt: buildSystemPrompt(config.systemPrompt, config.skills),
    userMessage: run.input,
    tools: [
      ...config.tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: t.inputSchema,
        sensitive: t.sensitive,
      })),
      // 挂载的 Skill 含附件时才暴露内置只读工具
      ...(config.skills.some((s) => (s.attachments?.length ?? 0) > 0) ? [{ ...skillAttachmentToolDefinition, sensitive: false }] : []),
    ],
    policy: config.policy,
    contextWindow: model.contextWindow,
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
}: {
  db: Db;
  run: ClaimedRunHandle;
  deps: RunnerDeps;
}): Promise<RunOutcome | "taken_over"> {
  const cipher = cipherFromEnv();
  const store = new PostgresRunStore(db, run.id, run.claimToken);
  try {
    const { config, assembly } = await resolveRun(db, run.id, cipher);
    const toolExecutor = await deps.createToolExecutor(config);
    const outcome = await withRunSpan({ runId: run.id, mode: assembly.mode }, async (parent: SpanContextLike | null) =>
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
