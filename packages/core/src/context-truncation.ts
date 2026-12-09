import type { Message } from "./model-client.ts";

/**
 * 保守 token 估算（design D10，不引入分词器）：
 * CJK 每字符按 1 token，其余约 4 字符 1 token——宁可高估触发早截断，不冒超窗风险。
 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.ceil(other / 4);
}

/** 单条消息的估算：正文 + 工具调用的参数序列化开销。 */
export function messageTokens(m: Message): number {
  if (m.role === "assistant") {
    return (
      estimateTokens(m.content) +
      m.toolCalls.reduce((sum, c) => sum + estimateTokens(JSON.stringify(c.args)) + 8, 0)
    );
  }
  return estimateTokens(m.content) + (m.role === "tool" ? 8 : 0);
}

/** 截断的安全余量：估算偏差、回复生成、工具结果附加的缓冲。 */
const SAFETY_MARGIN_TOKENS = 512;

/**
 * 上下文窗口截断（agent-runtime spec）：请求超窗时从最早的非系统消息开始移除；
 * 系统提示永不截断；最新一条消息至少保留（否则请求无意义）。
 */
export function truncateMessages(messages: Message[], contextWindowTokens: number): Message[] {
  const system = messages.find((m) => m.role === "system") ?? null;
  const rest = messages.filter((m) => m.role !== "system");
  if (rest.length === 0) return system ? [system] : [];
  const budget =
    contextWindowTokens - SAFETY_MARGIN_TOKENS - (system ? messageTokens(system) : 0);
  if (budget <= 0) return system ? [system, rest[rest.length - 1]!] : [rest[rest.length - 1]!];

  let used = 0;
  let keepFrom = rest.length - 1; // 至少保留最新
  for (let i = rest.length - 1; i >= 0; i--) {
    const cost = messageTokens(rest[i]!);
    if (used + cost > budget) break;
    used += cost;
    keepFrom = i;
  }
  return system ? [system, ...rest.slice(keepFrom)] : rest.slice(keepFrom);
}
