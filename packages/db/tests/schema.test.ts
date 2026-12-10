import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { TEST_DATABASE_URL } from "./setup";

const MIGRATIONS_DIR = new URL("../migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const TABLES = [
  "users",
  "auth_sessions",
  "model_providers",
  "tool_sources",
  "tools",
  "skills",
  "skill_attachments",
  "agents",
  "agent_tools",
  "agent_skills",
  "agent_versions",
  "conversations",
  "runs",
  "run_steps",
];

// design.md D2 / D5 / D7 要求的列
const REQUIRED_COLUMNS: Record<string, string[]> = {
  runs: [
    "id",
    "agent_id",
    "agent_version_id",
    "snapshot",
    "mode",
    "status",
    "session_id",
    "policy",
    "messages",
    "pending_approval",
    "worker_id",
    "claim_token",
    "heartbeat_at",
    "execution_ms",
    "token_usage",
    "failure_reason",
    "input",
    "final_output",
  ],
  agent_versions: ["id", "agent_id", "version", "config"],
  run_steps: ["id", "run_id", "seq", "type", "started_at", "duration_ms", "input", "output", "error", "tokens", "model"],
  model_providers: ["id", "name", "type", "base_url", "api_key_enc", "models", "created_at", "updated_at"],
  tools: ["id", "source_id", "name", "description", "input_schema", "sensitive", "kind", "http_headers_enc"],
  agents: ["id", "provider_id", "model", "fallback_provider_id", "fallback_model", "system_prompt", "policy", "production_version_id", "api_key_hash", "deleted_at"],
};

let client: Client;

async function columnsOf(table: string): Promise<string[]> {
  const { rows } = await client.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
    [table],
  );
  return rows.map((r) => r.column_name);
}

describe("schema", () => {
  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    const { applied } = await migrate({ connectionString: TEST_DATABASE_URL, migrationsDir: MIGRATIONS_DIR });
    expect(applied.length).toBeGreaterThan(0);
  });
  afterAll(() => client.end());

  it("包含全部 14 张表", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const present = new Set(rows.map((r) => r.table_name));
    for (const t of TABLES) expect(present.has(t), `缺少表 ${t}`).toBe(true);
  });

  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    it(`${table} 含 design 要求的列`, async () => {
      const present = new Set(await columnsOf(table));
      for (const c of cols) expect(present.has(c), `${table} 缺少列 ${c}`).toBe(true);
    });
  }

  it("runs.status / mode 受 check 约束保护", async () => {
    const user = await client.query("INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'x', 'admin') RETURNING id");
    const provider = await client.query("INSERT INTO model_providers (name, type, base_url, api_key_enc, models) VALUES ('p', 'openai-compatible', 'http://x', 'enc', '[]') RETURNING id");
    const agent = await client.query(
      "INSERT INTO agents (name, provider_id, model, policy) VALUES ('a', $1, 'm', '{}') RETURNING id",
      [provider.rows[0].id],
    );
    const base = {
      agent_id: agent.rows[0].id,
      policy: {},
      input: "hi",
    };
    await expect(
      client.query(
        "INSERT INTO runs (agent_id, mode, status, policy, input) VALUES ($1, 'bogus', 'queued', $2, $3)",
        [base.agent_id, "{}", base.input],
      ),
    ).rejects.toThrow(/check/i);
    await expect(
      client.query(
        "INSERT INTO runs (agent_id, mode, status, policy, input) VALUES ($1, 'api', 'bogus', $2, $3)",
        [base.agent_id, "{}", base.input],
      ),
    ).rejects.toThrow(/check/i);
    const ok = await client.query(
      "INSERT INTO runs (agent_id, mode, status, policy, input) VALUES ($1, 'api', 'queued', $2, $3) RETURNING status",
      [base.agent_id, "{}", base.input],
    );
    expect(ok.rows[0].status).toBe("queued");
    // 聊天页发起的运行：mode = chat
    const chat = await client.query(
      "INSERT INTO runs (agent_id, mode, status, policy, input) VALUES ($1, 'chat', 'queued', $2, $3) RETURNING mode",
      [base.agent_id, "{}", base.input],
    );
    expect(chat.rows[0].mode).toBe("chat");
  });
});
