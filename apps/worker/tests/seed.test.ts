import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, migrate } from "@agent-base/db";
import { tool_sources, agents, tools, model_providers, agent_tools } from "@agent-base/db/schema";
import { eq } from "drizzle-orm";
import { TEST_DATABASE_URL } from "./setup";
import { seedExampleData } from "../src/seed";

const MIGRATIONS_DIR = new URL("../../../packages/db/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const db = createDb(TEST_DATABASE_URL);

beforeAll(async () => {
  await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
});

beforeEach(async () => {
  await db.execute(sql`truncate table runs restart identity cascade`);
  await db.execute(sql`truncate table agent_tools restart identity cascade`);
  await db.execute(sql`truncate table agent_versions restart identity cascade`);
  await db.execute(sql`truncate table agents restart identity cascade`);
  await db.execute(sql`truncate table tools restart identity cascade`);
  await db.execute(sql`truncate table tool_sources restart identity cascade`);
  await db.execute(sql`truncate table model_providers restart identity cascade`);
});

describe("首启种子数据", () => {
  it("空库：种入示例供应商、示例 MCP 源（3 工具，notify 敏感）与挂载它们的示例智能体草稿", async () => {
    const report = await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
    expect(report.seeded).toBe(true);

    const [source] = await db.select().from(tool_sources).where(eq(tool_sources.name, "示例 MCP 源"));
    expect(source!.kind).toBe("mcp-http");
    expect(source!.url).toBe("http://example-mcp:8080/mcp");

    const rows = await db.select().from(tools).where(eq(tools.source_id, source!.id));
    expect(rows.map((r) => r.name).sort()).toEqual(["echo", "get_time", "notify"]);
    const notify = rows.find((r) => r.name === "notify")!;
    expect(notify.sensitive).toBe(true);
    expect(notify.kind).toBe("mcp");
    expect(notify.source_tool_name).toBe("notify");

    const [provider] = await db.select().from(model_providers).where(eq(model_providers.name, "示例供应商"));
    expect(provider!.type).toBe("openai-compatible");

    const [agent] = await db.select().from(agents).where(eq(agents.name, "示例智能体"));
    expect(agent!.provider_id).toBe(provider!.id);
    expect(agent!.model).toBe("chat");
    expect(agent!.system_prompt).not.toBe("");
    const mounts = await db.select().from(agent_tools).where(eq(agent_tools.agent_id, agent!.id));
    expect(mounts.length).toBe(3);
  });

  it("重复执行：全部跳过，数量不变（不存在同名为幂等条件）", async () => {
    await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
    const second = await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
    expect(second.seeded).toBe(false);

    const count = async (table: string) => {
      const res = (await db.execute(sql.raw(`select count(*)::int as c from ${table}`))) as unknown as { rows: Array<{ c: number }> };
      return res.rows[0]!.c;
    };
    expect(await count("tool_sources")).toBe(1);
    expect(await count("tools")).toBe(3);
    expect(await count("agents")).toBe(1);
    expect(await count("model_providers")).toBe(1);
    expect(await count("agent_tools")).toBe(3);
  });

  it("同名智能体已存在（用户数据）：不种智能体但幂等补齐源与工具", async () => {
    const providerId = randomUUID();
    await db.execute(
      sql`insert into model_providers (id, name, type, base_url, api_key_enc, models) values (${providerId}::uuid, '自定义供应商', 'openai-compatible', 'http://x/v1', 'v1.A.B', '[]'::jsonb)`,
    );
    await db.execute(
      sql`insert into agents (id, name, provider_id, model, policy) values (${randomUUID()}::uuid, '示例智能体', ${providerId}::uuid, 'chat', '{}'::jsonb)`,
    );
    const report = await seedExampleData(db, { exampleMcpUrl: "http://example-mcp:8080/mcp" });
    expect(report.seeded).toBe(true);
    const agentsCount = (await db.select().from(agents)).length;
    expect(agentsCount).toBe(1); // 用户的智能体原样保留
    const toolCount = (await db.select().from(tools)).length;
    expect(toolCount).toBe(3);
  });
});
