import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { db } from "../src/lib/server/db";
import { runs } from "@agent-base/db/schema";
import { mustCookie, post, resetDb } from "./setup";
import { createAgent, publishAgent, updateAgent, type AgentView, type VersionView } from "../src/lib/server/agents";
import { createCipher } from "@agent-base/core";
import { POST as loginRoute } from "../src/app/api/auth/login/route";
import { POST as setupRoute } from "../src/app/api/auth/setup/route";

const cipher = createCipher("dGhpcy1pcy1hLTMyLWJ5dGUta2V5LWZvci10ZXN0cyE=");
const startRoute = (await import("../src/app/api/runs/route")).POST;

const UUID = /^[0-9a-f-]{36}$/;

async function seedProviderAgent(): Promise<AgentView> {
  const providerId = randomUUID();
  await db.execute(
    sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, ${`p-${randomUUID().slice(0, 8)}`}, 'openai-compatible', 'http://stub/v1', ${cipher.encrypt("sk-test")}, '[{"id": "chat", "contextWindow": 64000}]'::jsonb)`,
  );
  return (await createAgent({
    name: "客服",
    description: "",
    systemPrompt: "你是退款专员。",
    providerId,
    model: "chat",
    fallbackProviderId: null,
    fallbackModel: null,
    policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
    toolIds: [],
    skillIds: [],
  })) as AgentView;
}

beforeAll(async () => {
  await resetDb();
  await setupRoute(post({ email: "admin@example.com", password: "admin-password" }));
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("POST /api/runs（Playground 发起）", () => {
  it("未登录：401；message 空：400", async () => {
    const agent = await seedProviderAgent();
    expect((await startRoute(post({ agentId: agent.id, message: "" }))).status).toBe(401);
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const res = await startRoute(post({ agentId: agent.id, message: "  " }, cookie));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("message");
  });

  it("草稿：mode=playground、status=queued、快照为当前草稿配置（含最新 system_prompt）", async () => {
    const agent = await seedProviderAgent();
    // 发布一个版本后再改草稿 → 快照应是新草稿而非旧版本
    await publishAgent(agent.id);
    await updateAgent(agent.id, {
      name: "客服",
      description: "",
      systemPrompt: "你是升级后的退款专员。",
      providerId: agent.providerId,
      model: agent.model,
      fallbackProviderId: null,
      fallbackModel: null,
      toolIds: [],
      skillIds: [],
      policy: { maxSteps: 20, timeoutMs: 300000, perToolTimeoutMs: 60000, maxRetries: 3, tokenBudget: null },
    });
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const res = await startRoute(post({ agentId: agent.id, message: "帮我退款", sessionId: "pg-1" }, cookie));
    expect(res.status).toBe(201);
    const { runId } = (await res.json()) as { runId: string };
    expect(runId).toMatch(UUID);
    const [row] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(row!.mode).toBe("playground");
    expect(row!.status).toBe("queued");
    expect(row!.session_id).toBe("pg-1");
    expect(row!.agent_version_id).toBeNull();
    const snapshot = row!.snapshot as { systemPrompt: string; model: { model: string } };
    expect(snapshot.systemPrompt).toBe("你是升级后的退款专员。");
    expect(snapshot.model.model).toBe("chat");
  });

  it("指定版本：钉住 agent_version_id、无快照；不存在 404", async () => {
    const agent = await seedProviderAgent();
    const v1 = (await publishAgent(agent.id)) as VersionView;
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    const res = await startRoute(post({ agentId: agent.id, message: "帮我退款", version: v1.version }, cookie));
    expect(res.status).toBe(201);
    const { runId } = (await res.json()) as { runId: string };
    const [row] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(row!.agent_version_id).toBe(v1.id);
    expect(row!.snapshot).toBeNull();
    expect(row!.mode).toBe("playground");

    const bad = await startRoute(post({ agentId: agent.id, message: "帮我退款", version: 99 }, cookie));
    expect(bad.status).toBe(404);
  });

  it("智能体不存在：404", async () => {
    const cookie = mustCookie(await loginRoute(post({ email: "admin@example.com", password: "admin-password" })));
    expect((await startRoute(post({ agentId: randomUUID(), message: "hi" }, cookie))).status).toBe(404);
  });
});
