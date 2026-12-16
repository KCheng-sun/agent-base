import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { mustCookie, post, resetDb } from "./setup";
import {
  createDataset,
  createDatasetCase,
  deleteDataset,
  getDataset,
  listDatasets,
} from "../src/lib/server/datasets";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { DELETE as deleteDatasetRoute } from "../src/app/api/datasets/[id]/route";
import { POST as runToCaseRoute } from "../src/app/api/runs/[id]/to-case/route";

let cookie: string;

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
  cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
});

beforeEach(async () => {
  await db.execute(sql`truncate table evaluations, datasets restart identity cascade`);
});

async function seedRun(input: string): Promise<string> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${"p-" + randomUUID().slice(0, 8)}, 'openai-compatible', 'http://stub/v1', 'enc', '[]'::jsonb)`,
  );
  const agent = await db.execute(
    sql`insert into agents (id, name, provider_id, model, policy) values (${randomUUID()}::uuid, ${"a-" + randomUUID().slice(0, 8)}, ${providerId}::uuid, 'm', '{}'::jsonb) returning id`,
  );
  const run = await db.execute(
    sql`insert into runs (agent_id, mode, status, policy, input) values (${(agent.rows[0] as { id: string }).id}::uuid, 'api', 'succeeded', '{}'::jsonb, ${input}) returning id`,
  );
  return (run.rows[0] as { id: string }).id;
}

describe("用例集", () => {
  it("创建用例集并添加用例，列表与详情按序返回", async () => {
    const ds = await createDataset({ name: "退款政策", description: "客服相关" });
    expect(ds.name).toBe("退款政策");

    const c1 = await createDatasetCase(ds.id, { input: "帮我查询今天的订单退款政策", expected: "7 天无理由" });
    await createDatasetCase(ds.id, { input: "退货要多久到账" });
    expect(c1.input).toBe("帮我查询今天的订单退款政策");
    expect(c1.expected).toBe("7 天无理由");

    const list = await listDatasets();
    expect(list.items.map((d) => [d.name, d.caseCount])).toEqual([["退款政策", 2]]);

    const detail = await getDataset(ds.id);
    expect(detail?.cases.items.map((c) => c.input)).toEqual(["帮我查询今天的订单退款政策", "退货要多久到账"]);
    expect(detail?.cases.items[1]?.expected).toBeNull();
  });

  it("删除被评测引用的用例集返回 409 并列出引用者", async () => {
    const ds = await createDataset({ name: "被引用", description: "" });
    const c = await createDatasetCase(ds.id, { input: "q1" });
    // 直接落一条评测引用它
    await db.execute(
      sql`insert into evaluations (name, kind, agent_id, dataset_id, judge_model_json, rubric, status)
          values ('e-ref', 'offline', ${(await seedRun("x"), (await db.execute(sql`select id from agents limit 1`)).rows[0] as { id: string }).id}::uuid, ${ds.id}::uuid, '{}'::jsonb, 'r', 'completed')`,
    );
    const res = await deleteDataset(ds.id);
    expect(res).toEqual({ ok: false, evaluations: [{ id: expect.any(String), name: "e-ref" }] });
    expect(c.id).toBeDefined();
    expect((await listDatasets()).items.map((d) => d.id)).toContain(ds.id);
  });

  it("生产运行可一键转为用例集用例，删除被引用用例集路由返回 409", async () => {
    const ds = await createDataset({ name: "收集", description: "" });
    const runId = await seedRun("帮我查询今天的订单状态");
    const res = await runToCaseRoute(post({ datasetId: ds.id }, cookie), { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.case.input).toBe("帮我查询今天的订单状态");
    const detail = await getDataset(ds.id);
    expect(detail?.cases.items).toHaveLength(1);

    const agentRow = (await db.execute(sql`select id from agents limit 1`)).rows[0] as { id: string };
    await db.execute(
      sql`insert into evaluations (name, kind, agent_id, dataset_id, judge_model_json, rubric, status) values ('e2', 'offline', ${agentRow.id}::uuid, ${ds.id}::uuid, '{}'::jsonb, 'r', 'completed')`,
    );
    const delRes = await deleteDatasetRoute(
      new Request("http://localhost/api/datasets/" + ds.id, { method: "DELETE", headers: { cookie } }),
      { params: Promise.resolve({ id: ds.id }) },
    );
    expect(delRes.status).toBe(409);
    const delBody = await delRes.json();
    expect(delBody.evaluations).toHaveLength(1);
  });

  it("未被引用的用例集可删除并级联删除用例", async () => {
    const ds = await createDataset({ name: "可删", description: "" });
    await createDatasetCase(ds.id, { input: "q" });
    expect(await deleteDataset(ds.id)).toEqual({ ok: true });
    expect(await getDataset(ds.id)).toBeUndefined();
  });
});
