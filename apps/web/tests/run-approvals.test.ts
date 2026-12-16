import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as approveRoute } from "../src/app/api/runs/[id]/approve/route";
import { POST as rejectRoute } from "../src/app/api/runs/[id]/reject/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { claimRuns, createDb } from "@agent-base/db";
import { db } from "../src/lib/server/db";
import { approveRun, rejectRun } from "../src/lib/server/runs";
import { mustCookie, post, resetDb } from "./setup";

const WAITING_SINCE = new Date("2026-12-16T11:00:00.000Z");
const ADMIN = { id: "" }; // beforeAll 里填 setup 创建的管理员

const queueDb = createDb(process.env.TEST_DATABASE_URL!);

const PENDING = {
  stepSeq: 1,
  toolCalls: [{ call: { id: "call_1", name: "refund_api", args: { amount: 200 } }, sensitive: true }],
};

async function seedRun(status: string): Promise<string> {
  const agentId = randomUUID();
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 6)}`}, 'openai-compatible', 'http://stub/v1', 'v1.A.B', '[]'::jsonb)`,
  );
  await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${agentId}::uuid, '客服', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
  );
  const runId = randomUUID();
  const pending = status === "waiting_approval" ? JSON.stringify(PENDING) : null;
  await db.execute(
    sql`insert into runs (id, agent_id, mode, status, policy, input, pending_approval, worker_id, claim_token)
        values (${runId}::uuid, ${agentId}::uuid, 'api', ${status}, '{}'::jsonb, '帮我退款', ${pending}::jsonb, 'w-old', 'tok-old')`,
  );
  if (status === "waiting_approval") {
    // 闸门步骤：进入等待的时刻即它的 started_at
    await db.execute(
      sql`insert into run_steps (run_id, seq, type, started_at, duration_ms, input) values (${runId}::uuid, 1, 'tool_call', ${WAITING_SINCE}, 0, '{}'::jsonb)`,
    );
  }
  return runId;
}

async function decisions(runId: string): Promise<Array<Record<string, unknown>>> {
  const res = (await db.execute(sql`select * from approval_decisions where run_id = ${runId}::uuid order by decided_at`)) as unknown as {
    rows: Array<Record<string, unknown>>;
  };
  return res.rows;
}

async function runRow(runId: string): Promise<Record<string, unknown>> {
  const res = (await db.execute(sql`select * from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<Record<string, unknown>> };
  return res.rows[0]!;
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  const res = (await db.execute(sql`select id from users where email = 'admin@example.com'`)) as unknown as { rows: Array<{ id: string }> };
  ADMIN.id = res.rows[0]!.id;
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("审批接口", () => {
  it("批准：waiting_approval → queued，清空 worker/claim token，可再次被领取", async () => {
    const runId = await seedRun("waiting_approval");
    await approveRun(runId, ADMIN);
    const row = await runRow(runId);
    expect(row["status"]).toBe("queued");
    expect(row["worker_id"]).toBeNull();
    expect(row["claim_token"]).toBeNull();
    expect(row["pending_approval"]).toEqual(PENDING); // 保留：worker 视为已批准的调用

    const [claimed] = await claimRuns({ db: queueDb, workerId: "w-new", limit: 1 });
    expect(claimed?.id).toBe(runId);
  });

  it("拒绝：waiting_approval → failed / approval_rejected，落 finished_at", async () => {
    const runId = await seedRun("waiting_approval");
    await rejectRun(runId, ADMIN);
    const row = await runRow(runId);
    expect(row["status"]).toBe("failed");
    expect(row["failure_reason"]).toBe("approval_rejected");
    expect(row["finished_at"]).not.toBeNull();
  });

  it("非 waiting_approval 状态返回 null（路由 409）", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const doneRunId = await seedRun("succeeded");
    expect(await approveRun(doneRunId, ADMIN)).toBeNull();
    expect(await rejectRun(doneRunId, ADMIN)).toBeNull();

    const waitingId = await seedRun("waiting_approval");
    const conflict = await approveRoute(new Request(`http://localhost/api/runs/${doneRunId}/approve`, { method: "POST", headers: { cookie } }), {
      params: Promise.resolve({ id: doneRunId }),
    });
    expect(conflict.status).toBe(409);

    const ok = await approveRoute(new Request(`http://localhost/api/runs/${waitingId}/approve`, { method: "POST", headers: { cookie } }), {
      params: Promise.resolve({ id: waitingId }),
    });
    expect(ok.status).toBe(200);
    expect((await runRow(waitingId))["status"]).toBe("queued");
  });

  it("路由：未登录 401，不存在的运行 404", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const runId = await seedRun("waiting_approval");
    expect(
      (await approveRoute(new Request(`http://localhost/api/runs/${runId}/approve`, { method: "POST" }), { params: Promise.resolve({ id: runId }) })).status,
    ).toBe(401);
    const missing = randomUUID();
    expect(
      (await rejectRoute(new Request(`http://localhost/api/runs/${missing}/reject`, { method: "POST", headers: { cookie } }), {
        params: Promise.resolve({ id: missing }),
      })).status,
    ).toBe(404);
  });

  it("批准写审批记录：操作人、工具快照、开始等待时刻；记录不可修改", async () => {
    const runId = await seedRun("waiting_approval");
    await approveRun(runId, ADMIN);
    const rows = await decisions(runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      run_id: runId,
      step_seq: 1,
      decision: "approved",
      decided_by: ADMIN.id,
      tool_calls: [{ name: "refund_api", args: { amount: 200 } }],
    });
    // 测试里 pg 的时间戳按字符串返回（drizzle 的 mapWith 负责转 Date）
    expect(new Date(rows[0]!["waiting_since"] as string)).toEqual(WAITING_SINCE);
    expect(Number.isNaN(Date.parse(rows[0]!["decided_at"] as string))).toBe(false);
    const err = (await db
      .execute(sql`update approval_decisions set decision = 'rejected' where run_id = ${runId}::uuid`)
      .then(() => null, (e: unknown) => e as { cause?: { message?: string } })) as { cause?: { message?: string } } | null;
    expect(err?.cause?.message).toMatch(/immutable|不可修改/i); // drizzle 把数据库错误放在 cause 里
  });

  it("拒绝写审批记录，运行同时终止", async () => {
    const runId = await seedRun("waiting_approval");
    await rejectRun(runId, ADMIN);
    const rows = await decisions(runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ decision: "rejected", decided_by: ADMIN.id, tool_calls: [{ name: "refund_api", args: { amount: 200 } }] });
    expect((await runRow(runId))["status"]).toBe("failed");
  });

  it("冲突的第二次批准不写第二条记录", async () => {
    const runId = await seedRun("waiting_approval");
    expect(await approveRun(runId, ADMIN)).toBeUndefined();
    expect(await approveRun(runId, ADMIN)).toBeNull();
    expect(await decisions(runId)).toHaveLength(1);
    const done = await seedRun("succeeded");
    expect(await rejectRun(done, ADMIN)).toBeNull();
    expect(await decisions(done)).toHaveLength(0);
  });
});

