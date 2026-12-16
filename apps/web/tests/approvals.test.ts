import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agents, approval_decisions, model_providers, run_steps, runs, users } from "@agent-base/db/schema";
import { db } from "../src/lib/server/db";
import { countPendingApprovals, listApprovalDecisions, listPendingApprovals } from "../src/lib/server/approvals";
import { resetDb } from "./setup";

const now = new Date("2026-12-16T12:00:00.000Z");

beforeEach(async () => {
  await resetDb();
  const [provider] = await db
    .insert(model_providers)
    .values({ name: "p", type: "openai-compatible", base_url: "http://stub", api_key_enc: "enc", models: [{ id: "m", contextWindow: 8192 }] })
    .returning();
  await db.insert(agents).values({ id: agentId, name: "退款助手", provider_id: provider!.id, model: "m", system_prompt: "hi", policy: {} });
});

const agentId = randomUUID();

async function seedRun(opts: { status?: string; minutesAgo: number; parentRunId?: string | null; withStep?: boolean; toolCalls?: unknown[]; mode?: string }) {
  const requestedAt = new Date(now.getTime() - opts.minutesAgo * 60_000);
  const toolCalls = opts.toolCalls ?? [{ call: { id: "c1", name: "refund_api", args: { amount: 200 } }, sensitive: true }];
  const [r] = await db
    .insert(runs)
    .values({
      agent_id: agentId,
      mode: opts.mode ?? "api",
      status: opts.status ?? "waiting_approval",
      input: "退款",
      policy: {},
      started_at: requestedAt,
      parent_run_id: opts.parentRunId ?? null,
      pending_approval: { stepSeq: 1, toolCalls },
    })
    .returning();
  if (opts.withStep !== false) {
    await db.insert(run_steps).values({ run_id: r!.id, seq: 1, type: "tool_call", started_at: requestedAt, duration_ms: 0, input: { name: "refund_api" } });
  }
  return r!;
}

describe("审批中心查询", () => {
  it("只列 waiting_approval（含子运行），等得最久的在前", async () => {
    const a = await seedRun({ minutesAgo: 30 });
    const b = await seedRun({ minutesAgo: 90 });
    const c = await seedRun({ minutesAgo: 10, parentRunId: a.id, mode: "api" });
    await seedRun({ minutesAgo: 120, status: "succeeded" });

    const page = await listPendingApprovals({});
    expect(page.items.map((i) => i.id)).toEqual([b.id, a.id, c.id]);
    expect(page.total).toBe(3);
    const child = page.items.find((i) => i.id === c.id)!;
    expect(child.parentRunId).toBe(a.id);
    expect(child.agentName).toBe("退款助手");
    expect(child.toolNames).toBe("refund_api");
    expect(child.argsSummary).toBe(JSON.stringify({ amount: 200 }));
    expect(child.requestedAt).toEqual(new Date(now.getTime() - 10 * 60_000));
    expect(page.items.find((i) => i.id === a.id)!.parentRunId).toBeNull();
  });

  it("多个工具名用「、」连接，参数摘要截到 60 字", async () => {
    await seedRun({
      minutesAgo: 5,
      toolCalls: [
        { call: { id: "c1", name: "refund_api", args: { amount: 200, reason: "x".repeat(100) } }, sensitive: true },
        { call: { id: "c2", name: "transfer_api", args: {} }, sensitive: true },
      ],
    });
    const [item] = (await listPendingApprovals({})).items;
    expect(item!.toolNames).toBe("refund_api、transfer_api");
    expect(item!.argsSummary.length).toBeLessThanOrEqual(60);
    expect(item!.argsSummary.endsWith("…")).toBe(true);
  });

  it("缺步骤时申请时刻退回 started_at", async () => {
    const r = await seedRun({ minutesAgo: 45, withStep: false });
    const [item] = (await listPendingApprovals({})).items;
    expect(item!.id).toBe(r.id);
    expect(item!.requestedAt).toEqual(r.started_at);
  });

  it("分页", async () => {
    await seedRun({ minutesAgo: 1 });
    await seedRun({ minutesAgo: 2 });
    await seedRun({ minutesAgo: 3 });
    const page = await listPendingApprovals({ page: 2, pageSize: 2 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(page.page).toBe(2);
  });

  it("countPendingApprovals 只数 waiting_approval", async () => {
    const parent = await seedRun({ minutesAgo: 1 });
    await seedRun({ minutesAgo: 2, parentRunId: parent.id });
    await seedRun({ minutesAgo: 3, status: "failed" });
    expect(await countPendingApprovals()).toBe(2);
    await db.update(runs).set({ status: "queued" }).where(eq(runs.status, "waiting_approval"));
    expect(await countPendingApprovals()).toBe(0);
  });
});

describe("审批历史查询", () => {
  async function seedDecision(opts: { decision: "approved" | "rejected" | "timeout"; decidedAt: Date; minutesWaited: number; by: string | null; names?: string[] }) {
    const r = await seedRun({ minutesAgo: opts.minutesWaited + 5, status: "failed" });
    const waitingSince = new Date(opts.decidedAt.getTime() - opts.minutesWaited * 60_000);
    await db.insert(approval_decisions).values({
      run_id: r.id,
      step_seq: 1,
      decision: opts.decision,
      decided_by: opts.by,
      decided_at: opts.decidedAt,
      tool_calls: (opts.names ?? ["refund_api"]).map((name) => ({ name, args: { amount: 1 } })),
      waiting_since: waitingSince,
    });
    return r;
  }

  it("按决定时间倒序；操作人显示名字、空名字退回邮箱、超时为空；等待时长 = 决定时间 - 开始等待", async () => {
    const [a] = await db.insert(users).values({ email: "a@x.io", password_hash: "x", role: "member", name: "张三" }).returning();
    const [b] = await db.insert(users).values({ email: "b@x.io", password_hash: "x", role: "admin", name: "" }).returning();
    const approved = await seedDecision({ decision: "approved", decidedAt: new Date("2026-12-16T10:00:00Z"), minutesWaited: 5, by: a!.id, names: ["refund_api", "notify"] });
    await seedDecision({ decision: "rejected", decidedAt: new Date("2026-12-16T11:00:00Z"), minutesWaited: 30, by: b!.id });
    await seedDecision({ decision: "timeout", decidedAt: new Date("2026-12-16T12:00:00Z"), minutesWaited: 60, by: null });

    const page = await listApprovalDecisions({});
    expect(page.total).toBe(3);
    expect(page.items.map((i) => i.decision)).toEqual(["timeout", "rejected", "approved"]);
    const [timeout, rejected, ok] = page.items;
    expect(timeout).toMatchObject({ decision: "timeout", operatorName: null, waitingMs: 60 * 60_000, toolNames: "refund_api", agentName: "退款助手" });
    expect(rejected).toMatchObject({ decision: "rejected", operatorName: "b@x.io", waitingMs: 30 * 60_000 });
    expect(ok).toMatchObject({ decision: "approved", operatorName: "张三", waitingMs: 5 * 60_000, toolNames: "refund_api、notify", runId: approved.id });
    expect(ok!.decidedAt).toEqual(new Date("2026-12-16T10:00:00Z"));
  });

  it("分页", async () => {
    await seedDecision({ decision: "approved", decidedAt: new Date("2026-12-16T10:00:00Z"), minutesWaited: 1, by: null });
    await seedDecision({ decision: "approved", decidedAt: new Date("2026-12-16T10:01:00Z"), minutesWaited: 1, by: null });
    await seedDecision({ decision: "approved", decidedAt: new Date("2026-12-16T10:02:00Z"), minutesWaited: 1, by: null });
    const page = await listApprovalDecisions({ page: 2, pageSize: 2 });
    expect(page.total).toBe(3);
    expect(page.page).toBe(2);
    expect(page.items.map((i) => i.decidedAt.toISOString().slice(11, 16))).toEqual(["10:00"]);
  });
});
