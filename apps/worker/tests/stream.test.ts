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
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "../../../packages/core/tests/fixtures.ts";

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
    expect(events.some((e) => e.event === "delta" && e.data["text"] === "好了。")).toBe(true);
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
