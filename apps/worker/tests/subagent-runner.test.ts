import { asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRuns, createDb, migrate } from "@agent-base/db";
import { run_steps, runs } from "@agent-base/db/schema";
import { createCipher } from "@agent-base/core";
import { TEST_DATABASE_URL } from "./setup";
import { processClaimedRun } from "../src/runner";
import { FakeModelClient, turn, toolCall } from "../../../packages/core/tests/fixtures.ts";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);
const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");
const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null };

let providerId: string;

async function seedProvider() {
  await db.execute(
    sql`insert into model_providers (name, type, base_url, api_key_enc, models) values ('stub-sub', 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb) on conflict (name) do nothing`,
  );
  providerId = ((await db.execute(sql`select id from model_providers where name = 'stub-sub'`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
}

/** 建智能体 + v1 版本，返回 agentId/versionId */
async function seedAgent(name: string, config: Record<string, unknown>): Promise<{ agentId: string; versionId: string }> {
  const agentId = randomUUID();
  const versionId = randomUUID();
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy, production_version_id) values (${agentId}::uuid, ${name}, ${providerId}::uuid, 'chat', ${JSON.stringify(POLICY)}::jsonb, ${versionId}::uuid)`,
  );
  await db.execute(
    sql`insert into agent_versions (id, agent_id, version, config) values (${versionId}::uuid, ${agentId}::uuid, 1, ${JSON.stringify(config)}::jsonb)`,
  );
  return { agentId, versionId };
}

const baseConfig = (extra: Record<string, unknown> = {}) => ({
  systemPrompt: "你是助理。",
  model: { providerId, model: "chat" },
  fallbackModel: null,
  policy: POLICY,
  tools: [],
  skills: [],
  subagents: [],
  ...extra,
});

async function insertRun(agentId: string, versionId: string, input: string, extra: { parentRunId?: string; parentToolCallId?: string; mode?: string } = {}) {
  await db.execute(
    sql`insert into runs (agent_id, agent_version_id, mode, policy, input, parent_run_id, parent_tool_call_id)
        values (${agentId}::uuid, ${versionId}::uuid, ${extra.mode ?? "api"}, ${JSON.stringify(POLICY)}::jsonb, ${input}, ${extra.parentRunId ?? null}::uuid, ${extra.parentToolCallId ?? null})`,
  );
  const runId = ((await db.execute(sql`select id from runs order by created_at desc limit 1`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
  const [claimed] = await claimRuns({ db, workerId: "w-test", limit: 1 });
  return { runId, claimToken: claimed!.claimToken };
}

const childRunsOf = (parentRunId: string) =>
  db.select().from(runs).where(eq(runs.parent_run_id, parentRunId)).orderBy(asc(runs.created_at));
const stepsOf = (runId: string) =>
  db.select().from(run_steps).where(eq(run_steps.run_id, runId)).orderBy(asc(run_steps.seq));

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
  await seedProvider();
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs, run_steps restart identity cascade`);
  await db.execute(sql`truncate table agent_versions, agents restart identity cascade`);
});

describe("子智能体工具处理器（Task 4.3）", () => {
  it("父调用子智能体：创建独立子运行（parent_run_id / parent_tool_call_id / 同 mode），结果回喂父", async () => {
    const child = await seedAgent("Researcher", baseConfig({ systemPrompt: "你是研究员。" }));
    const parent = await seedAgent("Orchestrator", baseConfig({ subagents: [{ agentId: child.agentId, name: "Researcher", description: "查资料", versionId: child.versionId, version: 1 }] }));

    const { runId: parentRunId, claimToken } = await insertRun(parent.agentId, parent.versionId, "帮我调研");

    // 父模型：先调 run_subagent_researcher，再总结；子模型：直接回答
    const parentClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("run_subagent_researcher", { input: "查一下 X" })], finishReason: "tool_calls" }),
      turn({ content: "结论：X 很好。" }),
    ]);
    const childClient = new FakeModelClient([turn({ content: "X 的资料如下……" })]);

    const outcome = await processClaimedRun({
      db,
      run: { id: parentRunId, workerId: "w-test", claimToken },
      deps: {
        createModelClient: (_config, info) => (info.runId === parentRunId ? parentClient : childClient),
        createToolExecutor: async () => ({ execute: async () => ({ ok: false, error: "unexpected" }) }),
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    expect(outcome.finalOutput).toBe("结论：X 很好。");

    const children = await childRunsOf(parentRunId);
    expect(children).toHaveLength(1);
    expect(children[0]!.agent_id).toBe(child.agentId);
    expect(children[0]!.agent_version_id).toBe(child.versionId);
    expect(children[0]!.mode).toBe("api");
    expect(children[0]!.status).toBe("succeeded");
    expect(children[0]!.parent_tool_call_id).toBeTruthy();

    // 父的 tool_result 步骤含子运行输出与 ref.runId
    const parentSteps = await stepsOf(parentRunId);
    const tr = parentSteps.find((s) => s.type === "tool_result")!;
    expect(String(tr.output)).toContain("X 的资料如下");
    expect(tr.input).toMatchObject({ ref: { runId: children[0]!.id } });

    // 子运行有自己的步骤
    const childSteps = await stepsOf(children[0]!.id);
    expect(childSteps.map((s) => s.type)).toEqual(["model_call", "final"]);
  });

  it("子运行失败：错误文本回喂父，父继续由模型决定", async () => {
    const child = await seedAgent("Failer", baseConfig({ policy: { ...POLICY, maxSteps: 1 } }));
    const parent = await seedAgent("P", baseConfig({ subagents: [{ agentId: child.agentId, name: "Failer", description: null, versionId: child.versionId, version: 1 }] }));
    const { runId: parentRunId, claimToken } = await insertRun(parent.agentId, parent.versionId, "go");

    // 子：每次都要求调工具（maxSteps=1 → step_limit_exceeded）
    const childClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("nonexistent", {})], finishReason: "tool_calls" }),
      turn({ toolCalls: [toolCall("nonexistent", {})], finishReason: "tool_calls" }),
      turn({ toolCalls: [toolCall("nonexistent", {})], finishReason: "tool_calls" }),
    ]);
    const parentClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("run_subagent_failer", { input: "x" })], finishReason: "tool_calls" }),
      turn({ content: "子失败了我自己处理。" }),
    ]);

    const outcome = await processClaimedRun({
      db,
      run: { id: parentRunId, workerId: "w-test", claimToken },
      deps: {
        createModelClient: (_c, info) => (info.runId === parentRunId ? parentClient : childClient),
        createToolExecutor: async () => ({ execute: async () => ({ ok: false, error: "unknown" }) }),
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    expect(outcome.status).toBe("succeeded");
    expect(outcome.finalOutput).toBe("子失败了我自己处理。");

    const children = await childRunsOf(parentRunId);
    expect(children[0]!.status).toBe("failed");
    const parentSteps = (await stepsOf(parentRunId)).filter((s) => s.type === "tool_result");
    expect(parentSteps[0]!.error).toContain("子智能体「Failer」运行失败：step_limit_exceeded");
  });

  it("子运行进入 waiting_approval：父不阻塞并拿到提示；批准后再次调用复用同一子运行并返回结果", async () => {
    const child = await seedAgent("Sensitive", baseConfig({ tools: [{ toolId: randomUUID(), name: "refund_api", description: "", inputSchema: { type: "object", properties: {} }, kind: "http", sensitive: true, httpMethod: "POST", httpUrl: "http://x", httpParamLocation: "body" }] }));
    const parent = await seedAgent("P2", baseConfig({ subagents: [{ agentId: child.agentId, name: "Sensitive", description: null, versionId: child.versionId, version: 1 }] }));
    const { runId: parentRunId, claimToken } = await insertRun(parent.agentId, parent.versionId, "go");

    const childClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("refund_api", {})], finishReason: "tool_calls" }),
      turn({ content: "退款完成。" }),
    ]);
    const parentClient = new FakeModelClient([
      turn({ toolCalls: [toolCall("run_subagent_sensitive", { input: "退款" })], finishReason: "tool_calls" }),
      turn({ toolCalls: [toolCall("run_subagent_sensitive", { input: "退款" })], finishReason: "tool_calls" }),
      turn({ content: "搞定。" }),
    ]);

    const outcome = await processClaimedRun({
      db,
      run: { id: parentRunId, workerId: "w-test", claimToken },
      deps: {
        createModelClient: (_c, info) => (info.runId === parentRunId ? parentClient : childClient),
        createToolExecutor: async (config) => {
          // 子的 sensitive 工具：只有第二次（批准后）才真正执行
          let n = 0;
          return {
            execute: async () => {
              n++;
              return n === 1 ? { ok: false, error: "should not reach (approval gate)" } : { ok: true, content: "退款成功" };
            },
            _config: config,
          } as never;
        },
      },
    });
    if (outcome === "taken_over") throw new Error("意外被接管");
    // 父第一次调用：子进入 waiting_approval → 父拿到提示；第二次调用：子仍 waiting → 复用，返回当前状态提示
    expect(outcome.status).toBe("succeeded");
    const children = await childRunsOf(parentRunId);
    expect(children).toHaveLength(1);
    expect(children[0]!.status).toBe("waiting_approval");
    const parentSteps = (await stepsOf(parentRunId)).filter((s) => s.type === "tool_result");
    expect(parentSteps).toHaveLength(2);
    expect(String(parentSteps[0]!.output)).toContain("等待审批");
    expect(String(parentSteps[1]!.output)).toContain("等待审批");

    // 批准子运行：把 pending_approval 转为 queued（由 approve 动作完成），worker 再领取
    await db.execute(
      sql`update runs set status = 'queued', worker_id = null, claim_token = null where id = ${children[0]!.id}::uuid`,
    );
    const [claimedChild] = await claimRuns({ db, workerId: "w-test", limit: 1 });
    expect(claimedChild!.id).toBe(children[0]!.id);
    const childOutcome = await processClaimedRun({
      db,
      run: { id: claimedChild!.id, workerId: "w-test", claimToken: claimedChild!.claimToken },
      deps: {
        createModelClient: () => childClient,
        createToolExecutor: async () => ({ execute: async () => ({ ok: true, content: "退款成功" }) }),
      },
    });
    if (childOutcome === "taken_over") throw new Error("意外被接管");
    expect(childOutcome.status).toBe("succeeded");
    expect(childOutcome.finalOutput).toBe("退款完成。");

    // 父再次调用同一子智能体：复用已终态子运行，不新建
    const parentClient2 = new FakeModelClient([
      turn({ toolCalls: [toolCall("run_subagent_sensitive", { input: "退款" })], finishReason: "tool_calls" }),
      turn({ content: "最终。" }),
    ]);
    await db.execute(sql`insert into runs (agent_id, agent_version_id, mode, policy, input, parent_run_id, parent_tool_call_id) values (${parent.agentId}::uuid, ${parent.versionId}::uuid, 'api', ${JSON.stringify(POLICY)}::jsonb, 'again', ${parentRunId}::uuid, 'second')`);
    // 直接通过 processClaimedRun 跑一个「父再调」的新父运行不现实（parent_run_id 复用条件），改为验证 handler 的复用逻辑：
    const { findReusableChildRun } = await import("../src/subagent-runner");
    const reused = await findReusableChildRun(db, { parentRunId, agentId: child.agentId, input: "退款" });
    expect(reused?.id).toBe(children[0]!.id);
    expect(reused?.status).toBe("succeeded");
  });

  it("嵌套深度超过 MAX_SUBAGENT_DEPTH 时拒绝，未超时返回 null", async () => {
    const root = await seedAgent("Root2", baseConfig());
    const first = await insertRun(root.agentId, root.versionId, "deep");
    const { checkSubagentDepth } = await import("../src/subagent-runner");
    expect(await checkSubagentDepth(db, first.runId)).toBeNull();

    // 再造 4 层祖先 → 当前运行是第 5 层（含根）→ 已到上限，不得再调
    let pid: string = first.runId;
    for (let i = 0; i < 4; i++) {
      const id = randomUUID();
      await db.execute(
        sql`insert into runs (id, agent_id, agent_version_id, mode, policy, input, parent_run_id) values (${id}::uuid, ${root.agentId}::uuid, ${root.versionId}::uuid, 'api', ${JSON.stringify(POLICY)}::jsonb, 'anc', ${pid}::uuid)`,
      );
      pid = id;
    }
    expect(await checkSubagentDepth(db, pid)).toContain("子智能体嵌套超过上限");
  });
});
