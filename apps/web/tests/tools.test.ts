import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agent_tools, agents, agent_versions, model_providers, tool_sources, tools } from "@agent-base/db/schema";
import { createExampleMcpServer } from "@agent-base/example-mcp";
import { startStubModel, text, type StubModel } from "@agent-base/stub-model";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as createUser } from "../src/app/api/users/route";
import { GET as listSources, POST as registerSource } from "../src/app/api/tool-sources/route";
import { DELETE as deleteSource } from "../src/app/api/tool-sources/[id]/route";
import { GET as listTools, POST as createTool } from "../src/app/api/tools/route";
import { POST as parseHttp } from "../src/app/api/tools/parse-http/route";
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
  let stub: StubModel;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    mcpUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/mcp`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    server.close();
    await stub?.close();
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

  it("编辑 HTTP 工具：headersPatch 局部增删，未改动的密文原样保留", async () => {
    const { admin } = await bootstrap();
    const { tool } = await createHttpTool(admin);
    const [before] = await db.select().from(tools).where(eq(tools.id, tool.id));

    const res = await PATCH(
      req("PATCH", `/api/tools/${tool.id}`, admin, {
        description: "改描述",
        headersPatch: { set: { "X-Tenant": "t1" }, remove: ["X-Legacy"] },
      }),
      withId(tool.id),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tool: { description: string; httpHeaders: Record<string, string> } };
    expect(body.tool.description).toBe("改描述");
    expect(body.tool.httpHeaders["X-Tenant"]).toBe("****");
    expect(body.tool.httpHeaders.authorization).toBe("****5678");

    const [after] = await db.select().from(tools).where(eq(tools.id, tool.id));
    expect(after!.http_headers_enc).not.toEqual(before!.http_headers_enc); // 重新加密
    const cipher = (await import("../src/lib/server/cipher")).cipher;
    expect(JSON.parse(cipher.decrypt((after!.http_headers_enc as { enc: string }).enc))).toEqual({
      authorization: "Bearer tok-12345678",
      "X-Tenant": "t1",
    });
  });

  it("parse-http：member 403；admin 用已配置模型解析 curl 并过滤噪音头；非法入参 400", async () => {
    const { admin, member } = await bootstrap();
    stub = await startStubModel({ port: 0 });
    const { POST: createProvider } = await import("../src/app/api/model-providers/route");
    const providerRes = await createProvider(
      post({ name: "stub", type: "openai-compatible", baseUrl: `${stub.url()}/v1`, apiKey: "sk-test", models: [{ id: "stub", contextWindow: 64000 }] }, admin),
    );
    expect(providerRes.status).toBe(200);
    const providerId = ((await providerRes.json()) as { provider: { id: string } }).provider.id;

    const denied = await parseHttp(post({ providerId, model: "stub", source: "curl x" }, member));
    expect(denied.status).toBe(403);

    const bad = await parseHttp(post({ providerId, model: "stub", source: "" }, admin));
    expect(bad.status).toBe(400);

    await stub.setScript([
      text(
        JSON.stringify({
          name: "get_weather",
          description: "查询天气",
          method: "get",
          url: "https://api.example.com/weather?city=beijing",
          paramLocation: "query",
          headers: { "sec-ch-ua": '"Chromium";v="158"', "X-API-Key": "k1" },
          inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
        }),
      ),
    ]);
    const ok = await parseHttp(post({ providerId, model: "stub", source: "curl 'https://api.example.com/weather?city=beijing'" }, admin));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { tool: { name: string; url: string; headers: Record<string, string> } };
    expect(body.tool.name).toBe("get_weather");
    expect(body.tool.url).toBe("https://api.example.com/weather");
    expect(body.tool.headers).toEqual({ "X-API-Key": "k1" });

    // 接口文档文本（不是 curl）同样交给模型解析：按文档描述回填方法 / 鉴权头 / body 入参
    await stub.setScript([
      text(
        JSON.stringify({
          name: "create_order",
          description: "创建订单",
          method: "POST",
          url: "https://api.example.com/orders",
          paramLocation: "body",
          headers: { Authorization: "Bearer <token>" },
          inputSchema: { type: "object", properties: { sku: { type: "string" }, qty: { type: "integer" } }, required: ["sku", "qty"] },
        }),
      ),
    ]);
    const fromDoc = await parseHttp(
      post({ providerId, model: "stub", source: "创建订单\nPOST https://api.example.com/orders\n鉴权：Authorization: Bearer <token>\n入参（JSON body）：sku 字符串必填，qty 整数必填" }, admin),
    );
    expect(fromDoc.status).toBe(200);
    const docTool = ((await fromDoc.json()) as { tool: { method: string; paramLocation: string; headers: Record<string, string>; inputSchema: { required: string[] } } }).tool;
    expect(docTool).toMatchObject({ method: "POST", paramLocation: "body", headers: { Authorization: "Bearer <token>" } });
    expect(docTool.inputSchema.required).toEqual(["sku", "qty"]);

    await stub.setScript([text("我不是 JSON")]);
    const unparsable = await parseHttp(post({ providerId, model: "stub", source: "curl x" }, admin));
    expect(unparsable.status).toBe(400);
    expect(((await unparsable.json()) as { error: string }).error).toContain("JSON");
  });

  it("出站地址校验：内网 / 元数据地址的 HTTP 工具与 MCP 源被拒（400，不落库，不发发现请求），PATCH 同样", async () => {
    const { admin } = await bootstrap();
    const badTool = await createTool(post({ ...HTTP_TOOL, url: "http://10.0.0.5/orders" }, admin));
    expect(badTool.status).toBe(400);
    expect(((await badTool.json()) as { error: string }).error).toContain("内网");

    const badSource = await registerSource(post({ name: "内网 MCP", transport: "http", url: "http://169.254.169.254/mcp" }, admin));
    expect(badSource.status).toBe(400);
    expect(((await badSource.json()) as { error: string }).error).toContain("内网");
    expect(await db.select().from(tool_sources)).toHaveLength(0);

    const { tool } = await createHttpTool(admin);
    const patched = await PATCH(req("PATCH", `/api/tools/${tool.id}`, admin, { url: "http://192.168.1.1/x" }), withId(tool.id));
    expect(patched.status).toBe(400);
    const [row] = await db.select().from(tools).where(eq(tools.id, tool.id));
    expect(row!.http_url).toBe(HTTP_TOOL.url);
  });
});
