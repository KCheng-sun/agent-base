import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const NEW_MIGRATION = "0002_chat_sessions_and_api_key_enc.sql";

let client: Client;
let oldDir: string | undefined;

async function freshDb() {
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
}

/** 只应用 0002 之前的迁移，模拟升级前的库。 */
async function migrateWithoutNewMigration() {
  oldDir = await mkdtemp(path.join(tmpdir(), "migrations-old-"));
  for (const f of (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql") && f < NEW_MIGRATION)) {
    await copyFile(path.join(MIGRATIONS_DIR, f), path.join(oldDir, f));
  }
  return migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: oldDir });
}

describe("0002 迁移：会话元数据与 API key 密文", () => {
  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
    if (oldDir) await rm(oldDir, { recursive: true, force: true });
  });

  it("升级前的库：没有 api_key_enc，conversations 没有标题与模式", async () => {
    await freshDb();
    const { applied } = await migrateWithoutNewMigration();
    expect(applied.some((id) => id.startsWith("0002"))).toBe(false);
    const { rows } = await client.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('agents', 'conversations')",
    );
    const cols = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
    expect(cols.has("agents.api_key_enc")).toBe(false);
    expect(cols.has("conversations.title")).toBe(false);
  });

  it("升级后：新增列、模式约束、索引，并回填历史会话", async () => {
    // 造升级前的数据：一个智能体、四条运行（两条同会话的 chat、一条 playground、一条带 session 的 api）
    await client.query("INSERT INTO model_providers (name, type, base_url, api_key_enc, models) VALUES ('p', 'openai-compatible', 'http://x', 'enc', '[]')");
    const agent = await client.query("INSERT INTO agents (name, provider_id, model, policy) SELECT 'a', id, 'm', '{}' FROM model_providers RETURNING id");
    const long = `这是一条非常非常长的首条消息，用来验证会话标题会被截断到四十个字符以内，不会把整段话都放进列表里。${"补"}`;
    await client.query(
      `INSERT INTO runs (agent_id, mode, status, policy, input, session_id, created_at) VALUES
        ($1, 'chat', 'succeeded', '{}'::jsonb, $2, 's1', now() - interval '3 minutes'),
        ($1, 'chat', 'succeeded', '{}'::jsonb, '谢谢', 's1', now() - interval '2 minutes'),
        ($1, 'playground', 'succeeded', '{}'::jsonb, '调试一下', 's2', now() - interval '1 minute'),
        ($1, 'api', 'succeeded', '{}'::jsonb, '外部调用', 's3', now())`,
      [agent.rows[0].id, long],
    );

    const { applied } = await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
    expect(applied).toEqual([NEW_MIGRATION]);

    // 新列
    const { rows: colRows } = await client.query<{ column_name: string; is_nullable: string }>(
      "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agents' AND column_name = 'api_key_enc'",
    );
    expect(colRows).toEqual([{ column_name: "api_key_enc", is_nullable: "YES" }]);

    // 回填：s1（chat，标题取首条消息并截断）、s2（playground）；api 运行不回填
    const { rows: convs } = await client.query<{ id: string; title: string; mode: string; deleted_at: Date | null; agent_id: string }>(
      "SELECT id, title, mode, deleted_at, agent_id FROM conversations ORDER BY id",
    );
    expect(convs.map((c) => [c.id, c.mode, c.deleted_at, c.agent_id === agent.rows[0].id])).toEqual([
      ["s1", "chat", null, true],
      ["s2", "playground", null, true],
    ]);
    const s1 = convs.find((c) => c.id === "s1")!;
    expect(s1.title).toBe(long.slice(0, 40));
    const { rows: upd } = await client.query<{ updated_at: Date; created_at: Date }>("SELECT created_at, updated_at FROM conversations WHERE id = 's1'");
    // 最近活跃时间取该会话最后一条运行的时间（晚于创建时间）
    expect(new Date(upd[0]!.updated_at).getTime()).toBeGreaterThan(new Date(upd[0]!.created_at).getTime());

    // 模式受 check 约束保护
    await expect(client.query("UPDATE conversations SET mode = 'bogus' WHERE id = 's1'")).rejects.toThrow(/check/i);

    // 索引：按智能体查会话、按最近活跃排序
    const { rows: idx } = await client.query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE tablename = 'conversations'");
    expect(idx.some((r) => /agent_id.*updated_at/i.test(r.indexdef))).toBe(true);
  });

  it("换行后的首条消息标题压成单行", async () => {
    await freshDb();
    await migrateWithoutNewMigration();
    await client.query("INSERT INTO model_providers (name, type, base_url, api_key_enc, models) VALUES ('p', 'openai-compatible', 'http://x', 'enc', '[]')");
    const agent = await client.query("INSERT INTO agents (name, provider_id, model, policy) SELECT 'a', id, 'm', '{}' FROM model_providers RETURNING id");
    await client.query(
      `INSERT INTO runs (agent_id, mode, status, policy, input, session_id) VALUES ($1, 'chat', 'failed', '{}'::jsonb, $2, 's9')`,
      [agent.rows[0].id, "  帮我查退款\n\n第二行  "],
    );
    await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
    const { rows } = await client.query<{ title: string }>("SELECT title FROM conversations WHERE id = 's9'");
    expect(rows[0]!.title).toBe("帮我查退款 第二行");
  });
});
