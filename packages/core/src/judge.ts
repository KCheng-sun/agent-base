import { z } from "zod";
import type { ModelClient, ModelRef } from "./model-client";

export const JUDGE_PROMPT_MARKER = "[AGENT_BASE_EVAL_JUDGE]";

export const DEFAULT_JUDGE_RUBRIC =
  "从准确性、完整性与相关性三个维度综合评价智能体的回答质量：5 分完全准确完整；4 分基本准确偶有瑕疵；3 分部分正确但遗漏关键点；2 分有明显错误或偏题；1 分完全错误或答非所问。";

const judgeOutputSchema = z.object({
  score: z.number().int().min(1).max(5),
  reason: z.string().trim().min(1),
});

export interface JudgeScoreInput {
  modelClient: ModelClient;
  judge: ModelRef;
  rubric?: string;
  input: string;
  expected?: string | null;
  output: string;
  signal?: AbortSignal;
}

export interface JudgeScoreResult {
  score: number | null;
  reason: string;
}

function parseJudgeOutput(raw: string): { score: number; reason: string } | null {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    const res = judgeOutputSchema.safeParse(parsed);
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

export async function judgeScore(params: JudgeScoreInput): Promise<JudgeScoreResult> {
  const rubric = params.rubric?.trim() || DEFAULT_JUDGE_RUBRIC;
  const systemPrompt = [
    JUDGE_PROMPT_MARKER,
    "你是严格、客观的评测裁判。请根据给定评分标准为智能体的回答打分。",
    '你必须只输出一个合法 JSON 对象，格式为 {"score": 1-5的整数, "reason": "简短中文理由"}，不要输出任何额外解释或前后缀。',
  ].join("\n");

  const userParts = [`## 评分标准\n${rubric}`, `## 用户输入\n${params.input}`];
  if (params.expected && params.expected.trim()) {
    userParts.push(`## 参考答案\n${params.expected}`);
  }
  userParts.push(`## 待评输出\n${params.output}`);
  const userContent = userParts.join("\n\n");

  for (let attempt = 0; attempt < 2; attempt++) {
    const messages =
      attempt === 0
        ? [
            { role: "system" as const, content: systemPrompt },
            { role: "user" as const, content: userContent },
          ]
        : [
            { role: "system" as const, content: systemPrompt },
            {
              role: "user" as const,
              content: `${userContent}\n\n上次输出无法解析，请严格只输出 {"score": 1-5整数, "reason": "..."} 的纯 JSON。`,
            },
          ];
    try {
      const turn = await params.modelClient.complete({
        model: params.judge,
        messages,
        tools: [],
        signal: params.signal,
      });
      const parsed = parseJudgeOutput(turn.content);
      if (parsed) return parsed;
    } catch {
      // 模型错误与解析失败同等重试一次，仍失败降级
    }
  }

  return { score: null, reason: "评审输出无法解析" };
}
