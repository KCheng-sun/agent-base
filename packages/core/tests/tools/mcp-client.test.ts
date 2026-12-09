import { createServer, type Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { discoverMcpTools, McpToolExecutor } from "../../src/tools/mcp-client";

const execOpts = { timeoutMs: 10_000 };
let http: Server;
let url: string;
let tools: Awaited<ReturnType<typeof discoverMcpTools>>;

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("no address");
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

beforeAll(async () => {
  http = createExampleMcpServer();
  url = `${await listen(http)}/mcp`;
  tools = await discoverMcpTools({ transport: "http", url });
});

afterAll(async () => {
  await close(http);
});

describe("discoverMcpTools", () => {
  it("列出示例 server 的工具及参数 schema", () => {
    expect(tools.map((t) => t.name).sort()).toEqual(["echo", "get_time", "notify"]);
    const echo = tools.find((t) => t.name === "echo")!;
    expect(echo.description).not.toBe("");
    expect(echo.inputSchema).toMatchObject({ type: "object", properties: { text: { type: "string" } } });
  });

  it("连不上的地址抛出连接错误", async () => {
    await expect(discoverMcpTools({ transport: "http", url: "http://127.0.0.1:9/mcp" }, { timeoutMs: 5_000 })).rejects.toThrow(
      /无法连接 MCP server http:\/\/127\.0\.0\.1:9\/mcp/,
    );
  });

  it("鉴权头随请求发送", async () => {
    const seen: NodeJS.Dict<string | string[]>[] = [];
    const srv = createServer((req, res) => {
      seen.push(req.headers);
      res.writeHead(400).end();
    });
    const base = await listen(srv);
    try {
      await discoverMcpTools({ transport: "http", url: `${base}/mcp`, headers: { authorization: "Bearer t" } }).catch(() => {});
      expect(seen.at(-1)?.authorization).toBe("Bearer t");
    } finally {
      await close(srv);
    }
  });
});

describe("McpToolExecutor", () => {
  const sourceId = "src-1";
  let executor: McpToolExecutor;

  beforeAll(() => {
    executor = new McpToolExecutor(
      { [sourceId]: { transport: "http", url } },
      // ghost 故意挂到源上：让调用真正到达 server，验证未知工具错误能返回
      { ...Object.fromEntries(tools.map((t) => [t.name, sourceId])), ghost: sourceId },
    );
  });

  it("调用 echo 回显文本", async () => {
    const result = await executor.execute(tools.find((t) => t.name === "echo")!, { text: "hi" }, execOpts);
    expect(result).toEqual({ ok: true, content: "hi" });
  });

  it("调用 notify 返回发送结果", async () => {
    const result = await executor.execute(tools.find((t) => t.name === "notify")!, { message: "hello" }, execOpts);
    expect(result.ok).toBe(true);
    expect(JSON.parse((result as { content: string }).content)).toEqual({ sent: true, message: "hello" });
  });

  it("server 返回 isError 时映射为失败", async () => {
    const ghost = { name: "ghost", description: "", inputSchema: { type: "object" } };
    const result = await executor.execute(ghost, {}, execOpts);
    expect(result.ok).toBe(false);
    expect((result as { error: string }).error).toMatch(/not found/);
  });

  it("未挂载的工具不发出请求", async () => {
    const result = await executor.execute({ name: "nope", description: "", inputSchema: {} }, {}, execOpts);
    expect(result).toEqual({ ok: false, error: "未知工具: nope" });
  });
});

describe("SSE 传输", () => {
  let sseHttp: Server;
  let sseUrl: string;
  const sessions = new Map<string, SSEServerTransport>();

  beforeAll(async () => {
    const makeMcp = () => {
      const m = new McpServer({ name: "sse-fixture", version: "0.0.0" });
      m.tool("ping", "返回 pong", {}, async () => ({ content: [{ type: "text" as const, text: "pong" }] }));
      return m;
    };
    sseHttp = createServer(async (req, res) => {
      const sessionId = new URL(req.url ?? "/", "http://x").searchParams.get("sessionId") ?? "";
      if (req.method === "GET" && req.url === "/sse") {
        // 每个连接一个 McpServer：重连/多客户端时旧实例不会阻塞新实例
        const mcp = makeMcp();
        const transport = new SSEServerTransport("/messages", res);
        sessions.set(transport.sessionId, transport);
        res.on("close", () => {
          sessions.delete(transport.sessionId);
          void mcp.close();
        });
        await mcp.connect(transport);
      } else if (req.method === "POST" && req.url?.startsWith("/messages")) {
        const transport = sessions.get(sessionId);
        if (!transport) return void res.writeHead(404).end();
        await transport.handlePostMessage(req, res);
      } else res.writeHead(404).end();
    });
    sseUrl = `${await listen(sseHttp)}/sse`;
  });

  afterAll(async () => {
    await close(sseHttp);
  });

  it("通过 SSE 发现并调用工具", async () => {
    const found = await discoverMcpTools({ transport: "sse", url: sseUrl });
    expect(found.map((t) => t.name)).toEqual(["ping"]);
    const executor = new McpToolExecutor({ s: { transport: "sse", url: sseUrl } }, { ping: "s" });
    await expect(executor.execute(found[0]!, {}, execOpts)).resolves.toEqual({ ok: true, content: "pong" });
  });

  it("连接断开后重新连接一次", async () => {
    const executor = new McpToolExecutor({ s: { transport: "sse", url: sseUrl } }, { ping: "s" });
    const ping = { name: "ping", description: "", inputSchema: {} };
    await expect(executor.execute(ping, {}, execOpts)).resolves.toEqual({ ok: true, content: "pong" });
    sseHttp.closeAllConnections();
    await expect(executor.execute(ping, {}, execOpts)).resolves.toEqual({ ok: true, content: "pong" });
  });
});
