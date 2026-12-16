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
  "agent_subagents",
  "agent_versions",
  "conversations",
  "runs",
  "run_steps",
  "datasets",
  "dataset_cases",
  "evaluations",
  "evaluation_scores",
  "alert_rules",
  "alert_events",
  "approval_decisions",
];

// design.md D2 / D5 / D7 与 iteration-2 要求的列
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
    "parent_run_id",
    "parent_tool_call_id",
    "forked_from_run_id",
    "forked_at_seq",
    "evaluation_id",
    "dataset_case_id",
  ],
  conversations: ["id", "agent_id", "title", "mode", "summary", "summarized_rounds", "deleted_at", "created_at", "updated_at"],
  datasets: ["id", "name", "description", "created_at", "updated_at"],
  dataset_cases: ["id", "dataset_id", "input", "expected", "created_at"],
  evaluations: [
    "id",
    "name",
    "kind",
    "agent_id",
    "agent_version_id",
    "dataset_id",
    "judge_model_json",
    "rubric",
    "sample_rate",
    "status",
    "last_scanned_at",
    "created_at",
    "finished_at",
  ],
  evaluation_scores: ["id", "evaluation_id", "run_id", "dataset_case_id", "score", "reason", "created_at"],
  alert_rules: [
    "id",
    "name",
    "agent_id",
    "window_minutes",
    "metric",
    "threshold",
    "webhook_kind",
    "webhook_url",
    "enabled",
    "breach_since",
    "created_at",
    "updated_at",
  ],
  alert_events: ["id", "rule_id", "metric_value", "threshold", "window_minutes", "notified", "error", "fired_at"],
  agent_subagents: ["agent_id", "subagent_id"],
  agent_versions: ["id", "agent_id", "version", "config"],
  run_steps: ["id", "run_id", "seq", "type", "started_at", "duration_ms", "input", "output", "error", "tokens", "model"],
  model_providers: ["id", "name", "type", "base_url", "api_key_enc", "models", "created_at", "updated_at"],
  tools: ["id", "source_id", "name", "description", "input_schema", "sensitive", "kind", "http_headers_enc"],
  agents: ["id", "provider_id", "model", "fallback_provider_id", "fallback_model", "system_prompt", "policy", "production_version_id", "api_key_hash", "deleted_at"],
  approval_decisions: ["id", "run_id", "step_seq", "decision", "decided_by", "decided_at", "tool_calls", "waiting_since"],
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

  it("包含全部 21 张表", async () => {
    const { rows } = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const present = new Set(rows.map((r) => r.table_name));
    for (const t of TABLES) expect(present.has(t), `缺少表 ${t}`).toBe(true);
  });

  it("conversations 死列 messages 已删除，runs 有迭代 2 索引，evaluations 在线唯一约束生效", async () => {
    const convCols = new Set(await columnsOf("conversations"));
    expect(convCols.has("messages")).toBe(false);

    const { rows: idxs } = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'runs'",
    );
    const idxNames = new Set(idxs.map((r) => r.indexname));
    expect(idxNames.has("runs_created_at_idx")).toBe(true);
    expect(idxNames.has("runs_parent_run_id_idx")).toBe(true);
    expect(idxNames.has("runs_evaluation_id_idx")).toBe(true);

    const provider = await client.query(
      "INSERT INTO model_providers (name, type, base_url, api_key_enc, models) VALUES ('p-eval', 'openai-compatible', 'http://x', 'enc', '[]') RETURNING id",
    );
    const agent = await client.query(
      "INSERT INTO agents (name, provider_id, model, policy) VALUES ('a-eval', $1, 'm', '{}') RETURNING id",
      [provider.rows[0].id],
    );
    const aid = agent.rows[0].id;
    await client.query(
      "INSERT INTO evaluations (name, kind, agent_id, judge_model_json, rubric, sample_rate, status) VALUES ('e1', 'online', $1, '{}', 'r', 0.5, 'active')",
      [aid],
    );
    await expect(
      client.query(
        "INSERT INTO evaluations (name, kind, agent_id, judge_model_json, rubric, sample_rate, status) VALUES ('e2', 'online', $1, '{}', 'r', 0.5, 'active')",
        [aid],
      ),
    ).rejects.toThrow(/unique|duplicate/i);
    // paused 不冲突
    await client.query(
      "INSERT INTO evaluations (name, kind, agent_id, judge_model_json, rubric, sample_rate, status) VALUES ('e3', 'online', $1, '{}', 'r', 0.5, 'paused')",
      [aid],
    );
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

  it("alert_rules.metric 允许 approval_waiting，未知指标仍被拒", async () => {
    const insert = (metric: string) =>
      client.query(
        "INSERT INTO alert_rules (name, metric, threshold, webhook_kind, webhook_url) VALUES ($1, $2, 0, 'slack', 'https://hooks.example.com/x') RETURNING metric",
        [`rule-${metric}`, metric],
      );
    const ok = await insert("approval_waiting");
    expect(ok.rows[0].metric).toBe("approval_waiting");
    await expect(insert("bogus")).rejects.toThrow(/check/i);
  });

  it("审批记录表：decision 受 check 约束，UPDATE 被触发器拒绝", async () => {
    const user = await client.query("INSERT INTO users (email, password_hash, role) VALUES ('dec@b.c', 'x', 'admin') RETURNING id");
    const provider = await client.query("INSERT INTO model_providers (name, type, base_url, api_key_enc, models) VALUES ('p-dec', 'openai-compatible', 'http://x', 'enc', '[]') RETURNING id");
    const agent = await client.query("INSERT INTO agents (name, provider_id, model, policy) VALUES ('a-dec', $1, 'm', '{}') RETURNING id", [provider.rows[0].id]);
    const run = await client.query(
      "INSERT INTO runs (agent_id, mode, status, policy, input) VALUES ($1, 'api', 'waiting_approval', '{}', 'hi') RETURNING id",
      [agent.rows[0].id],
    );
    const base = [run.rows[0].id, 1, user.rows[0].id];
    await expect(
      client.query(
        "INSERT INTO approval_decisions (run_id, step_seq, decision, decided_by, decided_at, tool_calls, waiting_since) VALUES ($1, $2, 'bogus', $3, now(), '[]', now())",
        base,
      ),
    ).rejects.toThrow(/check/i);
    const ok = await client.query(
      "INSERT INTO approval_decisions (run_id, step_seq, decision, decided_by, decided_at, tool_calls, waiting_since) VALUES ($1, $2, 'approved', $3, now(), '[]', now()) RETURNING id",
      base,
    );
    await expect(client.query("UPDATE approval_decisions SET decision = 'rejected' WHERE id = $1", [ok.rows[0].id])).rejects.toThrow(
      /immutable|不可修改/i,
    );
  });
});
