import { createServer, type Server } from "node:http";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

/** 内置示例 MCP server：get_time / echo / notify（notify 由平台侧标记 sensitive）。 */
export function createExampleMcpServer(): Server {
  const makeMcp = () => {
    const mcp = new McpServer({ name: "example-mcp", version: "0.0.0" });
    mcp.tool("get_time", "返回当前 UTC 时间（ISO 8601）", {}, async () => ({
      content: [{ type: "text" as const, text: new Date().toISOString() }],
    }));
    mcp.tool("echo", "原样回显 text 参数", { text: z.string().describe("要回显的文本") }, async ({ text }) => ({
      content: [{ type: "text" as const, text }],
    }));
    mcp.tool("notify", "发送一条通知（敏感工具示例）", { message: z.string().describe("通知内容") }, async ({ message }) => ({
      content: [{ type: "text" as const, text: JSON.stringify({ sent: true, message }) }],
    }));
    return mcp;
  };

  return createServer(async (req, res) => {
    // 无状态 Streamable HTTP：每个 POST 自包含，新 transport + 新 McpServer，结束即关。
    if (req.method === "POST" && req.url === "/mcp") {
      const mcp = makeMcp();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      try {
        await mcp.connect(transport);
        await transport.handleRequest(req, res);
      } catch {
        if (!res.headersSent) res.writeHead(500).end();
      }
      return;
    }
    // 无通知流与按会话删除：GET/DELETE 一律 405，客户端会自行放弃长连接。
    res.writeHead(405).end();
  });
}
