import { estimateTokens, messageTokens } from "./context-truncation";
import type { Message, ModelClient, ModelRef } from "./model-client";

/** 摘要请求的标记：桩模型据此确定性返回，也便于日志识别。 */
export const SUMMARY_PROMPT_MARKER = "[AGENT_BASE_SUMMARY]";

/** 超过上下文窗口的这个比例就触发滚动摘要（design D6）。 */
export const SUMMARY_TRIGGER_RATIO = 0.7;

export interface HistoryRound {
  input: string;
  output: string;
}

export interface SummarizeHistoryInput {
  modelClient: ModelClient;
  model: ModelRef;
  existingSummary: string | null;
  /** 本次要折叠进摘要的历史轮次（已按时间升序、整轮）。 */
  rounds: HistoryRound[];
  /** 已折叠轮数（用于提示词里的轮次编号）。 */
  alreadySummarizedRounds?: number;
  signal?: AbortSignal;
}

/** 失败返回 null：调用方保留旧摘要，不让摘要打断主运行。 */
export async function summarizeHistory(params: SummarizeHistoryInput): Promise<string | null> {
  const start = (params.alreadySummarizedRounds ?? 0) + 1;
  const end = start + params.rounds.length - 1;
  const systemPrompt = [
    SUMMARY_PROMPT_MARKER,
    "你是对话摘要助手。请把「现有摘要」与「新增对话轮次」合并成一段简洁的中文摘要，保留对后续对话有用的事实、偏好、决定与未完成事项；不要臆测，不要评价。",
    "只输出摘要正文，不要标题、不要前后缀。",
  ].join("\n");
  const userParts = [
    params.existingSummary ? `## 现有摘要\n${params.existingSummary}` : "## 现有摘要\n（无）",
    `## 新增对话轮次（第 ${start}–${end} 轮）\n${params.rounds.map((r, i) => `第 ${start + i} 轮\n用户：${r.input}\n助手：${r.output}`).join("\n\n")}`,
    "## 要求\n输出更新后的完整摘要。",
  ].join("\n\n");
  try {
    const out = await params.modelClient.complete({
      model: params.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userParts },
      ],
      tools: [],
      signal: params.signal,
    });
    const text = out.content.trim();
    return text || null;
  } catch {
    return null;
  }
}

export interface SummaryPlan {
  /** 要折叠的轮数（从最早开始）。 */
  foldRounds: number;
  /** 折叠后仍保留在历史里的消息（成对 user/assistant）。 */
  remainingHistory: Message[];
}

const groupRounds = (history: Message[]): Message[][] => {
  const groups: Message[][] = [];
  for (let i = 0; i < history.length; i++) {
    const u = history[i]!;
    if (u.role === "user" && history[i + 1]?.role === "assistant") {
      groups.push([u, history[i + 1]!]);
      i += 1;
    } else {
      groups.push([u]);
    }
  }
  return groups;
};

/**
 * 判断是否需要折叠以及折叠多少轮：估算「系统提示 + 现有摘要 + 候选历史 + 本次输入」，
 * 超过 contextWindow × 0.7 时从最早的整轮开始折叠，直到低于阈值（至少 1 轮）。
 * 返回 null 表示不需要折叠。
 */
export function planSummaryFold(input: {
  systemPrompt: string;
  existingSummary: string | null;
  historyMessages: Message[];
  currentUserMessage: string;
  contextWindow: number;
}): SummaryPlan | null {
  const { historyMessages } = input;
  if (historyMessages.length === 0) return null;
  const groups = groupRounds(historyMessages);
  const fixed = estimateTokens(input.systemPrompt) + (input.existingSummary ? estimateTokens(input.existingSummary) : 0) + estimateTokens(input.currentUserMessage);
  const costFrom = (gi: number) => groups.slice(gi).reduce((s, g) => s + g.reduce((x, m) => x + messageTokens(m), 0), 0);
  const threshold = input.contextWindow * SUMMARY_TRIGGER_RATIO;
  if (fixed + costFrom(0) <= threshold) return null;
  // 全部折叠仍超阈值也只折叠到头（剩下的历史交给上下文截断）
  for (let fold = 1; fold <= groups.length; fold++) {
    if (fixed + costFrom(fold) <= threshold) {
      return { foldRounds: fold, remainingHistory: groups.slice(fold).flat() };
    }
  }
  return { foldRounds: groups.length, remainingHistory: [] };
}

/** 把摘要拼到系统提示末尾（spec「摘要注入位置」）。 */
export function applySummaryToSystemPrompt(systemPrompt: string, summary: string | null, summarizedRounds: number): string {
  if (!summary || summarizedRounds <= 0) return systemPrompt;
  return `${systemPrompt}\n\n# 此前对话摘要（第 1–${summarizedRounds} 轮）\n${summary}`;
}
