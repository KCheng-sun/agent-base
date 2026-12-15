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
 * 把非系统消息切成不可再分的组（design D6 安全截断）：
 * `user` 单独一组；不带 toolCalls 的 `assistant` 单独一组；
 * 带 toolCalls 的 `assistant` 与紧随其后的对应 `tool` 消息为同一组——拆开会让请求里出现没有来源的 tool 结果。
 */
export function messageGroups(messages: Message[]): Message[][] {
  const groups: Message[][] = [];
  for (const m of messages) {
    if (m.role === "system") {
      groups.push([m]);
    } else if (m.role === "tool" && groups.length > 0 && groups[groups.length - 1]!.some((x) => x.role === "assistant")) {
      groups[groups.length - 1]!.push(m);
    } else if (m.role === "assistant" && m.toolCalls.length > 0) {
      groups.push([m]);
    } else {
      groups.push([m]);
    }
  }
  return groups;
}

/**
 * 上下文窗口截断（agent-runtime spec）：请求超窗时从最早的整组开始移除；
 * 系统提示永不截断；最后一条 `user`（当前轮输入）及其之后的全部消息至少保留；
 * assistant + tool 配对绝不拆开（单组就超窗时仍整组保留，宁可超窗也不发残缺请求）。
 */
export function truncateMessages(messages: Message[], contextWindowTokens: number): Message[] {
  const system = messages.find((m) => m.role === "system") ?? null;
  const rest = messages.filter((m) => m.role !== "system");
  if (rest.length === 0) return system ? [system] : [];
  const budget =
    contextWindowTokens - SAFETY_MARGIN_TOKENS - (system ? messageTokens(system) : 0);
  // 当前轮输入：最后一条 user 及其后全部（即使超窗也保留，否则请求无意义）
  const lastUser = rest.findLastIndex((m) => m.role === "user");
  const mustKeepFrom = lastUser >= 0 ? lastUser : rest.length - 1;
  const mandatory = rest.slice(mustKeepFrom);
  const mandatoryGroups = messageGroups(mandatory);
  if (budget <= 0 || mandatoryGroups.reduce((s, g) => s + groupTokens(g), 0) >= budget) {
    return system ? [system, ...mandatory] : mandatory;
  }

  // 把强制保留部分向前按组扩展，直到放不下（rest 已不含 system）
  const groups = messageGroups(rest);
  const keepGroups: Message[][] = [];
  let used = 0;
  for (const g of mandatoryGroups) {
    keepGroups.push(g);
    used += groupTokens(g);
  }
  let gi = groups.findIndex((g) => g[0] === mandatoryGroups[0]![0]);
  for (gi -= 1; gi >= 0; gi--) {
    const cost = groupTokens(groups[gi]!);
    if (used + cost > budget) break;
    used += cost;
    keepGroups.unshift(groups[gi]!);
  }
  return system ? [system, ...keepGroups.flat()] : keepGroups.flat();
}

const groupTokens = (g: Message[]): number => g.reduce((s, m) => s + messageTokens(m), 0);
