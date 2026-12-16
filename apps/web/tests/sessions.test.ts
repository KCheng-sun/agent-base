import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { run_steps } from "@agent-base/db/schema";
import { get, mustCookie, post, resetDb } from "./setup";
import { createAgent, deleteAgent, publishAgent, updateAgent, type AgentView } from "../src/lib/server/agents";
import { listRuns } from "../src/lib/server/runs";
import { deleteSession, getSession, listSessions } from "../src/lib/server/sessions";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as chatRunRoute } from "../src/app/api/agents/[id]/chat/runs/route";
import { GET as listSessionsRoute } from "../src/app/api/sessions/route";
import { DELETE as deleteSessionRoute, GET as getSessionRoute } from "../src/app/api/sessions/[id]/route";

const POLICY = { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null };
let cookie: string;

async function seedAgent(name: string, systemPrompt = "你是退款专员。"): Promise<AgentView> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', 'http://stub/v1', 'enc', '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  return (await createAgent({
    name,
    description: "",
    systemPrompt,
    providerId,
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: POLICY,
    toolIds: [],
    skillIds: [],
  })) as AgentView;
}

/** 以登录用户身份经对话发起接口发一条消息（缺省生产版本）。 */
async function chat(agentId: string, message: string, sessionId?: string, target?: "production" | "draft") {
  await new Promise((r) => setTimeout(r, 5)); // 最近活跃时间取 JS 时间（毫秒精度），错开避免并列
  return chatRunRoute(
    post({ message, ...(sessionId ? { sessionId } : {}), ...(target ? { target } : {}) }, cookie),
    { params: Promise.resolve({ id: agentId }) },
  );
}

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const del = (pathname: string, c: string | null = cookie) =>
  new Request(`http://localhost${pathname}`, { method: "DELETE", headers: c ? { cookie: c } : {} });

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
  await db.execute(sql`truncate table conversations restart identity cascade`);
});

describe("会话元数据：对话发起时 upsert", () => {
  it("新会话：创建记录，标题取首条消息压成单行后的前 40 字，模式为 chat", async () => {
    const agent = await seedAgent("客服");
    await publishAgent(agent.id);
    const res = await chat(agent.id, "  帮我查询今天的订单退款政策，\n顺便说一下时效。", "s-new");
    expect(res.status).toBe(201);
    const [s] = (await listSessions({ agentId: agent.id })).items;
    expect(s).toMatchObject({ id: "s-new", agentId: agent.id, agentName: "客服", mode: "chat", runCount: 1 });
    expect(s!.title).toBe("帮我查询今天的订单退款政策， 顺便说一下时效。".slice(0, 40));
  });

  it("同会话第二条消息：不重复创建，只更新最近活跃时间，标题不变；调试草稿的会话模式为 playground", async () => {
    const agent = await seedAgent("客服");
    await publishAgent(agent.id);
    await chat(agent.id, "第一条", "s-two");
    const [before] = (await listSessions({ agentId: agent.id })).items;
    await new Promise((r) => setTimeout(r, 15));
    await chat(agent.id, "第二条", "s-two");
    const all = (await listSessions({ agentId: agent.id })).items;
    expect(all).toHaveLength(1);
    expect(all[0]!.title).toBe("第一条");
    expect(all[0]!.runCount).toBe(2);
    expect(new Date(all[0]!.updatedAt).getTime()).toBeGreaterThan(new Date(before!.updatedAt).getTime());

    await chat(agent.id, "调试一下", "s-draft", "draft");
    expect((await listSessions({ agentId: agent.id })).items.find((s) => s.id === "s-draft")).toMatchObject({ mode: "playground", title: "调试一下" });
  });
});

describe("会话列表", () => {
  it("按最近活跃倒序；按智能体与关键词（标题或消息）筛选；不含已删除会话", async () => {
    const a = await seedAgent("客服");
    const b = await seedAgent("物流");
    await publishAgent(a.id);
    await publishAgent(b.id);
    await chat(a.id, "查退款政策", "s1");
    await chat(a.id, "订单 123 的物流到哪了", "s1");
    await chat(a.id, "改地址", "s2");
    await chat(b.id, "运费怎么算", "s3");

    const ofA = (await listSessions({ agentId: a.id })).items;
    expect(ofA.map((s) => [s.id, s.runCount])).toEqual([["s2", 1], ["s1", 2]]);
    const all = (await listSessions()).items;
    expect(all.map((s) => s.id).sort()).toEqual(["s1", "s2", "s3"]);
    expect(all.find((s) => s.id === "s3")).toMatchObject({ agentName: "物流", mode: "chat" });

    expect((await listSessions({ q: "退款" })).items.map((s) => s.id)).toEqual(["s1"]);
    // 关键词命中该会话后面的消息而不是标题；智能体名不算
    expect((await listSessions({ q: "物流" })).items.map((s) => s.id)).toEqual(["s1"]);
    expect((await listSessions({ agentId: a.id, q: "物流" })).items.map((s) => s.id)).toEqual(["s1"]);
    expect((await listSessions({ q: "不存在的词" })).items).toEqual([]);

    expect(await deleteSession("s2")).toBe(true);
    expect((await listSessions({ agentId: a.id })).items.map((s) => s.id)).toEqual(["s1"]);

    // 智能体删除后，它的会话也不再列出（运行记录仍在）
    await deleteAgent(b.id);
    expect((await listSessions()).items.map((s) => s.id)).toEqual(["s1"]);
  });

  it("GET /api/sessions：未登录 401；登录后返回 { sessions }", async () => {
    const agent = await seedAgent("客服");
    await publishAgent(agent.id);
    await chat(agent.id, "你好", "s-http");
    expect((await listSessionsRoute(get("/api/sessions"))).status).toBe(401);
    const res = await listSessionsRoute(get(`/api/sessions?agentId=${agent.id}&q=你好`, cookie));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: Array<{ id: string; title: string }> };
    expect(body.sessions.map((s) => s.id)).toEqual(["s-http"]);
  });
});

describe("会话详情", () => {
  it("返回元数据与全部运行（按时间正序）及各自步骤", async () => {
    const agent = await seedAgent("客服");
    await publishAgent(agent.id);
    await chat(agent.id, "第一问", "s-detail");
    await chat(agent.id, "第二问", "s-detail");
    const runsInSession = (await listRuns({ sessionId: "s-detail" })).items;
    const first = runsInSession.find((r) => r.input === "第一问")!;
    await db.insert(run_steps).values([
      { run_id: first.id, seq: 1, type: "model_call", started_at: new Date(), duration_ms: 5, input: {}, output: { content: "", toolCalls: [], reasoning: "想一想" }, tokens: { totalTokens: 3 }, model: "chat" },
      { run_id: first.id, seq: 2, type: "final", started_at: new Date(), duration_ms: 1, input: {}, output: { content: "第一答" }, tokens: null, model: null },
    ]);

    const detail = await getSession("s-detail");
    expect(detail!.session).toMatchObject({ id: "s-detail", agentId: agent.id, agentName: "客服", title: "第一问", mode: "chat" });
    expect(detail!.runs.items.map((r) => [r.input, r.steps.length])).toEqual([
      ["第一问", 2],
      ["第二问", 0],
    ]);
    expect(detail!.runs.items[0]!.steps[0]!.output).toMatchObject({ reasoning: "想一想" });
    expect(await getSession("nope")).toBeNull();

    const res = await getSessionRoute(get("/api/sessions/s-detail", cookie), idCtx("s-detail"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { runs: unknown[] }).runs).toHaveLength(2);
    expect((await getSessionRoute(get("/api/sessions/nope", cookie), idCtx("nope"))).status).toBe(404);
  });

  it("有摘要时详情与 /api/runs?sessionId= 都返回 summary / summarizedRounds；无摘要为 null / 0（session-summary spec）", async () => {
    const agent = await seedAgent("摘要客服");
    await publishAgent(agent.id);
    await chat(agent.id, "第一问", "s-summary");
    expect(await getSession("s-summary")).toMatchObject({ session: { summary: null, summarizedRounds: 0 } });
    await db.execute(sql`update conversations set summary = '用户叫小明。', summarized_rounds = 3 where id = 's-summary'`);
    expect(await getSession("s-summary")).toMatchObject({ session: { summary: "用户叫小明。", summarizedRounds: 3 } });
    const listed = await listRuns({ sessionId: "s-summary" });
    expect(listed).toMatchObject({ summary: "用户叫小明。", summarizedRounds: 3 });
    // 不带 sessionId 的列表查询不查会话表
    expect(await listRuns({})).toMatchObject({ summary: null, summarizedRounds: 0 });
  });
});

describe("软删除会话", () => {
  it("列表里消失，运行记录与步骤仍在；重复删除返回 false / 404", async () => {
    const agent = await seedAgent("客服");
    await publishAgent(agent.id);
    await chat(agent.id, "要删的会话", "s-del");
    const runId = (await listRuns({ sessionId: "s-del" })).items[0]!.id;
    await db.insert(run_steps).values({ run_id: runId, seq: 1, type: "final", started_at: new Date(), duration_ms: 1, input: {}, output: null, tokens: null, model: null });

    expect((await deleteSessionRoute(del("/api/sessions/s-del"), idCtx("s-del"))).status).toBe(204);
    expect((await listSessions({ agentId: agent.id })).items).toEqual([]);
    expect((await listRuns({ sessionId: "s-del" })).items.map((r) => r.id)).toEqual([runId]);
    const steps = await db.select().from(run_steps).where(eq(run_steps.run_id, runId));
    expect(steps).toHaveLength(1);

    expect(await deleteSession("s-del")).toBe(false);
    expect((await deleteSessionRoute(del("/api/sessions/s-del"), idCtx("s-del"))).status).toBe(404);
    expect((await deleteSessionRoute(del("/api/sessions/never"), idCtx("never"))).status).toBe(404);
  });
});
