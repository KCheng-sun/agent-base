/**
 * 模型与工具的薄边界（design D6）：循环、策略、测试只面向这些类型，
 * AI SDK / MCP SDK 各自只在唯一一个实现类里出现。
 */

export type ProviderType = "openai-compatible" | "anthropic" | "openai";

export interface ProviderConfig {
  id?: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  /** 明文密钥，仅在执行点解密后出现 */
  apiKey: string;
}

export interface ModelRef {
  provider: ProviderConfig;
  model: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** 模型给出的原始参数字符串，参数非法时也要能回看 */
  rawArgs: string;
}

export type Message =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean };

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type FinishReason = "stop" | "tool_calls" | "length" | "other";

export interface ModelTurn {
  content: string;
  toolCalls: ToolCall[];
  usage: TokenUsage;
  finishReason: FinishReason;
  /** 模型的思考过程（供应商返回 reasoning 时才有） */
  reasoning?: string;
}

export interface CompleteInput {
  model: ModelRef;
  messages: Message[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
  /** 正文增量，在流式生成过程中逐块调用 */
  onTextDelta?: (chunk: string) => void;
  /** 思考增量，在流式生成过程中逐块调用 */
  onReasoningDelta?: (chunk: string) => void;
}

export interface ModelClient {
  complete(input: CompleteInput): Promise<ModelTurn>;
}

/** retryable = 限流 / 服务端错误 / 网络错误，循环据此退避重试。 */
export class ModelError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

/**
 * 工具结果。ref：可选的关联引用（如子智能体运行 id），落到 tool_result 步骤供流程图懒加载。
 */
export type ToolResult = { ok: true; content: string; ref?: Record<string, unknown> } | { ok: false; error: string; ref?: Record<string, unknown> };

export interface ToolExecutor {
  execute(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    opts: { timeoutMs: number; signal?: AbortSignal; callId?: string },
  ): Promise<ToolResult>;
}

export function addUsage(a: TokenUsage, b: Partial<TokenUsage>): TokenUsage {
  return {
    promptTokens: a.promptTokens + (b.promptTokens ?? 0),
    completionTokens: a.completionTokens + (b.completionTokens ?? 0),
    totalTokens: a.totalTokens + (b.totalTokens ?? 0),
  };
}

export const EMPTY_USAGE: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
