import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  APICallError,
  streamText,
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

/**
 * 每次模型调用一个：留住「HTTP 200 但不是事件流」的响应体。
 * 有的网关把错误包在 200 的 JSON 里，流式解析只会报「没有 finish reason」，不留这份就没法排错。
 */
class ResponseCapture {
  jsonBody: string | undefined;
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const res = await globalThis.fetch(input, init);
    if (res.ok && !res.headers.get("content-type")?.includes("text/event-stream")) this.jsonBody = await res.clone().text();
    return res;
  };
}

/** 唯一知道 AI SDK 供应商工厂的地方。 */
export function createLanguageModel(provider: ProviderConfig, model: string, fetch?: typeof globalThis.fetch): LanguageModel {
  switch (provider.type) {
    case "openai-compatible":
      return createOpenAICompatible({ name: provider.name, baseURL: provider.baseUrl, apiKey: provider.apiKey, fetch }).chatModel(model);
    case "anthropic":
      return createAnthropic({ baseURL: provider.baseUrl, apiKey: provider.apiKey, fetch })(model);
    case "openai":
      return createOpenAI({ baseURL: provider.baseUrl, apiKey: provider.apiKey, fetch }).chat(model);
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

function toModelError(e: unknown, jsonBody?: string): ModelError {
  if (e instanceof ModelError) return e;
  if (APICallError.isInstance(e)) {
    const status = e.statusCode;
    const retryable = e.isRetryable === true || status === undefined || status === 429 || (status !== null && status >= 500);
    // 有的网关把错误包在 HTTP 200 里（响应体不符合协议），SDK 只报「Invalid JSON response」：带上响应体片段才看得出原因
    const body = status !== undefined && status >= 200 && status < 300 && typeof e.responseBody === "string" ? `｜响应：${e.responseBody.slice(0, 200)}` : "";
    return new ModelError(`模型调用失败（${status ?? "网络错误"}）：${e.message}${body}`, retryable ?? false, status ?? undefined);
  }
  if (jsonBody !== undefined) {
    return new ModelError(`模型调用失败（200）：${(e as Error)?.message ?? String(e)}｜响应：${jsonBody.slice(0, 200)}`, false, 200);
  }
  // 流在 finish reason 之前断开 = 连接被掐断，可重试
  if (e instanceof Error && /fetch|ECONN|ETIMEDOUT|network|stream ended/i.test(e.message)) {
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
    const capture = new ResponseCapture();
    const languageModel = createLanguageModel(model.provider, model.model, capture.fetch);
    const toolSet = Object.fromEntries(
      tools.map((t) => [t.name, { description: t.description, inputSchema: jsonSchema(t.inputSchema) }]),
    );
    const { instructions, messages: modelMessages } = splitInstructions(messages);
    try {
      const result = streamText({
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
      // 逐块消费：正文 / 思考增量实时回调给调用方，工具调用累积，流内错误转为 ModelError
      const toolCalls: ModelTurn["toolCalls"] = [];
      let content = "";
      let reasoning: string | undefined;
      for await (const part of result.fullStream) {
        if (part.type === "text-delta") {
          content += part.text;
          input.onTextDelta?.(part.text);
        } else if (part.type === "reasoning-delta") {
          reasoning = (reasoning ?? "") + part.text;
          input.onReasoningDelta?.(part.text);
        } else if (part.type === "tool-call") {
          toolCalls.push({
            id: part.toolCallId,
            name: part.toolName,
            args: (part.input ?? {}) as Record<string, unknown>,
            rawArgs: JSON.stringify(part.input ?? {}),
          });
        } else if (part.type === "error") {
          throw toModelError(part.error, capture.jsonBody);
        }
      }
      const [usageRaw, finishReasonRaw] = await Promise.all([result.usage, result.finishReason]);
      const usage = {
        promptTokens: usageRaw.inputTokens ?? 0,
        completionTokens: usageRaw.outputTokens ?? 0,
        totalTokens: usageRaw.totalTokens ?? 0,
      };
      const finishReason =
        finishReasonRaw === "stop" || finishReasonRaw === "length"
          ? finishReasonRaw
          : finishReasonRaw === "tool-calls"
            ? "tool_calls"
            : "other";
      return { content, toolCalls, usage, finishReason, ...(reasoning ? { reasoning } : {}) };
    } catch (e) {
      throw toModelError(e, capture.jsonBody);
    }
  }
}
