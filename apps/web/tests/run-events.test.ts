import { createServer } from "node:http";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mustCookie, post, resetDb } from "./setup";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { createAgent, issueApiKey, publishAgent, type AgentView, type VersionView } from "../src/lib/server/agents";
import { createCipher } from "@agent-base/core";
import { db } from "../src/lib/server/db";
import { sql } from "drizzle-orm";
import { runs } from "@agent-base/db/schema";

const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");
const eventsRoute = (await import("../src/app/v1/runs/[id]/events/route")).GET;

let server: Server;
let workerUrl = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.headers["x-internal-token"] !== "tok") {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('event: status\ndata: {"status":"succeeded"}\n\n');
    res.write('event: delta\ndata: {"text":"退款已完成。"}\n\n');
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  workerUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.WORKER_URL = workerUrl;
  process.env.WORKER_INTERNAL_TOKEN = "tok";
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  delete process.env.WORKER_URL;
  delete process.env.WORKER_INTERNAL_TOKEN;
});

let cookie = "";
beforeAll(async () => {
  await resetDb();
  cookie = mustCookie(await setupRoute(post({ email: "admin@example.com", password: "admin-password" })));
});
beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

async function seedPublishedAgentWithRun(): Promise<{ runId: string; apiKey: string }> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  const agent = (await createAgent({
    name: "客服",
    description: "",
    systemPrompt: "",
    providerId,
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
    toolIds: [],
    skillIds: [],
  })) as AgentView;
  const v1 = (await publishAgent(agent.id)) as VersionView;
  const { apiKey } = (await issueApiKey(agent.id))!;
  const [run] = await db
    .insert(runs)
    .values({ agent_id: agent.id, agent_version_id: v1.id, mode: "api", status: "queued", policy: {}, input: "帮我退款" })
    .returning({ id: runs.id });
  return { runId: run!.id, apiKey };
}

const req = (runId: string, headers: Record<string, string>) => new Request(`http://x/v1/runs/${runId}/events`, { headers });

describe("GET /v1/runs/[id]/events 代理", () => {
  it("有效 key：代理到 worker 内部流并透传事件", async () => {
    const { runId, apiKey } = await seedPublishedAgentWithRun();
    const res = await eventsRoute(req(runId, { authorization: `Bearer ${apiKey}` }), { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const body = await res.text();
    expect(body).toContain('"status":"succeeded"');
    expect(body).toContain("退款已完成。");
  });

  it("无效 key 或缺失鉴权：401；登录用户（无 key）可订阅", async () => {
    const { runId, apiKey } = await seedPublishedAgentWithRun();
    expect((await eventsRoute(req(runId, { authorization: "Bearer ak_invalid" }), { params: Promise.resolve({ id: runId }) })).status).toBe(401);
    expect((await eventsRoute(req(runId, {}), { params: Promise.resolve({ id: runId }) })).status).toBe(401);
    const res = await eventsRoute(req(runId, { cookie }), { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(200);
    void apiKey;
  });

  it("运行不存在：404", async () => {
    const { apiKey } = await seedPublishedAgentWithRun();
    expect((await eventsRoute(req(randomUUID(), { authorization: `Bearer ${apiKey}` }), { params: Promise.resolve({ id: randomUUID() }) })).status).toBe(404);
  });
});
