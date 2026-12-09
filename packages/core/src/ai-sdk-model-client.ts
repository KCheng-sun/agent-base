import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  APICallError,
  generateText,
  jsonSchema,
  type LanguageModel,
  type ModelMessage,
  type Telemetry,
} from "ai";
import {
  ModelError,
  type CompleteInput,
  type Message,
  type ModelClient,
  type ModelTurn,
  type ProviderConfig,
} from "./model-client";

/** 唯一知道 AI SDK 供应商工厂的地方。 */
export function createLanguageModel(provider: ProviderConfig, model: string): LanguageModel {
  switch (provider.type) {
    case "openai-compatible":
      return createOpenAICompatible({ name: provider.name, baseURL: provider.baseUrl, apiKey: provider.apiKey }).chatModel(model);
    case "anthropic":
      return createAnthropic({ baseURL: provider.baseUrl, apiKey: provider.apiKey })(model);
    case "openai":
      return createOpenAI({ baseURL: provider.baseUrl, apiKey: provider.apiKey }).chat(model);
    default:
      throw new Error(`不支持的供应商类型：${String((provider as { type: unknown }).type)}`);
  }
}

/** AI SDK 7 要求 system 消息走 instructions 选项，不能混在 messages 里。 */
function splitInstructions(messages: Message[]): { instructions: string; messages: ModelMessage[] } {
  const instructions: string[] = [];
  const out: ModelMessage[] = [];
  for (const m of messages) {
    switch (m.role) {
      case "system":
        instructions.push(m.content);
        break;
      case "user":
        out.push({ role: "user", content: m.content });
        break;
      case "assistant": {
        const content: Array<Record<string, unknown>> = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const tc of m.toolCalls) {
          content.push({ type: "tool-call", toolCallId: tc.id, toolName: tc.name, input: tc.args });
        }
        out.push({ role: "assistant", content } as ModelMessage);
        break;
      }
      case "tool": {
        // 工具结果放在 role=tool 的消息里；连续的 tool 消息合并进同一条
        const part = { type: "tool-result" as const, toolCallId: m.toolCallId, toolName: m.name, output: { type: "text" as const, value: m.content } };
        const last = out[out.length - 1];
        if (last && last.role === "tool") {
          (last.content as unknown[]).push(part);
        } else {
          out.push({ role: "tool", content: [part] });
        }
        break;
      }
    }
  }
  return { instructions: instructions.join("\n\n"), messages: out };
}

function toModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  if (APICallError.isInstance(e)) {
    const status = e.statusCode;
    const retryable = e.isRetryable === true || status === undefined || status === 429 || (status !== null && status >= 500);
    // 有的网关把错误包在 HTTP 200 里（响应体不符合协议），SDK 只报「Invalid JSON response」：带上响应体片段才看得出原因
    const body = status !== undefined && status >= 200 && status < 300 && typeof e.responseBody === "string" ? `｜响应：${e.responseBody.slice(0, 200)}` : "";
    return new ModelError(`模型调用失败（${status ?? "网络错误"}）：${e.message}${body}`, retryable ?? false, status ?? undefined);
  }
  if (e instanceof Error && /fetch|ECONN|ETIMEDOUT|network/i.test(e.message)) {
    return new ModelError(`模型网络错误：${e.message}`, true);
  }
  return new ModelError(`模型调用失败：${(e as Error)?.message ?? String(e)}`, false);
}

export interface AiSdkModelClientOptions {
  /** v7 telemetry：集成（如 worker 的 OTel 桥）与 functionId。 */
  telemetry?: { functionId?: string; integrations?: Telemetry[] };
}

export class AiSdkModelClient implements ModelClient {
  constructor(private readonly options?: AiSdkModelClientOptions) {}

  async complete(input: CompleteInput): Promise<ModelTurn> {
    const { model, messages, tools, signal } = input;
    const languageModel = createLanguageModel(model.provider, model.model);
    const toolSet = Object.fromEntries(
      tools.map((t) => [t.name, { description: t.description, inputSchema: jsonSchema(t.inputSchema) }]),
    );
    const { instructions, messages: modelMessages } = splitInstructions(messages);
    try {
      const result = await generateText({
        ...(this.options?.telemetry
          ? { telemetry: { isEnabled: true, functionId: this.options.telemetry.functionId, integrations: this.options.telemetry.integrations } }
          : {}),
        model: languageModel,
        instructions,
        messages: modelMessages,
        tools: toolSet,
        // 重试与备选模型由运行循环负责（指数退避、fallbackModel），SDK 自己不要重试
        maxRetries: 0,
        abortSignal: signal,
      });
      const toolCalls = result.content
        .filter((c): c is Extract<typeof c, { type: "tool-call" }> => c.type === "tool-call")
        .map((c) => ({
          id: c.toolCallId,
          name: c.toolName,
          args: (c.input ?? {}) as Record<string, unknown>,
          rawArgs: JSON.stringify(c.input ?? {}),
        }));
      const text = result.content
        .filter((c): c is Extract<typeof c, { type: "text" }> => c.type === "text")
        .map((c) => c.text)
        .join("");
      const usage = {
        promptTokens: result.usage.inputTokens ?? 0,
        completionTokens: result.usage.outputTokens ?? 0,
        totalTokens: result.usage.totalTokens ?? 0,
      };
      const finishReason =
        result.finishReason === "stop" || result.finishReason === "length"
          ? result.finishReason
          : result.finishReason === "tool-calls"
            ? "tool_calls"
            : "other";
      return { content: text, toolCalls, usage, finishReason };
    } catch (e) {
      throw toModelError(e);
    }
  }
}
