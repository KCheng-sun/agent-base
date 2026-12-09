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
  return runId;
}

async function runRow(runId: string): Promise<Record<string, unknown>> {
  const res = (await db.execute(sql`select * from runs where id = ${runId}::uuid`)) as unknown as { rows: Array<Record<string, unknown>> };
  return res.rows[0]!;
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("审批接口", () => {
  it("批准：waiting_approval → queued，清空 worker/claim token，可再次被领取", async () => {
    const runId = await seedRun("waiting_approval");
    await approveRun(runId);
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
    await rejectRun(runId);
    const row = await runRow(runId);
    expect(row["status"]).toBe("failed");
    expect(row["failure_reason"]).toBe("approval_rejected");
    expect(row["finished_at"]).not.toBeNull();
  });

  it("非 waiting_approval 状态返回 null（路由 409）", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const doneRunId = await seedRun("succeeded");
    expect(await approveRun(doneRunId)).toBeNull();
    expect(await rejectRun(doneRunId)).toBeNull();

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
});
