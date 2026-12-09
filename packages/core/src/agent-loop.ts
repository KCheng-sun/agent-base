import Ajv from "ajv";
import type { Message, ModelRef, ModelClient, TokenUsage, ToolCall, ToolDefinition, ToolExecutor, ToolResult } from "./model-client.ts";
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
  tools: LoopTool[];
  policy: RunPolicy;
  modelClient: ModelClient;
  toolExecutor: ToolExecutor;
  store: RunStore;
  signal?: AbortSignal;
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

/** 恢复检测：消息历史以带工具调用的 assistant 结尾且没有对应结果（design D5 风险条目）。 */
function unresolvedToolCalls(messages: Message[]): ToolCall[] | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant" || last.toolCalls.length === 0) return null;
  const callIds = new Set(last.toolCalls.map((c) => c.id));
  // 历史里已存在的 tool 结果
  for (const m of messages) {
    if (m.role === "tool" && callIds.has(m.toolCallId)) return null;
  }
  return last.toolCalls;
}

/**
 * 规划循环主体（agent-runtime spec「规划循环」）：
 * 模型 → 工具 → 结果 → 模型 → 最终回答；每步写 store；从持久化状态恢复未决工具调用。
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
          { role: "user", content: input.userMessage },
        ];

  const modelTools: ToolDefinition[] = input.tools.map(({ sensitive: _sensitive, ...def }) => def);

  const saveStep = (step: Omit<StepRecord, "seq">): StepRecord => {
    const record = { seq: ++seq, ...step };
    steps.push(record);
    return record;
  };

  await input.store.setStatus("running");

  // 恢复路径：上次中断在「模型已请求工具但未执行」
  let pending: ToolCall[] | null = unresolvedToolCalls(messages);

  for (;;) {
    if (pending) {
      for (const call of pending) {
        const toolStart = new Date();
        const t0 = Date.now();
        // 步骤先写 tool_call 再执行（design 风险条目：恢复可见）
        const toolCallStep = saveStep({
          type: "tool_call",
          startedAt: toolStart,
          durationMs: 0,
          input: { name: call.name, args: call.args },
          output: null,
          error: null,
          tokens: null,
          model: null,
        });
        await input.store.saveStep(toolCallStep);

        const tool = input.tools.find((t) => t.name === call.name);
        let result: ToolResult;
        if (!tool) {
          result = { ok: false, error: `未知工具: ${call.name}` };
        } else {
          const invalid = validateToolArgs(tool.inputSchema, call.args);
          result = invalid
            ? { ok: false, error: invalid }
            : await input.toolExecutor.execute(tool, call.args, {
                timeoutMs: input.policy.perToolTimeoutMs,
                signal: input.signal,
              });
        }
        const durationMs = Date.now() - t0;
        const toolResultStep = saveStep({
          type: "tool_result",
          startedAt: new Date(),
          durationMs,
          input: { name: call.name },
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
      }
      pending = null;
      continue;
    }

    const startedAt = new Date();
    const t0 = Date.now();
    const turn = await input.modelClient.complete({
      model: input.model,
      messages,
      tools: modelTools,
      signal: input.signal,
    });
    const modelStep = saveStep({
      type: "model_call",
      startedAt,
      durationMs: Date.now() - t0,
      input: { messageCount: messages.length },
      output: { content: turn.content, toolCalls: turn.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })) },
      error: null,
      tokens: turn.usage,
      model: input.model.model,
    });
    await input.store.saveStep(modelStep);
    messages.push({ role: "assistant", content: turn.content, toolCalls: turn.toolCalls });
    await input.store.saveMessages(messages);

    if (turn.toolCalls.length === 0) {
      const finalStep = saveStep({
        type: "final",
        startedAt: new Date(),
        durationMs: 0,
        input: null,
        output: turn.content,
        error: null,
        tokens: null,
        model: null,
      });
      await input.store.saveStep(finalStep);
      await input.store.setStatus("succeeded", { finalOutput: turn.content });
      return { status: "succeeded", finalOutput: turn.content, failureReason: null, steps, messages };
    }
    pending = turn.toolCalls;
  }
}
