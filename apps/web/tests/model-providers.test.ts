import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agents, model_providers } from "@agent-base/db/schema";
import { createCipher } from "@agent-base/core";
import { error as stubError, startStubModel, type StubModel } from "@agent-base/stub-model";
import { POST as login } from "../src/app/api/auth/login/route";
import { POST as setup } from "../src/app/api/auth/setup/route";
import { POST as createUser } from "../src/app/api/users/route";
import { DELETE, PATCH } from "../src/app/api/model-providers/[id]/route";
import { GET, POST } from "../src/app/api/model-providers/route";
import { POST as testConnection } from "../src/app/api/model-providers/test/route";
import { db } from "../src/lib/server/db";
import { get, mustCookie, post, resetDb } from "./setup";

const VALID = {
  name: "deepseek",
  type: "openai-compatible",
  baseUrl: "http://localhost:8080/v1",
  apiKey: "sk-live-1234567890abcd",
  models: [{ id: "deepseek-chat", contextWindow: 64000 }],
};

async function bootstrap() {
  const admin = mustCookie(await setup(post({ email: "admin@example.com", password: "admin-password" })));
  expect((await createUser(post({ email: "m@example.com", password: "member-password" }, admin))).status).toBe(200);
  const member = mustCookie(await login(post({ email: "m@example.com", password: "member-password" })));
  return { admin, member };
}

async function createProvider(body: unknown, cookie: string) {
  const res = await POST(post(body, cookie));
  return { res, body: (await res.json()) as Record<string, unknown> & { provider?: { id: string } } };
}

describe("model-providers", () => {
  beforeAll(resetDb);
  beforeEach(resetDb);

  it("member 读写都被拒", async () => {
    const { member } = await bootstrap();
    expect((await GET(get("/api/model-providers", member))).status).toBe(403);
    expect((await POST(post(VALID, member))).status).toBe(403);
  });

  it("admin 创建后出现在列表中，密钥只显示掩码", async () => {
    const { admin } = await bootstrap();
    const { res, body } = await createProvider(VALID, admin);
    expect(res.status).toBe(200);
    expect(body.provider).toMatchObject({ name: "deepseek", type: "openai-compatible", apiKey: "****abcd", models: VALID.models });

    const list = (await (await GET(get("/api/model-providers", admin))).json()) as { providers: Array<{ name: string; apiKey: string }> };
    expect(list.providers.map((p) => p.name)).toEqual(["deepseek"]);
    expect(list.providers[0]!.apiKey).not.toContain("sk-live");
  });

  it("重名供应商拒绝并返回错误", async () => {
    const { admin } = await bootstrap();
    await createProvider(VALID, admin);
    const dup = await createProvider(VALID, admin);
    expect(dup.res.status).toBe(409);
    expect(dup.body.error).toMatch(/已存在/);
  });

  it("缺少 API key 或模型列表为空时拒绝并指出字段", async () => {
    const { admin } = await bootstrap();
    const noKey = await POST(post({ ...VALID, apiKey: "" }, admin));
    expect(noKey.status).toBe(400);
    expect(JSON.stringify(await noKey.json())).toMatch(/apiKey/);

    const noModels = await POST(post({ ...VALID, models: [] }, admin));
    expect(noModels.status).toBe(400);
    expect(JSON.stringify(await noModels.json())).toMatch(/models/);
  });

  it("存储中的密钥是密文", async () => {
    const { admin } = await bootstrap();
    const { body } = await createProvider(VALID, admin);
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const { rows } = await pool.query<{ api_key_enc: string }>("SELECT api_key_enc FROM model_providers WHERE id = $1", [body.provider!.id]);
    await pool.end();
    expect(rows[0]!.api_key_enc).toMatch(/^v1\./);
    expect(rows[0]!.api_key_enc).not.toContain(VALID.apiKey);
    expect(createCipher(process.env.MASTER_KEY).decrypt(rows[0]!.api_key_enc)).toBe(VALID.apiKey);
  });

  it("编辑时不传 apiKey 则保留原密钥", async () => {
    const { admin } = await bootstrap();
    const { body } = await createProvider(VALID, admin);
    const id = body.provider!.id;
    const res = await PATCH(new Request(`http://localhost/api/model-providers/${id}`, { method: "PATCH", headers: { cookie: admin, "content-type": "application/json" }, body: JSON.stringify({ name: "deepseek-prod" }) }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    const row = await db.query.model_providers.findFirst({ where: eq(model_providers.id, id) });
    expect(row?.name).toBe("deepseek-prod");
    expect(createCipher(process.env.MASTER_KEY).decrypt(row!.api_key_enc)).toBe(VALID.apiKey);
  });

  it("删除被草稿引用的供应商被拒并列出引用方；未被引用的可删", async () => {
    const { admin } = await bootstrap();
    const { body } = await createProvider(VALID, admin);
    const id = body.provider!.id;
    await db.insert(agents).values({ name: "客服助手", provider_id: id, model: "deepseek-chat", policy: {} });

    const refused = await DELETE(new Request(`http://localhost/api/model-providers/${id}`, { method: "DELETE", headers: { cookie: admin } }), { params: Promise.resolve({ id }) });
    expect(refused.status).toBe(409);
    const err = (await refused.json()) as { error: string; agents: Array<{ name: string }> };
    expect(err.agents.map((a) => a.name)).toEqual(["客服助手"]);

    await db.delete(agents);
    const ok = await DELETE(new Request(`http://localhost/api/model-providers/${id}`, { method: "DELETE", headers: { cookie: admin } }), { params: Promise.resolve({ id }) });
    expect(ok.status).toBe(200);
    expect(await db.query.model_providers.findMany()).toHaveLength(0);
  });
});

describe("model-providers / test (先测后存)", () => {
  let stub!: StubModel;
  beforeAll(async () => {
    stub = await startStubModel({ port: 0 });
  });
  afterAll(() => stub.close());
  beforeEach(async () => {
    await resetDb();
    await stub.reset();
  });

  it("member 被拒", async () => {
    await bootstrap();
    const res = await testConnection(post({ ...VALID }, "bogus"));
    expect(res.status).toBe(401);
  });

  it("配置正确时返回成功", async () => {
    const { admin } = await bootstrap();
    const res = await testConnection(post({ ...VALID, baseUrl: `${stub.url()}/v1` }, admin));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("上游 401 返回鉴权失败", async () => {
    const { admin } = await bootstrap();
    await stub.setScript([stubError(401, "invalid api key")]);
    const res = await testConnection(post({ ...VALID, baseUrl: `${stub.url()}/v1` }, admin));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean; error: string })).toMatchObject({ ok: false, error: expect.stringMatching(/鉴权失败/) });
  });

  it("连不上返回明确错误", async () => {
    const { admin } = await bootstrap();
    const res = await testConnection(post({ ...VALID, baseUrl: "http://127.0.0.1:9/v1" }, admin));
    expect(((await res.json()) as { ok: boolean; error: string })).toMatchObject({ ok: false, error: expect.stringMatching(/无法连接/) });
  });

  it("baseUrl 指向内网：创建 / 编辑 / 测试连接都被拒（400），不落库", async () => {
    const { admin } = await bootstrap();
    const bad = await createProvider({ ...VALID, baseUrl: "http://10.0.0.5/v1" }, admin);
    expect(bad.res.status).toBe(400);
    expect(String(bad.body.error)).toContain("内网");
    expect(await db.select().from(model_providers)).toHaveLength(0);

    await createProvider(VALID, admin);
    const [row] = await db.select().from(model_providers);
    const patched = await PATCH(post({ baseUrl: "http://192.168.1.9/v1" }, admin), { params: Promise.resolve({ id: row!.id }) });
    expect(patched.status).toBe(400);
    expect((await db.select().from(model_providers))[0]!.base_url).toBe(VALID.baseUrl);

    const test = await testConnection(post({ ...VALID, baseUrl: "http://10.0.0.5/v1" }, admin));
    expect(test.status).toBe(400);
    expect(((await test.json()) as { error: string }).error).toContain("内网");
  });
});
