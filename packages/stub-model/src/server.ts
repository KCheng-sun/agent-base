import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface ToolCallSpec {
  name: string;
  args: Record<string, unknown>;
}

export interface ScriptedResponse {
  status: number;
  body: unknown;
  delayMs?: number;
}

export interface RecordedRequest {
  path: string;
  body: { model?: string; messages?: unknown[]; tools?: unknown[]; [k: string]: unknown };
}

export function text(content: string, extra: { delayMs?: number } = {}): ScriptedResponse {
  return completion({ content }, undefined, "stop", extra.delayMs);
}

export function toolCalls(calls: ToolCallSpec[], extra: { delayMs?: number } = {}): ScriptedResponse {
  return completion(
    { content: null, tool_calls: calls.map((c, i) => ({ id: `call_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) },
    undefined,
    "tool_calls",
    extra.delayMs,
  );
}

export function error(status: number, message: string, extra: { delayMs?: number } = {}): ScriptedResponse {
  return { status, body: { error: { message, type: "stub_error", code: status } }, delayMs: extra.delayMs };
}

function completion(message: Record<string, unknown>, _model: string | undefined, finish: string, delayMs?: number): ScriptedResponse {
  return {
    status: 200,
    delayMs,
    body: {
      id: `chatcmpl-stub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "stub",
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    },
  };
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
export async function startStubModel(opts: StubOptions = {}): Promise<StubModel> {
  const queue: ScriptedResponse[] = [];
  const requests: RecordedRequest[] = [];

  const send = async (res: ServerResponse, scripted: ScriptedResponse) => {
    if (scripted.delayMs) await new Promise((r) => setTimeout(r, scripted.delayMs));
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
      const scripted = queue.shift();
      if (scripted) return send(res, scripted);
      return send(res, text(`stub: ${lastUserContent(body)}`));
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
