import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ToolDefinition } from "../../src/model-client";
import { HttpToolExecutor, type HttpToolConfig } from "../../src/tools/http-tool-executor";

interface Received {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const received: Received[] = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ method: req.method ?? "", url: req.url ?? "", headers: { ...req.headers }, body });
      if (req.url?.startsWith("/slow")) {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("finally");
        }, 500);
        return;
      }
      if (req.url?.startsWith("/fail")) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("boom-detail");
        return;
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("pong");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr !== "object") throw new Error("夹具服务未监听");
  base = `http://127.0.0.1:${addr.port}`;
});
afterAll(() => server.close());
beforeEach(() => (received.length = 0));

const tool = (name: string): ToolDefinition => ({
  name,
  description: "测试工具",
  inputSchema: {
    type: "object",
    properties: { order_id: { type: "integer" }, note: { type: "string" }, filter: { type: "object" } },
    required: ["order_id"],
  },
});

const config = (url: string, method: string, paramLocation: "body" | "query"): HttpToolConfig => ({
  method,
  url,
  headers: { authorization: "Bearer tok123" },
  paramLocation,
});

describe("HttpToolExecutor", () => {
  it("paramLocation=body：JSON body 携带参数、方法与请求头透传", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/echo`, "POST", "body") });
    const result = await executor.execute(tool("get_order"), { order_id: 7, note: "hi" }, { timeoutMs: 2000 });
    expect(result).toEqual({ ok: true, content: "pong" });
    expect(received).toHaveLength(1);
    const req = received[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("/echo");
    expect(req.headers.authorization).toBe("Bearer tok123");
    expect(req.headers["content-type"]).toContain("application/json");
    expect(JSON.parse(req.body)).toEqual({ order_id: 7, note: "hi" });
  });

  it("paramLocation=query：参数拼进 query，非字符串值 JSON 序列化", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/echo?preset=1`, "GET", "query") });
    const result = await executor.execute(
      tool("get_order"),
      { order_id: 7, note: "hi there", filter: { status: "open" } },
      { timeoutMs: 2000 },
    );
    expect(result).toEqual({ ok: true, content: "pong" });
    const req = received[0]!;
    expect(req.method).toBe("GET");
    expect(req.body).toBe("");
    const qs = new URL(req.url, base).searchParams;
    expect(qs.get("preset")).toBe("1");
    expect(qs.get("order_id")).toBe("7");
    expect(qs.get("note")).toBe("hi there");
    expect(qs.get("filter")).toBe('{"status":"open"}');
  });

  it("非法参数：返回错误且不发请求", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/echo`, "POST", "body") });
    const missing = await executor.execute(tool("get_order"), { note: "缺 order_id" }, { timeoutMs: 2000 });
    expect(missing).toEqual({ ok: false, error: expect.stringContaining("order_id") });

    const wrongType = await executor.execute(tool("get_order"), { order_id: "seven" }, { timeoutMs: 2000 });
    expect(wrongType.ok).toBe(false);
    expect(received).toHaveLength(0);
  });

  it("超时：中止请求并返回工具超时", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/slow`, "GET", "query") });
    const result = await executor.execute(tool("get_order"), { order_id: 1 }, { timeoutMs: 30 });
    expect(result).toEqual({ ok: false, error: "工具超时" });
  });

  it("外部 signal：中止请求", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/slow`, "GET", "query") });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const result = await executor.execute(tool("get_order"), { order_id: 1 }, { timeoutMs: 5000, signal: ac.signal });
    expect(result).toEqual({ ok: false, error: "工具已中止" });
  });

  it("非 2xx：返回 HTTP 状态与响应体前 500 字", async () => {
    const executor = new HttpToolExecutor({ get_order: config(`${base}/fail`, "GET", "query") });
    const result = await executor.execute(tool("get_order"), { order_id: 1 }, { timeoutMs: 2000 });
    expect(result).toEqual({ ok: false, error: "HTTP 500: boom-detail" });
  });

  it("未注册的工具：直接报错不发请求", async () => {
    const executor = new HttpToolExecutor({});
    const result = await executor.execute(tool("nope"), { order_id: 1 }, { timeoutMs: 2000 });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("nope") });
    expect(received).toHaveLength(0);
  });

  it("URL 含路径占位符：编码替换入路径，不重复出现在 query / body 中", async () => {
    const pathTool: ToolDefinition = {
      name: "get_user_order",
      description: "按用户查订单",
      inputSchema: {
        type: "object",
        properties: { user_id: { type: "string" }, status: { type: "string" } },
        required: ["user_id"],
      },
    };
    const executor = new HttpToolExecutor({
      get_user_order: config(`${base}/users/{user_id}/orders`, "GET", "query"),
    });
    const res = await executor.execute(pathTool, { user_id: "u/1", status: "paid" }, { timeoutMs: 2000 });
    expect(res).toEqual({ ok: true, content: "pong" });
    expect(received[0]!.url).toBe("/users/u%2F1/orders?status=paid");

    const postExec = new HttpToolExecutor({
      get_user_order: config(`${base}/users/{user_id}/orders`, "POST", "body"),
    });
    const postRes = await postExec.execute(pathTool, { user_id: "u 2", status: "open" }, { timeoutMs: 2000 });
    expect(postRes).toEqual({ ok: true, content: "pong" });
    expect(received[1]!.url).toBe("/users/u%202/orders");
    expect(JSON.parse(received[1]!.body)).toEqual({ status: "open" });
  });

  it("URL 路径占位符在入参中缺失时返回错误且不发请求", async () => {
    const t: ToolDefinition = {
      name: "get_item",
      description: "查条目",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    };
    const executor = new HttpToolExecutor({ get_item: config(`${base}/items/{id}`, "GET", "query") });
    const res = await executor.execute(t, {}, { timeoutMs: 2000 });
    expect(res).toEqual({ ok: false, error: expect.stringContaining("id") });
    expect(received).toHaveLength(0);
  });
});
