import { sql } from "drizzle-orm";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { createCipher } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { processClaimedRun } from "../src/runner";
import { flushTracing, installTracing, modelCallTelemetry, shutdownTracing, tracingFromEnv, withRunSpan, type SpanContextLike } from "../src/tracing";
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "../../../packages/core/tests/fixtures.ts";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");

type Attrs = Record<string, string | number | boolean>;

interface OtelSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  attributes: Attrs;
  resource: Attrs;
}

// ---- 极简 protobuf 读取（仅测试夹具用）：按字段号取 length-delimited 值与 varint ----
function readVarint(buf: Buffer, pos: number): [number, number] {
  let v = 0;
  let shift = 0;
  for (;;) {
    const b = buf[pos++]!;
    v += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) return [v, pos];
    shift += 7;
  }
}

/** 产出 [字段号, 线型, 值]；线型 0 = varint(number)，2 = bytes。 */
function* readFields(buf: Buffer): Generator<[number, number, number | Buffer]> {
  let pos = 0;
  while (pos < buf.length) {
    const [tag, p1] = readVarint(buf, pos);
    const no = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) {
      const [v, p2] = readVarint(buf, p1);
      pos = p2;
      yield [no, wire, v];
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, p1);
      yield [no, wire, buf.subarray(p2, p2 + len)];
      pos = p2 + len;
    } else if (wire === 1) {
      yield [no, wire, buf.subarray(p1, p1 + 8)];
      pos = p1 + 8;
    } else if (wire === 5) {
      yield [no, wire, buf.subarray(p1, p1 + 4)];
      pos = p1 + 4;
    } else {
      throw new Error(`不支持的 protobuf 线型 ${wire}`);
    }
  }
}

function take(buf: Buffer, field: number): Buffer[] {
  const out: Buffer[] = [];
  for (const [no, , v] of readFields(buf)) if (no === field) out.push(v as Buffer);
  return out;
}

function first(buf: Buffer | undefined, field: number): Buffer | undefined {
  return buf ? take(buf, field)[0] : undefined;
}

function hexOrUndefined(id: Buffer | undefined): string | undefined {
  return id && id.length ? id.toString("hex") : undefined;
}

/** OTLP KeyValue 列表 → 扁平属性（stringValue / intValue / boolValue）。 */
function readAttrs(keyValues: Buffer[]): Attrs {
  const attrs: Attrs = {};
  for (const kv of keyValues) {
    const key = first(kv, 1)?.toString("utf8");
    const any = first(kv, 2);
    if (!key || !any) continue;
    // common.proto AnyValue：string=1, bool=2, int64=3, double=4
    for (const [no, , v] of readFields(any)) {
      if (no === 1) attrs[key] = (v as Buffer).toString("utf8");
      else if (no === 2) attrs[key] = v !== 0;
      else if (no === 3) attrs[key] = v as number;
      else if (no === 4) attrs[key] = (v as Buffer).readDoubleLE(0);
    }
  }
  return attrs;
}

/** OTLP/protobuf 收集夹具：只接受 application/x-protobuf（标准 OTLP/HTTP；Phoenix 等后端同款），解出 span。 */
function startCollector(): Promise<{
  server: Server;
  port: number;
  spans: () => OtelSpan[];
  rejectedContentTypes: () => string[];
  close: () => Promise<void>;
}> {
  const collected: OtelSpan[] = [];
  const rejected: string[] = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const type = String(req.headers["content-type"] ?? "");
        if (!type.startsWith("application/x-protobuf")) {
          rejected.push(type);
          res.writeHead(415);
          res.end();
          return;
        }
        try {
          const body = Buffer.concat(chunks);
          // TraceServiceRequest.resource_spans=1 → ResourceSpans.resource=1, scope_spans=2 → ScopeSpans.spans=2
          for (const rs of take(body, 1)) {
            const resource = readAttrs(take(first(rs, 1) ?? Buffer.alloc(0), 1));
            for (const ss of take(rs, 2)) {
              for (const sp of take(ss, 2)) {
                collected.push({
                  traceId: hexOrUndefined(first(sp, 1))!,
                  spanId: hexOrUndefined(first(sp, 2))!,
                  parentSpanId: hexOrUndefined(first(sp, 4)),
                  name: (first(sp, 5) ?? Buffer.alloc(0)).toString("utf8"),
                  attributes: readAttrs(take(sp, 9)),
                  resource,
                });
              }
            }
          }
          res.writeHead(200);
          res.end();
        } catch (e) {
          console.error("collector parse failed:", (e as Error).message);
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
        rejectedContentTypes: () => rejected,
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

describe("OTLP 导出", () => {
  it("收集夹具收到按 run id 关联的 trace 与步骤 span", async () => {
    const collector = await startCollector();
    try {
      installTracing({ endpoint: `http://127.0.0.1:${collector.port}/v1/traces`, scheduledDelayMillis: 50 });
      const { runId, claimToken } = await seedAndClaim();
      let modelParent: SpanContextLike | null | undefined;
      const outcome = await processClaimedRun({
        db,
        run: { id: runId, workerId: "w-trace", claimToken },
        deps: {
          createModelClient: (_config, info) => {
            modelParent = info.parent;
            return new FakeModelClient([
              turn({ toolCalls: [toolCall("refund_api", {})], finishReason: "tool_calls" }),
              turn({ content: "退款已完成。" }),
            ]);
          },
          createToolExecutor: async () => new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]),
        },
      });
      if (outcome === "taken_over") throw new Error("意外被接管");
      expect(outcome.status).toBe("succeeded");

      await flushTracing();
      await waitFor(() => collector.spans().length >= 6 || collector.rejectedContentTypes().length > 0);
      // 标准 OTLP/HTTP：必须是 protobuf，否则 Phoenix 等后端返回 415
      expect(collector.rejectedContentTypes()).toEqual([]);
      const mine = collector.spans().filter((s) => s.attributes["run.id"] === runId);
      const runSpan = mine.find((s) => s.name === "agent_run");
      expect(runSpan).toBeDefined();
      expect(runSpan!.parentSpanId).toBeUndefined(); // 根节点：Phoenix 列表与 trace 树都依赖它
      expect(runSpan!.attributes["run.mode"]).toBe("api");
      // 资源属性：Phoenix 按 openinference.project.name 分项目；service.name 标识来源服务
      expect(runSpan!.resource["service.name"]).toBe("agent-base-worker");
      expect(runSpan!.resource["openinference.project.name"]).toBe("agent-base");

      // 步骤 span：每个持久化步骤一条（模型调用、工具调用、工具结果、终步）
      const stepSpans = mine.filter((s) => s.name === "run_step");
      expect(stepSpans.map((s) => s.attributes["step.type"])).toEqual(["model_call", "tool_call", "tool_result", "model_call", "final"]);
      expect(mine.find((s) => s.name === "tool_execution")?.attributes["tool.name"]).toBe("refund_api");
      // OpenInference span kind：Phoenix 据此分类展示（否则全是 UNKNOWN）
      expect(Object.fromEntries(mine.map((s) => [s.name, s.attributes["openinference.span.kind"]]))).toEqual({
        agent_run: "AGENT",
        run_step: "CHAIN",
        tool_execution: "TOOL",
        run_terminal: "CHAIN",
      });

      // 规格：每次运行一条 trace —— trace id 由 run id 派生（审批后再次领取也归入同一条 trace）
      const hexRunId = runId.replace(/-/g, "");
      expect(new Set(mine.map((s) => s.traceId))).toEqual(new Set([hexRunId]));
      // 模型客户端在 run span 内创建并拿到 parent：模型调用 span 才会挂到同一棵树
      expect(modelParent?.traceId).toBe(hexRunId);
      // 同一 trace 且以 run span 为父
      expect(mine.filter((s) => s !== runSpan).every((s) => s.parentSpanId === runSpan!.spanId)).toBe(true);
      // trace.id 属性（按 run id 归组 trace 的约定）
      expect(mine.every((s) => s.attributes["trace.id"] === runId)).toBe(true);
    } finally {
      await collector.close();
    }
  });

  it("模型调用 span：挂在 run span 下，LLM 类型 + OpenInference token 统计", async () => {
    const collector = await startCollector();
    try {
      installTracing({ endpoint: `http://127.0.0.1:${collector.port}/v1/traces`, scheduledDelayMillis: 50 });
      const runId = "0af76519-1cd4-3dd8-8448-eb211c80319c";
      await withRunSpan({ runId, mode: "api" }, async (parent) => {
        const telemetry = modelCallTelemetry(runId, parent);
        // AI SDK v7 Telemetry 事件的真实字段（modelId / inputTokens / outputTokens）
        telemetry.onLanguageModelCallStart!({
          callId: "c1",
          provider: "anthropic.messages",
          modelId: "glm-4.6",
          tools: undefined,
        } as never);
        telemetry.onLanguageModelCallEnd!({
          callId: "c1",
          provider: "anthropic.messages",
          modelId: "glm-4.6",
          finishReason: "tool-calls",
          usage: { inputTokens: 223, outputTokens: 61, totalTokens: 284, inputTokenDetails: {} },
        } as never);
      });
      await flushTracing();
      await waitFor(() => collector.spans().length >= 2);
      const span = collector.spans().find((s) => s.name === "ai.model_call")!;
      const runSpan = collector.spans().find((s) => s.name === "agent_run")!;
      // 模型调用是 run span 的子节点，同一 trace
      expect(span.parentSpanId).toBe(runSpan.spanId);
      expect(new Set(collector.spans().map((s) => s.traceId))).toEqual(new Set([runId.replace(/-/g, "")]));
      // Phoenix 的 LLM 分析依赖这些属性
      expect(span.attributes).toMatchObject({
        "run.id": runId,
        "openinference.span.kind": "LLM",
        "llm.model_name": "glm-4.6",
        "llm.token_count.prompt": 223,
        "llm.token_count.completion": 61,
        "llm.token_count.total": 284,
      });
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
    expect(outcome.status).toBe("succeeded"); // trace 后端宕机不影响执行

    await flushTracing();
    await waitFor(() => errorSpy.mock.calls.some((c) => String(c[0]).includes("OTLP")));
    expect(errorSpy.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("tracingFromEnv", () => {
  it("读 OTLP_TRACES_ENDPOINT；user:pass 形式的 OTLP_BASIC_AUTH 转 base64", () => {
    expect(
      tracingFromEnv({ OTLP_TRACES_ENDPOINT: "http://phoenix:6006/v1/traces", OTLP_BASIC_AUTH: "pk:sk" }),
    ).toEqual({
      endpoint: "http://phoenix:6006/v1/traces",
      basicAuth: Buffer.from("pk:sk").toString("base64"),
    });
  });

  it("端点未设置或为空串（Compose 关闭导出的方式）即不启用", () => {
    expect(tracingFromEnv({})).toEqual({ endpoint: undefined, basicAuth: undefined });
    expect(tracingFromEnv({ OTLP_TRACES_ENDPOINT: "" })).toEqual({ endpoint: undefined, basicAuth: undefined });
  });
});
