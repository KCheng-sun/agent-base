import type { CompleteInput, ModelClient, ModelTurn, ToolCall, ToolDefinition, ToolExecutor, ToolResult } from "../src/model-client.ts";
import { EMPTY_USAGE } from "../src/model-client.ts";

/** 快捷构造一次模型回合。 */
export function turn(overrides: Partial<ModelTurn> = {}): ModelTurn {
  return { content: "", toolCalls: [], usage: EMPTY_USAGE, finishReason: "stop", ...overrides };
}

/** 快捷构造一个工具调用（rawArgs 由 JSON 序列化得出）。 */
export function toolCall(name: string, args: Record<string, unknown>, id = `${name}-${Math.random().toString(36).slice(2, 8)}`): ToolCall {
  return { id, name, args, rawArgs: JSON.stringify(args) };
}

/** 按次脚本化的假模型：script 依次消费，Error 直接抛出。 */
export class FakeModelClient implements ModelClient {
  readonly calls: Array<{ model: string; messages: unknown[]; tools: ToolDefinition[] }> = [];
  private readonly script: Array<ModelTurn | Error>;

  constructor(script: Array<ModelTurn | Error>) {
    this.script = [...script];
  }

  async complete(input: CompleteInput): Promise<ModelTurn> {
    this.calls.push({ model: input.model.model, messages: structuredClone(input.messages), tools: structuredClone(input.tools) });
    const next = this.script.shift();
    if (next === undefined) throw new Error("FakeModelClient 脚本耗尽");
    if (next instanceof Error) throw next;
    // 带 reasoning 的轮次触发流式回调，供「循环透传增量」的用例断言顺序
    if (next.reasoning) {
      input.onTextDelta?.("a");
      input.onReasoningDelta?.(next.reasoning);
    }
    return next;
  }
}

/** 假工具脚本：固定结果（可延迟），或 "hang" 永不返回。 */
export type FakeToolScript = { result: ToolResult; delayMs?: number } | "hang";

/**
 * 可脚本化的假工具执行器：传队列按次消费（耗尽默认成功 "ok"），
 * 或传函数按工具名与参数决定结果。
 */
export class FakeToolExecutor implements ToolExecutor {
  readonly calls: Array<{ tool: string; args: Record<string, unknown> }> = [];

  constructor(private readonly script: FakeToolScript[] | ((toolName: string, args: Record<string, unknown>) => FakeToolScript)) {}

  async execute(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<ToolResult> {
    this.calls.push({ tool: tool.name, args: structuredClone(args) });
    const next =
      typeof this.script === "function"
        ? this.script(tool.name, args)
        : (this.script.shift() ?? { result: { ok: true, content: "ok" } as ToolResult });
    if (next === "hang") return new Promise<ToolResult>(() => {});
    if (next.delayMs) await new Promise((r) => setTimeout(r, next.delayMs));
    void opts;
    return next.result;
  }
}

import type { PendingApproval, PersistedRunState, RunStore, RunStatus, StepRecord } from "../src/agent-loop.ts";
import type { Message } from "../src/model-client.ts";

/** 内存 RunStore：单测用；setKilled 模拟 worker 中断。 */
export class InMemoryRunStore implements RunStore {
  status: RunStatus = "queued";
  messages: Message[] = [];
  steps: StepRecord[] = [];
  finalOutput: string | null = null;
  failureReason: string | null = null;
  pendingApproval: PendingApproval | null = null;
  private killed = false;

  private assertAlive() {
    if (this.killed) throw new Error("store 已被杀死（模拟 worker 崩溃）");
  }

  async saveStep(step: StepRecord): Promise<void> {
    this.assertAlive();
    this.steps.push(structuredClone(step));
  }
  async saveMessages(messages: Message[]): Promise<void> {
    this.assertAlive();
    this.messages = structuredClone(messages);
  }
  async setStatus(
    status: RunStatus,
    opts?: { finalOutput?: string; failureReason?: string; pendingApproval?: PendingApproval | null },
  ): Promise<void> {
    this.assertAlive();
    this.status = status;
    if (opts?.finalOutput !== undefined) this.finalOutput = opts.finalOutput;
    if (opts?.failureReason !== undefined) this.failureReason = opts.failureReason;
    if (opts?.pendingApproval !== undefined) this.pendingApproval = opts.pendingApproval;
  }
  async load(): Promise<PersistedRunState> {
    return structuredClone({
      status: this.status,
      messages: this.messages,
      steps: this.steps,
      pendingApproval: this.pendingApproval,
      finalOutput: this.finalOutput,
      failureReason: this.failureReason,
    });
  }
  kill() {
    this.killed = true;
  }
  /** 模拟 worker 重启后复用同一持久化状态。 */
  revive() {
    this.killed = false;
  }
}
