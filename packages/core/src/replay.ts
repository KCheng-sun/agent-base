import type { StepRecord } from "./agent-loop";
import type { Message, ToolCall } from "./model-client";

export class ReplayStepError extends Error {}

/**
 * 按步骤顺序重放，把会话消息重建到 `targetSeq` 执行之前的精确状态：
 * - 只能从 `model_call` 或 `tool_call` 重跑（其它类型抛 ReplayStepError）
 * - 忽略带 `error` 的失败 `model_call`（模型重试尝试未进入 messages）
 * - 每个成功 `model_call` 产出一条 assistant 消息
 * - 每个 `tool_result` 产出一条 tool 消息：优先用步骤里的 `callId`，旧数据缺 `callId` 时按顺序配对上一条 assistant 的 toolCalls
 * - 停在 `targetSeq` 之前：对 `model_call` 不含该次模型输出；对 `tool_call` 不含该工具及之后的结果（runAgentLoop 的 unresolvedToolCalls 会从这里续跑）
 */
export function replayMessagesBeforeStep(
  baseMessages: Message[],
  steps: ReadonlyArray<Pick<StepRecord, "seq" | "type" | "input" | "output" | "error">>,
  targetSeq: number,
): Message[] {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  const target = ordered.find((s) => s.seq === targetSeq);
  if (!target) throw new ReplayStepError(`步骤 #${targetSeq} 不存在`);
  if (target.type !== "model_call" && target.type !== "tool_call") {
    throw new ReplayStepError("只能从模型调用（model_call）或工具调用（tool_call）节点重跑");
  }

  const messages: Message[] = [...baseMessages];
  let lastToolCalls: ToolCall[] = [];
  let legacyCursor = 0;

  for (const s of ordered) {
    if (s.seq >= targetSeq) break;

    if (s.type === "model_call") {
      if (s.error) continue;
      const out = (s.output ?? {}) as { content?: string; toolCalls?: ToolCall[] };
      const toolCalls = Array.isArray(out.toolCalls) ? out.toolCalls : [];
      messages.push({
        role: "assistant",
        content: typeof out.content === "string" ? out.content : "",
        toolCalls,
      });
      lastToolCalls = toolCalls;
      legacyCursor = 0;
    } else if (s.type === "tool_result") {
      const inp = (s.input ?? {}) as { name?: string; callId?: string };
      let callId = typeof inp.callId === "string" && inp.callId ? inp.callId : "";
      if (!callId) {
        // 兼容历史运行（未写 callId）：按顺序回退配对上一条 assistant 的 toolCalls
        const fallback = lastToolCalls[legacyCursor];
        callId = fallback?.id ?? `legacy-${s.seq}`;
      }
      legacyCursor++;
      const isError = Boolean(s.error);
      const content = isError
        ? s.error!
        : typeof s.output === "string"
          ? s.output
          : s.output == null
            ? ""
            : JSON.stringify(s.output);
      messages.push({
        role: "tool",
        toolCallId: callId,
        name: inp.name ?? "",
        content,
        isError,
      });
    }
  }

  return messages;
}
