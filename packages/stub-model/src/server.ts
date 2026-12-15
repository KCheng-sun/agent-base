import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface ToolCallSpec {
  name: string;
  args: Record<string, unknown>;
}

/** 请求 stream: true 时如何分块；非流式请求忽略。 */
export interface StreamScript {
  /** 以 reasoning_content 增量先于正文下发 */
  reasoning?: string;
  /** 正文每块的字符数，默认 6 */
  chunkSize?: number;
  /** 相邻两块的间隔毫秒数 */
  chunkDelayMs?: number;
}

export interface ScriptedResponse {
  status: number;
  body: unknown;
  delayMs?: number;
  stream?: StreamScript;
}

type ScriptExtra = { delayMs?: number } & StreamScript;

export interface RecordedRequest {
  path: string;
  body: { model?: string; messages?: unknown[]; tools?: unknown[]; [k: string]: unknown };
}

export function text(content: string, extra: ScriptExtra = {}): ScriptedResponse {
  return completion({ content, ...(extra.reasoning ? { reasoning_content: extra.reasoning } : {}) }, "stop", extra);
}

export function toolCalls(calls: ToolCallSpec[], extra: ScriptExtra = {}): ScriptedResponse {
  return completion(
    { content: null, tool_calls: calls.map((c, i) => ({ id: `call_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) },
    "tool_calls",
    extra,
  );
}

export function error(status: number, message: string, extra: { delayMs?: number } = {}): ScriptedResponse {
  return { status, body: { error: { message, type: "stub_error", code: status } }, delayMs: extra.delayMs };
}

interface CompletionBody {
  id: string;
  created: number;
  model: string;
  choices: Array<{ index: number; message: Record<string, unknown>; finish_reason: string }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

function completion(message: Record<string, unknown>, finish: string, extra: ScriptExtra): ScriptedResponse {
  const { delayMs, ...stream } = extra;
  return {
    status: 200,
    delayMs,
    stream,
    body: {
      id: `chatcmpl-stub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "stub",
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    } };
}

function splitChars(s: string, size: number): string[] {
  const chars = Array.from(s);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(""));
  return out;
}

/** 把一次 completion 拆成 OpenAI 分块：思考增量 → 正文增量 → tool_calls → finish → usage → [DONE]。 */
async function sendStream(res: ServerResponse, body: CompletionBody, opts: StreamScript) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const { message, finish_reason } = body.choices[0]!;
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({
    id: body.id,
    object: "chat.completion.chunk",
    created: body.created,
    model: body.model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const size = opts.chunkSize ?? 6;
  const chunks: unknown[] = [
    ...(typeof message.reasoning_content === "string" ? splitChars(message.reasoning_content, size).map((p) => chunk({ reasoning_content: p })) : []),
    chunk({ role: "assistant", content: "" }),
    ...(typeof message.content === "string" ? splitChars(message.content, size).map((p) => chunk({ content: p })) : []),
    ...((message.tool_calls as Array<Record<string, unknown>> | undefined) ?? []).map((tc, index) => chunk({ tool_calls: [{ index, ...tc }] })),
    chunk({}, finish_reason),
    { id: body.id, object: "chat.completion.chunk", created: body.created, model: body.model, choices: [], usage: body.usage },
  ];
  for (const c of chunks) {
    res.write(`data: ${JSON.stringify(c)}\n\n`);
    if (opts.chunkDelayMs) await new Promise((r) => setTimeout(r, opts.chunkDelayMs));
  }
  res.end("data: [DONE]\n\n");
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function lastUserContent(body: { messages?: unknown[] }): string {
  const msgs = body.messages ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i] as { role?: string; content?: unknown } | undefined;
    if (m?.role === "user") return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
  }
  return "";
}

export interface StubModel {
  url(): string;
  requests(): RecordedRequest[];
  setScript(responses: ScriptedResponse[]): Promise<void>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface StubOptions {
  port?: number;
}

/** 启动一个 OpenAI 兼容的桩模型：按脚本顺序响应 /chat/completions，脚本耗尽后回显最后一条用户消息。 */
const JUDGE_MARKER = "[AGENT_BASE_EVAL_JUDGE]";
const SUMMARY_MARKER = "[AGENT_BASE_SUMMARY]";
const SUBAGENT_TOOL_PREFIX = "run_subagent_";

/** 脚本耗尽后的默认响应：评审 / 摘要 / 子智能体三类请求有确定性分支，其余回显最后一条用户消息。 */
function defaultCompletion(body: RecordedRequest["body"]): ScriptedResponse {
  const system = (body.messages ?? []).find((m) => (m as { role?: string }).role === "system") as { content?: unknown } | undefined;
  const systemText = typeof system?.content === "string" ? system.content : "";
  const user = lastUserContent(body);
  if (systemText.startsWith(JUDGE_MARKER)) return text(JSON.stringify({ score: 4, reason: "stub：回答基本准确完整" }));
  if (systemText.startsWith(SUMMARY_MARKER)) return text(`stub 摘要：${user.slice(0, 60)}`);
  const tools = Array.isArray(body.tools) ? (body.tools as unknown[]) : [];
  const sub = tools
    .map((t) => (t as { function?: { name?: unknown } } | null)?.function?.name)
    .find((n): n is string => typeof n === "string" && n.startsWith(SUBAGENT_TOOL_PREFIX));
  if (sub) return toolCalls([{ name: sub, args: { input: user } }]);
  return text(`stub: ${user}`);
}

export async function startStubModel(opts: StubOptions = {}): Promise<StubModel> {
  const queue: ScriptedResponse[] = [];
  const requests: RecordedRequest[] = [];

  const send = async (res: ServerResponse, scripted: ScriptedResponse, streaming: boolean) => {
    if (scripted.delayMs) await new Promise((r) => setTimeout(r, scripted.delayMs));
    const body = scripted.body as CompletionBody | undefined;
    if (streaming && scripted.status === 200 && Array.isArray(body?.choices)) return sendStream(res, body, scripted.stream ?? {});
    res.writeHead(scripted.status, { "content-type": "application/json" });
    res.end(JSON.stringify(scripted.body));
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    if (req.method === "GET" && url.pathname.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "stub", object: "model" }] }));
      return;
    }
    const raw = (await readBody(req)) || "{}";
    if (url.pathname.endsWith("/__script") && req.method === "POST") {
      queue.length = 0;
      queue.push(...(JSON.parse(raw).responses as ScriptedResponse[]));
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      return;
    }
    if (url.pathname.endsWith("/__requests") && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ requests }));
      return;
    }
    if (url.pathname.endsWith("/__reset") && req.method === "POST") {
      queue.length = 0;
      requests.length = 0;
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      return;
    }
    if (req.method === "POST" && url.pathname.endsWith("/chat/completions")) {
      const body = JSON.parse(raw) as RecordedRequest["body"];
      requests.push({ path: url.pathname, body });
      const scripted = queue.shift() ?? defaultCompletion(body);
      return send(res, scripted, body.stream === true);
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: `no route ${req.method} ${url.pathname}` } }));
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "0.0.0.0", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    url: () => `http://127.0.0.1:${port}`,
    requests: () => requests.slice(),
    async setScript(responses) {
      queue.length = 0;
      queue.push(...responses);
    },
    async reset() {
      queue.length = 0;
      requests.length = 0;
    },
    async close() {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    },
  };
}
