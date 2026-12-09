import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agent_tools, agents, agent_versions, model_providers, tools } from "@agent-base/db/schema";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as createUser } from "../src/app/api/users/route";
import { GET as listSources, POST as registerSource } from "../src/app/api/tool-sources/route";
import { DELETE as deleteSource } from "../src/app/api/tool-sources/[id]/route";
import { GET as listTools, POST as createTool } from "../src/app/api/tools/route";
import { DELETE as deleteTool, PATCH } from "../src/app/api/tools/[id]/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";

const HTTP_TOOL = {
  name: "get_order",
  description: "查询订单",
  method: "GET",
  url: "http://localhost:8080/orders",
  headers: { authorization: "Bearer tok-12345678" },
  inputSchema: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
  paramLocation: "query",
};

type Id = { params: Promise<{ id: string }> };
const withId = (id: string): Id => ({ params: Promise.resolve({ id }) });
const req = (method: string, pathname: string, cookie: string | null, body?: unknown): Request =>
  new Request(`http://localhost${pathname}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

async function bootstrap() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  expect((await createUser(post({ email: "m@example.com", password: "member-password" }, admin))).status).toBe(200);
  const member = mustCookie(await login(post({ email: "m@example.com", password: "member-password" })));
  return { admin, member };
}

async function createHttpTool(cookie: string) {
  const res = await createTool(post(HTTP_TOOL, cookie));
  return (await res.json()) as { tool: { id: string } };
}

async function createAgentMounting(toolId: string | null) {
  const [provider] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://x", api_key_enc: "enc", models: [] })
    .returning();
  const [agent] = await db
    .insert(agents)
    .values({ name: "订单客服", provider_id: provider!.id, model: "m", policy: {} })
    .returning();
  if (toolId) await db.insert(agent_tools).values({ agent_id: agent!.id, tool_id: toolId });
  return agent!;
}

describe("工具库", () => {
  const server = createExampleMcpServer();
  let mcpUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    mcpUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/mcp`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("member 读写都被拒", async () => {
    const { member } = await bootstrap();
    expect((await listTools(get("/api/tools", member))).status).toBe(403);
    expect((await createTool(post(HTTP_TOOL, member))).status).toBe(403);
    expect((await registerSource(post({ name: "s", transport: "http", url: mcpUrl }, member))).status).toBe(403);
  });

  it("注册示例 MCP 源：发现工具及 schema，凭证只显示掩码", async () => {
    const { admin } = await bootstrap();
    const res = await registerSource(
      post({ name: "示例源", transport: "http", url: mcpUrl, headers: { authorization: "Bearer secret-token-1234" } }, admin),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      source: { id: string; name: string; headers: Record<string, string> };
      tools: Array<{ name: string; sourceId: string; inputSchema: Record<string, unknown> }>;
    };
    expect(body.source.name).toBe("示例源");
    expect(body.tools.map((t) => t.name).sort()).toEqual(["echo", "get_time", "notify"]);
    expect(body.tools.every((t) => t.sourceId === body.source.id)).toBe(true);
    expect(body.tools.find((t) => t.name === "echo")!.inputSchema).toMatchObject({
      type: "object",
      properties: { text: { type: "string" } },
    });

    const sources = (await (await listSources(get("/api/tool-sources", admin))).json()) as {
      sources: Array<{ headers: Record<string, string> }>;
    };
    expect(sources.sources[0]!.headers.authorization).toBe("****1234");
    const all = (await (await listTools(get("/api/tools", admin))).json()) as { tools: Array<{ name: string }> };
    expect(all.tools.map((t) => t.name)).toContain("notify");
  });

  it("注册连不上的 MCP 源失败并返回连接错误", async () => {
    const { admin } = await bootstrap();
    const res = await registerSource(post({ name: "坏源", transport: "http", url: "http://127.0.0.1:9/mcp" }, admin));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/无法连接 MCP server/);
    const sources = (await (await listSources(get("/api/tool-sources", admin))).json()) as { sources: unknown[] };
    expect(sources.sources).toHaveLength(0);
  });

  it("注册 HTTP 工具：出现在列表中，凭证掩码，可标记 sensitive 并持久", async () => {
    const { admin } = await bootstrap();
    const res = await createTool(post(HTTP_TOOL, admin));
    expect(res.status).toBe(200);
    const { tool } = (await res.json()) as { tool: { id: string; httpHeaders: Record<string, string>; sensitive: boolean } };
    expect(tool.httpHeaders.authorization).toBe("****5678");

    const patched = await PATCH(
      req("PATCH", `/api/tools/${tool.id}`, admin, { sensitive: true }),
      withId(tool.id),
    );
    expect(patched.status).toBe(200);
    const all = (await (await listTools(get("/api/tools", admin))).json()) as { tools: Array<{ id: string; sensitive: boolean }> };
    expect(all.tools.find((t) => t.id === tool.id)!.sensitive).toBe(true);
  });

  it("非法 JSON Schema 被拒绝并指出错误", async () => {
    const { admin } = await bootstrap();
    const res = await createTool(post({ ...HTTP_TOOL, inputSchema: { type: "strin" } }, admin));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/schema|Schema|类型/);
  });

  it("删除被草稿引用的工具被拒绝并列出引用方", async () => {
    const { admin } = await bootstrap();
    const { tool } = await createHttpTool(admin);
    await createAgentMounting(tool.id);

    const refused = await deleteTool(req("DELETE", `/api/tools/${tool.id}`, admin), withId(tool.id));
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: string; agents: Array<{ name: string }> };
    expect(body.error).toMatch(/引用/);
    expect(body.agents.map((a) => a.name)).toEqual(["订单客服"]);
  });

  it("仅被已发布版本（快照）引用时允许删除", async () => {
    const { admin } = await bootstrap();
    const { tool } = await createHttpTool(admin);
    const agent = await createAgentMounting(null);
    await db.insert(agent_versions).values({
      agent_id: agent.id,
      version: 1,
      config: { tools: [{ name: "get_order" }] },
    });

    const res = await deleteTool(req("DELETE", `/api/tools/${tool.id}`, admin), withId(tool.id));
    expect(res.status).toBe(200);
    expect(await db.select().from(tools).where(eq(tools.id, tool.id))).toHaveLength(0);
  });

  it("删除 MCP 源：被草稿引用其工具时拒绝", async () => {
    const { admin } = await bootstrap();
    const body = (await (await registerSource(
      post({ name: "示例源", transport: "http", url: mcpUrl }, admin),
    )).json()) as { source: { id: string }; tools: Array<{ id: string; name: string }> };
    await createAgentMounting(body.tools.find((t) => t.name === "echo")!.id);

    const res = await deleteSource(req("DELETE", `/api/tool-sources/${body.source.id}`, admin), withId(body.source.id));
    expect(res.status).toBe(409);
  });
});
