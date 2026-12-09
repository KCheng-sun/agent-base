import { sql } from "drizzle-orm";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { createCipher } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { processClaimedRun } from "../src/runner";
import { flushTracing, installTracing, shutdownTracing } from "../src/tracing";
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "../../../packages/core/tests/fixtures.ts";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");

interface OtelSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  attributes: Record<string, string | number | boolean>;
}

/** OTLP/JSON 收集夹具：接收 /v1/traces POST 并解出 span。 */
function startCollector(): Promise<{ server: Server; port: number; spans: () => OtelSpan[]; close: () => Promise<void> }> {
  const collected: OtelSpan[] = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            resourceSpans?: Array<{ scopeSpans?: Array<{ spans?: Array<Record<string, unknown>> }> }>;
          };
          for (const rs of body.resourceSpans ?? []) {
            for (const ss of rs.scopeSpans ?? []) {
              for (const s of ss.spans ?? []) {
                const attrs: Record<string, string | number | boolean> = {};
                for (const a of (s["attributes"] as Array<{ key: string; value?: { stringValue?: string; intValue?: string | number } }> | undefined) ?? []) {
                  const v = a.value;
                  if (v?.stringValue !== undefined) attrs[a.key] = v.stringValue;
                  else if (v?.intValue !== undefined) attrs[a.key] = Number(v.intValue);
                }
                collected.push({
                  traceId: String(s["traceId"]),
                  spanId: String(s["spanId"]),
                  parentSpanId: s["parentSpanId"] ? String(s["parentSpanId"]) : undefined,
                  name: String(s["name"]),
                  attributes: attrs,
                });
              }
            }
          }
          res.writeHead(200);
          res.end();
        } catch (e) {
          console.error("collector parse failed:", (e as Error).message, "body head:", Buffer.concat(chunks).subarray(0, 120).toString("utf8"));
          res.writeHead(500);
          res.end();
        }
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        server,
        port,
        spans: () => collected,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function seedAndClaim(): Promise<{ runId: string; claimToken: string }> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'stub', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const config = {
    systemPrompt: "你是退款专员。",
    model: { providerId, model: "chat" },
    fallbackModel: null,
    policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
    tools: [
      {
        toolId: randomUUID(),
        name: "refund_api",
        description: "退款",
        inputSchema: { type: "object", properties: {}, required: [] },
        kind: "http",
        sensitive: false,
        httpMethod: "POST",
        httpUrl: "http://stub/refund",
        httpParamLocation: "body",
      },
    ],
    skills: [],
  };
  const versionId = randomUUID();
  await db.execute(
    sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
  );
  await db.execute(
    sql`insert into runs (agent_id, agent_version_id, mode, policy, input) values (${agentId}::uuid, ${versionId}::uuid, 'api', '{}'::jsonb, '帮我退款')`,
  );
  const [claimed] = await claimRuns({ db, workerId: "w-trace", limit: 1 });
  if (!claimed) throw new Error("领取失败");
  return { runId: claimed.id, claimToken: claimed.claimToken };
}

async function waitFor(pred: () => boolean, timeoutMs = 12000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

afterEach(async () => {
  await shutdownTracing();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("Langfuse OTLP 导出", () => {
  it("收集夹具收到按 run id 关联的 trace 与步骤 span", async () => {
    const collector = await startCollector();
    try {
      installTracing({ endpoint: `http://127.0.0.1:${collector.port}/v1/traces`, scheduledDelayMillis: 50 });
      const { runId, claimToken } = await seedAndClaim();
      const outcome = await processClaimedRun({
        db,
        run: { id: runId, workerId: "w-trace", claimToken },
        deps: {
          createModelClient: () =>
            new FakeModelClient([
              turn({ toolCalls: [toolCall("refund_api", {})], finishReason: "tool_calls" }),
              turn({ content: "退款已完成。" }),
            ]),
          createToolExecutor: async () => new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]),
        },
      });
      if (outcome === "taken_over") throw new Error("意外被接管");
      expect(outcome.status).toBe("succeeded");

      await flushTracing();
      await waitFor(() => collector.spans().length >= 6);
      const mine = collector.spans().filter((s) => s.attributes["run.id"] === runId);
      const runSpan = mine.find((s) => s.name === "agent_run");
      expect(runSpan).toBeDefined();
      expect(runSpan!.attributes["run.mode"]).toBe("api");

      // 步骤 span：每个持久化步骤一条（模型调用、工具调用、工具结果、终步）
      const stepSpans = mine.filter((s) => s.name === "run_step");
      expect(stepSpans.map((s) => s.attributes["step.type"])).toEqual(["model_call", "tool_call", "tool_result", "model_call", "final"]);
      expect(mine.find((s) => s.name === "tool_execution")?.attributes["tool.name"]).toBe("refund_api");

      // 同一 trace 且以 run span 为父
      expect(new Set(mine.map((s) => s.traceId)).size).toBe(1);
      expect(mine.filter((s) => s !== runSpan).every((s) => s.parentSpanId === runSpan!.spanId)).toBe(true);
      // trace.id 属性（Langfuse 按 run id 归组 trace 的约定）
      expect(mine.every((s) => s.attributes["trace.id"] === runId)).toBe(true);
    } finally {
      await collector.close();
    }
  });

  it("收集端不可用：运行仍正常完成，日志记录导出失败", { timeout: 25000 }, async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installTracing({ endpoint: "http://127.0.0.1:9/v1/traces", scheduledDelayMillis: 50 });
    const { runId, claimToken } = await seedAndClaim();
    const outcome = await processClaimedRun({
      db,
      run: { id: runId, workerId: "w-trace", claimToken },
      deps: {
        createModelClient: () => new FakeModelClient([turn({ content: "ok" })]),
        createToolExecutor: async () => new FakeToolExecutor([]),
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded"); // Langfuse 宕机不影响执行

    await flushTracing();
    await waitFor(() => errorSpy.mock.calls.some((c) => String(c[0]).includes("OTLP")));
    expect(errorSpy.mock.calls.length).toBeGreaterThan(0);
  });
});
