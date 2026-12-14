import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";

// worker 通过流式接口调用模型（stream: true）：桩必须回 SSE，回 JSON 会被判为协议错误。
// 分块顺序与 packages/stub-model 一致：思考 → 空的 assistant 角色 → 正文 → tool_calls → finish → usage → [DONE]。

export interface ChatScript {
  reasoning?: string;
  content?: string;
  toolCalls?: Array<{ id: string; name: string; args: unknown }>;
}

const split = (s: string) => Array.from(s).reduce<string[]>((out, _, i) => (i % 4 === 0 ? [...out, Array.from(s).slice(i, i + 4).join("")] : out), []);

const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: randomUUID(),
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "chat",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

const TAIL = [
  `data: ${JSON.stringify({ id: randomUUID(), object: "chat.completion.chunk", created: 0, model: "chat", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`,
  "data: [DONE]\n\n",
];

/** 一次写完一整段回复。 */
export function sseCompletion(res: ServerResponse, script: ChatScript): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  res.end([...sseHead(script), chunk({}, script.toolCalls ? "tool_calls" : "stop"), ...TAIL].join(""));
}

/** 回复正文之前的分块（思考 + 角色块）；调用方接着自己写正文与结尾（见 sseTail）。 */
export function sseHead(script: ChatScript): string[] {
  return [
    ...(script.reasoning ? split(script.reasoning).map((p) => chunk({ reasoning_content: p })) : []),
    chunk({ role: "assistant", content: "" }),
    ...(script.content !== undefined ? split(script.content).map((p) => chunk({ content: p })) : []),
    ...(script.toolCalls ?? []).map((tc, index) =>
      chunk({ tool_calls: [{ index, id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.args) } }] }),
    ),
  ];
}

/** finish + usage + [DONE]。 */
export function sseTail(finishReason: string): string {
  return [chunk({}, finishReason), ...TAIL].join("");
}

export { chunk as sseChunk };
