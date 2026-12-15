import Ajv from "ajv";
import type { Message, ModelRef, ModelClient, ModelTurn, TokenUsage, ToolCall, ToolDefinition, ToolExecutor, ToolResult } from "./model-client.ts";
import { ModelError } from "./model-client.ts";
import { truncateMessages } from "./context-truncation.ts";
import type { runPolicySchema } from "./schemas.ts";
import type { z } from "zod";

export type RunPolicy = z.infer<typeof runPolicySchema>;

/** 循环用的工具定义：在薄边界 ToolDefinition 上加平台侧的 sensitive 标记（8.7 审批用）。 */
export type LoopTool = ToolDefinition & { sensitive: boolean };

export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "waiting_approval";

export interface StepRecord {
  seq: number;
  type: "model_call" | "tool_call" | "tool_result" | "final";
  startedAt: Date;
  durationMs: number;
  input: unknown;
  output: unknown;
  error: string | null;
  tokens: TokenUsage | null;
  model: string | null;
}

/** sensitive 工具触发审批时挂起的信息（8.7 实装消费路径）。 */
export interface PendingApproval {
  stepSeq: number;
  toolCalls: Array<{ call: ToolCall; sensitive: boolean }>;
}

export interface PersistedRunState {
  status: RunStatus;
  messages: Message[];
  steps: StepRecord[];
  pendingApproval: PendingApproval | null;
  finalOutput: string | null;
  failureReason: string | null;
}

/** 每步持久化边界（design D5 / agent-runtime spec）：core 只面向此接口，Postgres 实现在 worker 侧。 */
export interface RunStore {
  saveStep(step: StepRecord): Promise<void>;
  saveMessages(messages: Message[]): Promise<void>;
  setStatus(
    status: RunStatus,
    opts?: { finalOutput?: string; failureReason?: string; pendingApproval?: PendingApproval | null },
  ): Promise<void>;
  load(): Promise<PersistedRunState>;
}

export interface LoopInput {
  model: ModelRef;
  fallbackModel?: ModelRef | null;
  systemPrompt: string;
  userMessage: string;
  /** 会话历史：新运行时插在系统提示之后、本轮用户消息之前（恢复运行时以持久化消息为准，忽略此参数）。 */
  historyMessages?: Message[];
  tools: LoopTool[];
  policy: RunPolicy;
  modelClient: ModelClient;
  toolExecutor: ToolExecutor;
  store: RunStore;
  /** 所选用模型的上下文窗口（token）；空值不截断（8.5）。 */
  contextWindow?: number | null;
  /** 已批准的敏感工具调用 id（审批后恢复运行时由调用方注入，8.7/11.x）。 */
  approvedToolCallIds?: Iterable<string>;
  signal?: AbortSignal;
  /** 每次模型调用开始时回调（轮次从 1 计，重试同一轮会再次回调），事件通道据此标出增量属于哪一轮 */
  onModelTurnStart?: (turn: number) => void;
  /** 模型正文 / 思考增量，原样透传给实时事件通道 */
  onTextDelta?: (chunk: string) => void;
  onReasoningDelta?: (chunk: string) => void;
}

export interface RunOutcome {
  status: RunStatus;
  finalOutput: string | null;
  failureReason: string | null;
  steps: StepRecord[];
  messages: Message[];
}

const ajv = new Ajv({ allErrors: true });

/** 执行工具前校验参数，返回给模型看的中文错误；合法返回 null。 */
export function validateToolArgs(schema: Record<string, unknown>, args: Record<string, unknown>): string | null {
  let validate;
  try {
    validate = ajv.compile(schema);
  } catch {
    return "工具参数 schema 非法";
  }
  if (validate(args)) return null;
  const errors = validate.errors ?? [];
  const missing = errors
    .filter((e) => e.keyword === "required")
    .map((e) => (e.params as { missingProperty: string }).missingProperty);
  if (missing.length > 0) return `缺少 ${missing.join("、")}`;
  return `参数不合法：${errors.map((e) => `${e.instancePath || "参数"} ${e.message ?? ""}`.trim()).join("；")}`;
}

/**
 * 恢复检测（design 风险条目）：从末尾回溯越过连续的 tool 结果，
 * 找到带工具调用的 assistant，返回其中缺结果的调用；会话已继续则视为无未决。
 */
function unresolvedToolCalls(messages: Message[]): ToolCall[] | null {
  let i = messages.length - 1;
  const resolvedIds = new Set<string>();
  while (i >= 0 && messages[i]!.role === "tool") {
    resolvedIds.add((messages[i] as { toolCallId: string }).toolCallId);
    i -= 1;
  }
  if (i < 0) return null;
  const m = messages[i]!;
  if (m.role !== "assistant" || m.toolCalls.length === 0) return null;
  const missing = m.toolCalls.filter((c) => !resolvedIds.has(c.id));
  return missing.length > 0 ? missing : null;
}

/** 模型重试的指数退避：100ms 起、封顶 5s。 */
const backoffDelay = (attempt: number) => Math.min(100 * 2 ** (attempt - 1), 5_000);

/** 连续工具失败上限（agent-runtime spec「工具错误回喂模型」）。 */
const MAX_CONSECUTIVE_TOOL_FAILURES = 3;

/**
 * 规划循环主体（agent-runtime spec）：模型 → 工具 → 结果 → 模型 → 最终回答；
 * 每步写 store；从持久化状态恢复未决工具调用；运行策略（步数/超时/重试/备选/连续失败/预算）全部在此强制。
 */
export async function runAgentLoop(input: LoopInput): Promise<RunOutcome> {
  const persisted = await input.store.load();
  const steps: StepRecord[] = [...persisted.steps];
  let seq = steps.length;
  const messages: Message[] =
    persisted.messages.length > 0
      ? [...persisted.messages]
      : [
          { role: "system", content: input.systemPrompt },
          ...(input.historyMessages ?? []),
          { role: "user", content: input.userMessage },
        ];

  const modelTools: ToolDefinition[] = input.tools.map(({ sensitive: _sensitive, ...def }) => def);

  const saveStep = (step: Omit<StepRecord, "seq">): StepRecord => {
    const record = { seq: ++seq, ...step };
    steps.push(record);
    return record;
  };

  let executionMs = 0; // 实际执行时长：只累计模型/工具调用本身，退避与审批等待不计
  let modelTurnCount = 0;
  let totalTokens = 0;
  let consecutiveToolFailures = 0;
  let activeModel = input.model;
  let usingFallback = false;
  let retries = 0;
  const approvedCallIds = new Set(input.approvedToolCallIds ?? []);

  const outcome = (status: RunStatus, failureReason: string | null, finalOutput: string | null): RunOutcome => ({
    status,
    finalOutput,
    failureReason,
    steps,
    messages,
  });

  const fail = async (reason: string): Promise<RunOutcome> => {
    await input.store.setStatus("failed", { failureReason: reason });
    return outcome("failed", reason, null);
  };

  // 运行（或审批后恢复）即清除待批准标记；暂停路径稍后覆写为 waiting_approval
  await input.store.setStatus("running", { pendingApproval: null });

  // 恢复路径：上次中断在「模型已请求工具但未执行」
  let pending: ToolCall[] | null = unresolvedToolCalls(messages);

  for (;;) {
    if (pending) {
      for (const call of pending) {
        if (input.policy.timeoutMs > 0 && executionMs > input.policy.timeoutMs) return fail("timeout");
        const tool = input.tools.find((t) => t.name === call.name);
        // 敏感工具审批闸门：未批准则暂停（run-approvals spec）
        if (tool?.sensitive && !approvedCallIds.has(call.id)) {
          const approvalStep = saveStep({
            type: "tool_call",
            startedAt: new Date(),
            durationMs: 0,
            input: { name: call.name, args: call.args, callId: call.id },
            output: null,
            error: null,
            tokens: null,
            model: null,
          });
          await input.store.saveStep(approvalStep);
          await input.store.setStatus("waiting_approval", {
            pendingApproval: { stepSeq: approvalStep.seq, toolCalls: [{ call, sensitive: true }] },
          });
          return outcome("waiting_approval", null, null);
        }
        const toolStart = new Date();
        const t0 = Date.now();
        // 步骤先写 tool_call 再执行（design 风险条目：恢复可见）
        const toolCallStep = saveStep({
          type: "tool_call",
          startedAt: toolStart,
          durationMs: 0,
          input: { name: call.name, args: call.args, callId: call.id },
          output: null,
          error: null,
          tokens: null,
          model: null,
        });
        await input.store.saveStep(toolCallStep);

        let result: ToolResult;
        let executionFailure = false; // 执行失败（不含参数校验回喂）计入连续失败
        if (!tool) {
          result = { ok: false, error: `未知工具: ${call.name}` };
          executionFailure = true;
        } else {
          const invalid = validateToolArgs(tool.inputSchema, call.args);
          if (invalid) {
            result = { ok: false, error: invalid };
          } else {
            // 工具超时：race + 中止信号；胜出后清掉计时器避免误中止
            const controller = new AbortController();
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeoutMs = input.policy.perToolTimeoutMs;
            try {
              const raced = await Promise.race([
                input.toolExecutor.execute(tool, call.args, { timeoutMs, signal: controller.signal, callId: call.id }),
                new Promise<"timeout">((resolve) => {
                  timer = setTimeout(() => {
                    controller.abort();
                    resolve("timeout");
                  }, timeoutMs);
                }),
              ]);
              result =
                raced === "timeout"
                  ? { ok: false, error: `工具超时（${timeoutMs}ms）` }
                  : raced;
            } catch (e) {
              result = { ok: false, error: e instanceof Error ? e.message : String(e) };
            } finally {
              if (timer) clearTimeout(timer);
            }
            executionFailure = !result.ok;
          }
        }
        executionMs += Date.now() - t0;
        const toolResultStep = saveStep({
          type: "tool_result",
          startedAt: new Date(),
          durationMs: Date.now() - t0,
          input: { name: call.name, args: call.args, callId: call.id, ...(result.ref ? { ref: result.ref } : {}) },
          output: result.ok ? result.content : null,
          error: result.ok ? null : result.error,
          tokens: null,
          model: null,
        });
        await input.store.saveStep(toolResultStep);
        messages.push({
          role: "tool",
          toolCallId: call.id,
          name: call.name,
          content: result.ok ? result.content : result.error,
          isError: !result.ok,
        });
        await input.store.saveMessages(messages);

        if (result.ok) {
          consecutiveToolFailures = 0;
        } else if (executionFailure) {
          consecutiveToolFailures += 1;
          if (consecutiveToolFailures >= MAX_CONSECUTIVE_TOOL_FAILURES) return fail("repeated_tool_failures");
        }
      }
      pending = null;
      continue;
    }

    // 模型调用（含重试与备选切换）
    const modelTurn = await callModelWithRetry();
    if (modelTurn === "timeout") return fail("timeout");
    if (modelTurn === null) return fail("model_error");
    if (input.policy.tokenBudget !== null && totalTokens > input.policy.tokenBudget) return fail("budget_exceeded");
    if (modelTurn.toolCalls.length === 0) {
      const finalStep = saveStep({
        type: "final",
        startedAt: new Date(),
        durationMs: 0,
        input: null,
        output: modelTurn.content,
        error: null,
        tokens: null,
        model: activeModel.model,
      });
      await input.store.saveStep(finalStep);
      await input.store.setStatus("succeeded", { finalOutput: modelTurn.content });
      return outcome("succeeded", null, modelTurn.content);
    }
    if (modelTurnCount > input.policy.maxSteps) return fail("step_limit_exceeded");
    pending = modelTurn.toolCalls;
  }

  async function callModelWithRetry(): Promise<ModelTurn | null | "timeout"> {
    for (;;) {
      if (input.policy.timeoutMs > 0 && executionMs > input.policy.timeoutMs) return "timeout";
      const startedAt = new Date();
      const t0 = Date.now();
      try {
        input.onModelTurnStart?.(modelTurnCount + 1);
        const turn = await input.modelClient.complete({
          model: activeModel,
          onTextDelta: input.onTextDelta,
          onReasoningDelta: input.onReasoningDelta,
          // 请求用截断后的消息；runs.messages 始终存完整历史
          messages:
            input.contextWindow != null ? truncateMessages(messages, input.contextWindow) : messages,
          tools: modelTools,
          signal: input.signal,
        });
        executionMs += Date.now() - t0;
        retries = 0;
        modelTurnCount += 1;
        totalTokens += turn.usage.totalTokens;
        const modelStep = saveStep({
          type: "model_call",
          startedAt,
          durationMs: Date.now() - t0,
          input: { messageCount: messages.length },
          output: { content: turn.content, toolCalls: turn.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })), ...(turn.reasoning ? { reasoning: turn.reasoning } : {}) },
          error: null,
          tokens: turn.usage,
          model: activeModel.model,
        });
        await input.store.saveStep(modelStep);
        messages.push({ role: "assistant", content: turn.content, toolCalls: turn.toolCalls });
        await input.store.saveMessages(messages);
        return turn;
      } catch (e) {
        executionMs += Date.now() - t0;
        const message = e instanceof Error ? e.message : String(e);
        const errorStep = saveStep({
          type: "model_call",
          startedAt,
          durationMs: Date.now() - t0,
          input: { messageCount: messages.length },
          output: null,
          error: message,
          tokens: null,
          model: activeModel.model,
        });
        await input.store.saveStep(errorStep);
        const retryable = e instanceof ModelError && e.retryable;
        if (retryable && retries < input.policy.maxRetries) {
          retries += 1;
          await new Promise((r) => setTimeout(r, backoffDelay(retries)));
          continue;
        }
        if (retryable && input.fallbackModel && !usingFallback) {
          activeModel = input.fallbackModel; // 该次及后续模型调用使用备选；只切一次
          usingFallback = true;
          retries = 0;
          continue;
        }
        return null;
      }
    }
  }
}
