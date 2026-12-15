import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { conversations } from "@agent-base/db/schema";
import { eq } from "drizzle-orm";
import { createCipher } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { processClaimedRun } from "../src/runner";
import { FakeModelClient, FakeToolExecutor, toolCall, turn } from "../../../packages/core/tests/fixtures.ts";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");

interface Seeded {
  runId: string;
  claimToken: string;
}

async function seedRun(overrides: { sensitive?: boolean; config?: Record<string, unknown> } = {}): Promise<Seeded> {
  const agentId = randomUUID();
  await db.execute(
    sql`insert into model_providers (name, type, base_url, api_key_enc, models) values ('stub', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, ${JSON.stringify([{ id: "chat", contextWindow: 64000 }])}::jsonb)`,
  );
  const providerId = (
    (await db.execute(sql`select id from model_providers where name = 'stub'`)) as unknown as { rows: Array<{ id: string }> }
  ).rows[0]!.id;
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
        inputSchema: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] },
        kind: "http",
        sensitive: overrides.sensitive ?? false,
        httpMethod: "POST",
        httpUrl: "http://stub/refund",
        httpParamLocation: "body",
      },
    ],
    skills: [{ skillId: randomUUID(), name: "refund_policy", body: "# 退款政策" }],
    ...overrides.config,
  };
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', ${JSON.stringify(config.policy)}::jsonb)`,
  );
  const versionId = randomUUID();
  await db.execute(
    sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
  );
  await db.execute(
    sql`insert into runs (agent_id, agent_version_id, mode, policy, input) values (${agentId}::uuid, ${versionId}::uuid, 'api', ${JSON.stringify(config.policy)}::jsonb, '帮我退款')`,
  );
  const runId = (
    (await db.execute(sql`select id from runs order by created_at desc limit 1`)) as unknown as { rows: Array<{ id: string }> }
  ).rows[0]!.id;
  const [claimed] = await claimRuns({ db, workerId: "w-test", limit: 1 });
  if (!claimed) throw new Error("领取失败");
  return { runId: claimed.id, claimToken: claimed.claimToken };
}

async function runRow(runId: string): Promise<Record<string, unknown>> {
  const res = (await db.execute(sql`select * from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<Record<string, unknown>> };
  return res.rows[0]!;
}

async function stepRows(runId: string): Promise<Array<Record<string, unknown>>> {
  const res = (await db.execute(sql`select * from run_steps where run_id = ${runId}::uuid order by seq`)) as unknown as {
    rows: Array<Record<string, unknown>>;
  };
  return res.rows;
}

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table conversations restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("worker 运行装配", () => {
  it("FakeModelClient 装配：跑完 queued 运行，状态、步骤、mode、token 用量正确", async () => {
    const { runId, claimToken } = await seedRun();
    const run = { id: runId, workerId: "w-test", claimToken };
    const outcome = await processClaimedRun({
      db,
      run,
      deps: {
        createModelClient: () =>
          new FakeModelClient([
            turn({ toolCalls: [toolCall("refund_api", { amount: 200 })], finishReason: "tool_calls", usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }),
            turn({ content: "退款已完成。", usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 } }),
          ]),
        createToolExecutor: async () => new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]),
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");

    const row = await runRow(runId);
    expect(row["status"]).toBe("succeeded");
    expect(row["final_output"]).toBe("退款已完成。");
    expect(row["mode"]).toBe("api"); // mode 随运行持久化
    expect(row["token_usage"]).toEqual({ promptTokens: 30, completionTokens: 15, totalTokens: 45 });
    expect(row["failure_reason"]).toBeNull();

    const steps = await stepRows(runId);
    expect(steps.map((s) => s["type"])).toEqual(["model_call", "tool_call", "tool_result", "model_call", "final"]);
    expect(steps[0]!["model"]).toBe("chat");

    // 消息历史持久化（系统提示含 skill 注入）
    const messages = row["messages"] as Array<{ role: string; content?: string }>;
    expect(messages[0]!.content).toContain("你是退款专员。");
    expect(messages[0]!.content).toContain("# 退款政策");
    expect(messages.at(-1)!.content).toBe("退款已完成。");
  });

  it("敏感工具：运行挂起为 waiting_approval，pending_approval 落库", async () => {
    const { runId, claimToken } = await seedRun({ sensitive: true });
    const outcome = await processClaimedRun({
      db,
      run: { id: runId, workerId: "w-test", claimToken },
      deps: {
        createModelClient: () => new FakeModelClient([turn({ toolCalls: [toolCall("refund_api", { amount: 200 })], finishReason: "tool_calls" })]),
        createToolExecutor: async () => new FakeToolExecutor([]),
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("waiting_approval");
    const row = await runRow(runId);
    expect(row["status"]).toBe("waiting_approval");
    const pending = row["pending_approval"] as { toolCalls: Array<{ call: { name: string; args: Record<string, unknown> } }> };
    expect(pending.toolCalls[0]!.call.name).toBe("refund_api");
    expect(pending.toolCalls[0]!.call.args).toEqual({ amount: 200 });
  });

  it("审批后恢复：pending_approval 视为已批准，原参数执行一次", async () => {
    const seeded = await seedRun({ sensitive: true });
    await processClaimedRun({
      db,
      run: { id: seeded.runId, workerId: "w-test", claimToken: seeded.claimToken },
      deps: {
        createModelClient: () => new FakeModelClient([turn({ toolCalls: [toolCall("refund_api", { amount: 200 })], finishReason: "tool_calls" })]),
        createToolExecutor: async () => new FakeToolExecutor([]),
      },
    });
    // 模拟批准：回到队列
    await db.execute(sql`update runs set status = 'queued' where id = ${seeded.runId}::uuid`);

    const [claimed2] = await claimRuns({ db, workerId: "w-test-2", limit: 1 });
    const executor = new FakeToolExecutor([{ result: { ok: true, content: "退款成功" } }]);
    const outcome = await processClaimedRun({
      db,
      run: claimed2!,
      deps: {
        createModelClient: () => new FakeModelClient([turn({ content: "退款已完成。" })]),
        createToolExecutor: async () => executor,
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    expect(executor.calls).toEqual([{ tool: "refund_api", args: { amount: 200 } }]);
    const row = await runRow(seeded.runId);
    expect(row["pending_approval"]).toBeNull();
  });

  it("被接管的运行：返回 taken_over，不再写步骤", async () => {
    const { runId, claimToken } = await seedRun();
    // 另一个 worker 接管（改 claim_token 模拟）
    await db.execute(sql`update runs set claim_token = 'other-token' where id = ${runId}::uuid`);
    const result = await processClaimedRun({
      db,
      run: { id: runId, workerId: "w-test", claimToken },
      deps: {
        createModelClient: () => new FakeModelClient([turn({ content: "x" })]),
        createToolExecutor: async () => new FakeToolExecutor([]),
      },
    });
    expect(result).toBe("taken_over");
    expect(await stepRows(runId)).toHaveLength(0);
  });
});

describe("会话滚动摘要（session-summary spec）", () => {
  async function seedSession(opts: { contextWindow: number; rounds: number; mode?: "chat" | "api"; withConversationRow?: boolean }) {
    const agentId = randomUUID();
    const providerId = randomUUID();
    await db.execute(
      sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-sum-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, ${JSON.stringify([{ id: "chat", contextWindow: opts.contextWindow }])}::jsonb)`,
    );
    await db.execute(
      sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
    );
    const config = {
      systemPrompt: "你是助手。",
      model: { providerId, model: "chat" },
      fallbackModel: null,
      policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
      tools: [],
      skills: [],
    };
    const versionId = randomUUID();
    await db.execute(
      sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
    );
    for (let i = 1; i <= opts.rounds; i++) {
      await db.execute(
        sql`insert into runs (agent_id, agent_version_id, mode, status, policy, input, final_output, session_id, finished_at)
            values (${agentId}::uuid, ${versionId}::uuid, ${opts.mode ?? "chat"}, 'succeeded', '{}'::jsonb, ${`第${i}轮问题：${"内容".repeat(100)}`}, ${`第${i}轮回答：${"结果".repeat(100)}`}, 'sess-sum', now())`,
      );
    }
    await db.execute(
      sql`insert into runs (agent_id, agent_version_id, mode, status, policy, input, session_id)
          values (${agentId}::uuid, ${versionId}::uuid, 'chat', 'queued', '{}'::jsonb, '当前问题', 'sess-sum')`,
    );
    if (opts.withConversationRow !== false) {
      await db.execute(
        sql`insert into conversations (id, agent_id, title, mode) values ('sess-sum', ${agentId}::uuid, 't', 'chat')`,
      );
    }
    const [claimed] = await claimRuns({ db, workerId: "w-sum", limit: 1 });
    return { agentId, claimed: claimed! };
  }

  it("超过窗口 70%：生成摘要写回 conversations，之后的模型请求系统提示带摘要且历史只剩未折叠轮次", async () => {
    const { claimed } = await seedSession({ contextWindow: 1500, rounds: 6 });
    const client = new FakeModelClient([
      turn({ content: "用户问了前几轮的问题。" }), // 摘要调用
      turn({ content: "好的。" }), // 主运行
    ]);
    const outcome = await processClaimedRun({
      db,
      run: claimed,
      deps: { createModelClient: () => client, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, "sess-sum"));
    expect(conv!.summary).toBe("用户问了前几轮的问题。");
    expect(conv!.summarized_rounds).toBeGreaterThan(0);
    expect(conv!.summarized_rounds).toBeLessThanOrEqual(6);
    const mainCall = client.calls[1]!;
    const msgs = mainCall.messages as Array<{ role: string; content: string }>;
    expect(msgs[0]!.content).toContain(`# 此前对话摘要（第 1–${conv!.summarized_rounds} 轮）`);
    expect(msgs[0]!.content).toContain("用户问了前几轮的问题。");
    // 历史 = 未折叠轮次（成对 user/assistant）+ 当前 user
    expect(msgs.filter((m) => m.role === "user")).toHaveLength(6 - conv!.summarized_rounds + 1);
    expect(msgs.filter((m) => m.role === "assistant")).toHaveLength(6 - conv!.summarized_rounds);
    expect(msgs[msgs.length - 1]!.content).toBe("当前问题");
  });

  it("未达 70%：不调摘要，conversations.summary 为空", async () => {
    const { claimed } = await seedSession({ contextWindow: 1_000_000, rounds: 2 });
    const client = new FakeModelClient([turn({ content: "好的。" })]);
    const outcome = await processClaimedRun({
      db,
      run: claimed,
      deps: { createModelClient: () => client, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    expect(client.calls).toHaveLength(1);
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, "sess-sum"));
    expect(conv!.summary).toBeNull();
    expect(conv!.summarized_rounds).toBe(0);
  });

  it("API 会话（mode=api 且无 conversations 行）：不生成也不读取摘要，只靠截断", async () => {
    const { claimed } = await seedSession({ contextWindow: 600, rounds: 6, mode: "api", withConversationRow: false });
    const client = new FakeModelClient([turn({ content: "好的。" })]);
    const outcome = await processClaimedRun({
      db,
      run: claimed,
      deps: { createModelClient: () => client, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    expect(client.calls).toHaveLength(1);
    expect((client.calls[0]!.messages[0] as { content: string }).content).not.toContain("此前对话摘要");
    const rows = await db.select().from(conversations).where(eq(conversations.id, "sess-sum"));
    expect(rows).toHaveLength(0);
  });

  it("摘要模型失败：保留旧摘要（这里为空）且主运行照常完成", async () => {
    const { claimed } = await seedSession({ contextWindow: 600, rounds: 6 });
    const client = new FakeModelClient([new Error("summary boom"), turn({ content: "好的。" })]);
    const outcome = await processClaimedRun({
      db,
      run: claimed,
      deps: { createModelClient: () => client, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, "sess-sum"));
    expect(conv!.summary).toBeNull();
  });
});

describe("会话历史", () => {
  it("同 session 第二轮运行：模型请求包含第一轮的输入与输出", async () => {
    const agentId = randomUUID();
    const providerId = randomUUID();
    await db.execute(
      sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, 'p-hist', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
    );
    await db.execute(
      sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
    );
    const config = {
      systemPrompt: "你是助手。",
      model: { providerId, model: "chat" },
      fallbackModel: null,
      policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
      tools: [],
      skills: [],
    };
    const versionId = randomUUID();
    await db.execute(
      sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
    );
    // 第一轮：已完成并留有输出
    await db.execute(
      sql`insert into runs (agent_id, agent_version_id, mode, status, policy, input, final_output, session_id, finished_at)
          values (${agentId}::uuid, ${versionId}::uuid, 'api', 'succeeded', '{}'::jsonb, '我叫小明', '你好小明！', 'sess-1', now())`,
    );
    // 第二轮：排队等待执行
    await db.execute(
      sql`insert into runs (agent_id, agent_version_id, mode, status, policy, input, session_id)
          values (${agentId}::uuid, ${versionId}::uuid, 'api', 'queued', '{}'::jsonb, '我叫什么？', 'sess-1')`,
    );
    const [claimed] = await claimRuns({ db, workerId: "w-hist", limit: 1 });
    const client = new FakeModelClient([turn({ content: "你是小明。" })]);
    const outcome = await processClaimedRun({
      db,
      run: claimed!,
      deps: { createModelClient: () => client, createToolExecutor: async () => new FakeToolExecutor([]) },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    const msgs = client.calls[0]!.messages as Array<{ role: string; content?: string }>;
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(msgs[1]!.content).toBe("我叫小明");
    expect(msgs[2]!.content).toBe("你好小明！");
    expect(msgs[3]!.content).toBe("我叫什么？");
  });
});
