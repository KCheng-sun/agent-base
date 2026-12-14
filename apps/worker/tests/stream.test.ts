import { sql } from "drizzle-orm";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { createCipher } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { processClaimedRun } from "../src/runner";
import { createRunEventServer } from "../src/stream";
import type { CompleteInput, ModelClient, ModelTurn, RunOutcome } from "@agent-base/core";
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "../../../packages/core/tests/fixtures.ts";
import { runStreamHub } from "../src/run-stream-hub";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");
const INTERNAL_TOKEN = "internal-tok";

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

/** 读 SSE 直到流结束（或超时），返回事件列表。 */
async function consumeSse(res: Response, timeoutMs = 8000): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const timer = setTimeout(() => reader.cancel(), timeoutMs);
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = /^event: (.*)$/m.exec(chunk);
        const data = /^data: (.*)$/m.exec(chunk);
        if (ev && data) events.push({ event: ev[1]!, data: JSON.parse(data[1]!) as Record<string, unknown> });
      }
    }
  } finally {
    clearTimeout(timer);
  }
  return events;
}

let server: Server;
let port = 0;

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
  server = createRunEventServer({ db, internalToken: INTERNAL_TOKEN, pollIntervalMs: 100 });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

afterEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
});

async function seedQueuedRun(): Promise<{ agentId: string; versionId: string }> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-sse', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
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
    sql`insert into runs (agent_id, agent_version_id, mode, status, policy, input) values (${agentId}::uuid, ${versionId}::uuid, 'api', 'queued', '{}'::jsonb, '帮我退款')`,
  );
  return { agentId, versionId };
}

describe("worker 内部 SSE 流", () => {
  it("按顺序推出状态 / 步骤 / 文本增量，终态后关闭", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    const runId = claimed!.id;
    const resPromise = fetch(`http://127.0.0.1:${port}/internal/runs/${runId}/events`, {
      headers: { "x-internal-token": INTERNAL_TOKEN },
    });
    // 订阅后驱动运行完成
    const res = await resPromise;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const consume = consumeSse(res);

    const outcome = await processClaimedRun({
      db,
      run: { id: runId, workerId: "w-sse", claimToken: claimed!.claimToken },
      deps: {
        createModelClient: () =>
          new FakeModelClient([
            turn({ toolCalls: [toolCall("refund_api", {})], finishReason: "tool_calls" }),
            turn({ content: "退款已完成。" }),
          ]),
        createToolExecutor: async () => new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]),
      },
    });
    expect(outcome === "taken_over" ? "taken_over" : outcome.status).toBe("succeeded");

    const events = await consume;
    const names = events.map((e) => e.event);
    // 状态 → 步骤（按 seq）→ 增量 → 终态状态 → 关闭
    expect(names[0]).toBe("status");
    const stepIdx = names.indexOf("step");
    const deltaIdx = names.indexOf("delta");
    const terminalIdx = names.lastIndexOf("status");
    expect(stepIdx).toBeGreaterThan(-1);
    expect(deltaIdx).toBeGreaterThan(stepIdx);
    expect(terminalIdx).toBeGreaterThan(deltaIdx);
    const stepSeqs = events.filter((e) => e.event === "step").map((e) => e.data["seq"]);
    expect(stepSeqs).toEqual([1, 2, 3, 4, 5]);
    const delta = events.find((e) => e.event === "delta")!;
    expect(delta.data["text"]).toBe("退款已完成。");
    expect(events.at(-1)!.data["status"]).toBe("succeeded");
  }, 20000);

  it("订阅已结束的运行：立即回放终态并关闭", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    await processClaimedRun({
      db,
      run: claimed!,
      deps: {
        createModelClient: () => new FakeModelClient([turn({ content: "好了。" })]),
        createToolExecutor: async () => new FakeToolExecutor([]),
      },
    });
    const res = await fetch(`http://127.0.0.1:${port}/internal/runs/${claimed!.id}/events`, {
      headers: { "x-internal-token": INTERNAL_TOKEN },
    });
    const events = await consumeSse(res, 3000);
    expect(events.at(-1)!.event).toBe("status");
    expect(events.at(-1)!.data["status"]).toBe("succeeded");
    // 已结束的运行没经历过实时增量：终稿兼容补发，且只发一次
    expect(events.filter((e) => e.event === "delta").map((e) => e.data["text"])).toEqual(["好了。"]);
  });

  it("健康检查端点：200", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/internal/health`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("内部 token 不对：401", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/internal/runs/${randomUUID()}/events`, {
      headers: { "x-internal-token": "wrong" },
    });
    expect(res.status).toBe(401);
  });
});

async function claimInfoOf(runId: string): Promise<string> {
  const res = (await db.execute(sql`select claim_token from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<{ claim_token: string }> };
  return res.rows[0]!.claim_token;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** 可由测试分步放行的模型：放行第一道闸后发思考与半截正文，第二道闸后发剩余正文并返回。 */
class GatedModelClient implements ModelClient {
  readonly started = deferred();
  readonly firstGate = deferred();
  readonly secondGate = deferred();

  async complete(input: CompleteInput): Promise<ModelTurn> {
    this.started.resolve();
    await this.firstGate.promise;
    input.onReasoningDelta?.("先想想");
    input.onTextDelta?.("退款");
    await this.secondGate.promise;
    input.onTextDelta?.("完成");
    return turn({ content: "退款完成" });
  }
}

/** 边读边攒的 SSE 消费者：可在流进行中断言「到目前为止」的事件。 */
class SseTap {
  readonly events: SseEvent[] = [];
  done = false;
  private buf = "";

  constructor(res: Response) {
    void this.pump(res.body!);
  }

  private async pump(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = this.buf.indexOf("\n\n")) !== -1) {
          const chunk = this.buf.slice(0, idx);
          this.buf = this.buf.slice(idx + 2);
          const ev = /^event: (.*)$/m.exec(chunk);
          const data = /^data: (.*)$/m.exec(chunk);
          if (ev && data) this.events.push({ event: ev[1]!, data: JSON.parse(data[1]!) as Record<string, unknown> });
        }
      }
    } catch {
      // 被中止的流
    }
    this.done = true;
  }

  async waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (!pred()) {
      if (Date.now() > until) throw new Error("waitFor 超时：" + JSON.stringify(this.events));
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

/** 两轮模型：第一轮直接给工具调用；第二轮一进来（紧跟工具结果落库）就发思考，再等闸门结束。 */
class ToolThenReasonModel implements ModelClient {
  readonly firstGate = deferred();
  readonly secondTurn = deferred();
  readonly gate = deferred();
  private turnNo = 0;

  async complete(input: CompleteInput): Promise<ModelTurn> {
    this.turnNo += 1;
    if (this.turnNo === 1) {
      await this.firstGate.promise;
      return turn({ toolCalls: [toolCall("refund_api", {})], finishReason: "tool_calls" });
    }
    input.onReasoningDelta?.("工具结果到手，再想想");
    this.secondTurn.resolve();
    await this.gate.promise;
    return turn({ content: "退款完成" });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const eventsUrl = (runId: string) => `http://127.0.0.1:${port}/internal/runs/${runId}/events`;
const EVENTS_HEADERS = { "x-internal-token": INTERNAL_TOKEN };

describe("worker 内部 SSE 流：实时增量", () => {
  it("进行中的运行：实时思考 / 正文增量早于终态到达，全程不重复下发终稿", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    const runId = claimed!.id;
    const model = new GatedModelClient();
    const runPromise = processClaimedRun({
      db,
      run: { id: runId, workerId: "w-sse", claimToken: claimed!.claimToken },
      deps: { createModelClient: () => model, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    await model.started.promise;

    const tap = new SseTap(await fetch(eventsUrl(runId), { headers: EVENTS_HEADERS }));
    await tap.waitFor(() => tap.events.some((e) => e.event === "status" && e.data["status"] === "running"));
    expect(tap.events.filter((e) => e.event === "delta")).toEqual([]);

    model.firstGate.resolve();
    await tap.waitFor(() => tap.events.some((e) => e.event === "delta" && e.data["text"] === "退款"));
    const names = tap.events.map((e) => e.event);
    expect(names.indexOf("reasoning_delta")).toBeLessThan(names.indexOf("delta"));
    expect(tap.events.some((e) => e.event === "status" && ["succeeded", "failed"].includes(String(e.data["status"])))).toBe(false);

    model.secondGate.resolve();
    expect(await runPromise).toMatchObject({ status: "succeeded" });
    await tap.waitFor(() => tap.done);
    expect(tap.events.filter((e) => e.event === "delta").map((e) => e.data)).toEqual([
      { text: "退款", turn: 1 },
      { text: "完成", turn: 1 },
    ]);
    expect(tap.events.filter((e) => e.event === "reasoning_delta").map((e) => e.data)).toEqual([{ text: "先想想", turn: 1 }]);
    expect(tap.events.at(-1)!.event).toBe("status");
    expect(tap.events.at(-1)!.data["status"]).toBe("succeeded");
  }, 20000);

  it("运行中后订阅：先推库里的状态，再补发缓冲的思考与正文，然后接实时增量", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    const runId = claimed!.id;
    const model = new GatedModelClient();
    const runPromise = processClaimedRun({
      db,
      run: { id: runId, workerId: "w-sse", claimToken: claimed!.claimToken },
      deps: { createModelClient: () => model, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    await model.started.promise;
    model.firstGate.resolve();
    await sleep(50); // 等增量进了 hub 缓冲

    const tap = new SseTap(await fetch(eventsUrl(runId), { headers: EVENTS_HEADERS }));
    await tap.waitFor(() => tap.events.some((e) => e.event === "delta" && e.data["text"] === "退款"));
    expect(tap.events.filter((e) => e.event !== "step").map((e) => e.event)).toEqual(["status", "reasoning_delta", "delta"]);

    model.secondGate.resolve();
    await runPromise;
    await tap.waitFor(() => tap.done);
    expect(tap.events.filter((e) => e.event === "delta").map((e) => e.data["text"])).toEqual(["退款", "完成"]);
  }, 20000);

  it("工具结果落库后才到来的下一轮思考：必须排在对应该落库的 step 事件之后", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    const runId = claimed!.id;
    const model = new ToolThenReasonModel();
    const runPromise = processClaimedRun({
      db,
      run: { id: runId, workerId: "w-sse", claimToken: claimed!.claimToken },
      deps: { createModelClient: () => model, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    // 读库放慢，撑开「落库通知 → 读库完成」之间的窗口：此时到达的思考增量最容易被提前发出
    const slowDb = { execute: (query: unknown) => new Promise((resolve) => setTimeout(() => resolve(db.execute(query as never)), 150)) } as unknown as typeof db;
    const slowServer = createRunEventServer({ db: slowDb, internalToken: INTERNAL_TOKEN, pollIntervalMs: 100 });
    await new Promise<void>((resolve) => slowServer.listen(0, "127.0.0.1", resolve));
    const slowPort = (slowServer.address() as { port: number }).port;
    const tap = new SseTap(await fetch(`http://127.0.0.1:${slowPort}/internal/runs/${runId}/events`, { headers: EVENTS_HEADERS }));
    await tap.waitFor(() => tap.events.some((e) => e.event === "status" && e.data["status"] === "running"));
    model.firstGate.resolve(); // 首轮读库已结束：之后的工具调用落库与下一轮思考都落在下一次读库的窗口里
    await model.secondTurn.promise;
    await tap.waitFor(() => tap.events.some((e) => e.event === "step" && e.data["type"] === "tool_result"));
    await tap.waitFor(() => tap.events.some((e) => e.event === "reasoning_delta" && e.data["turn"] === 2));
    const order = tap.events.map((e) => `${e.event}:${String(e.data["type"] ?? e.data["turn"] ?? "")}`);
    expect(order.indexOf("step:tool_call")).toBeLessThan(order.indexOf("reasoning_delta:2"));
    expect(order.indexOf("step:tool_result")).toBeLessThan(order.indexOf("reasoning_delta:2"));

    model.gate.resolve();
    expect(await runPromise).toMatchObject({ status: "succeeded" });
    await tap.waitFor(() => tap.done);
    expect(tap.events.at(-1)!.data["status"]).toBe("succeeded");
    slowServer.close();
  }, 20000);

  it("客户端断开后不保留订阅", async () => {
    await seedQueuedRun();
    const [claimed] = await claimRuns({ db, workerId: "w-sse", limit: 1 });
    const runId = claimed!.id;
    const model = new GatedModelClient();
    const runPromise = processClaimedRun({
      db,
      run: { id: runId, workerId: "w-sse", claimToken: claimed!.claimToken },
      deps: { createModelClient: () => model, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    await model.started.promise;
    const ac = new AbortController();
    const tap = new SseTap(await fetch(eventsUrl(runId), { headers: EVENTS_HEADERS, signal: ac.signal }));
    await tap.waitFor(() => tap.events.some((e) => e.event === "status" && e.data["status"] === "running"));
    expect(runStreamHub.listenerCount(runId)).toBe(1);

    ac.abort();
    const until = Date.now() + 5000;
    while (runStreamHub.listenerCount(runId) > 0 && Date.now() < until) await sleep(10);
    expect(runStreamHub.listenerCount(runId)).toBe(0);

    model.firstGate.resolve();
    model.secondGate.resolve();
    await runPromise;
    expect(runStreamHub.listenerCount(runId)).toBe(0);
  }, 20000);
});
