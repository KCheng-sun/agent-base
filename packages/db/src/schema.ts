import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

// 每次调用返回新的列实例：Drizzle 列对象不能在多个字段间共享，否则列名会重复
const ts = () => timestamp({ withTimezone: true }).notNull().defaultNow();const id = () => uuid().primaryKey().defaultRandom();

export const users = pgTable("users", {
  id: id(),
  email: text().notNull().unique(),
  password_hash: text().notNull(),
  role: text().notNull(),
  name: text().notNull().default(""),
  created_at: ts(),
}, (t) => [check("users_role_check", sql`${t.role} in ('admin','member')`)]);

export const auth_sessions = pgTable("auth_sessions", {
  id: text().primaryKey(), // 会话 token 的哈希
  user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  expires_at: timestamp({ withTimezone: true }).notNull(),
  created_at: ts(),
});

export interface ProviderModel {
  id: string;
  contextWindow: number;
}

export const model_providers = pgTable("model_providers", {
  id: id(),
  name: text().notNull().unique(),
  type: text().notNull(),
  base_url: text().notNull(),
  api_key_enc: text().notNull(),
  models: jsonb().notNull().default([]).$type<ProviderModel[]>(),
  created_at: ts(),
  updated_at: ts(),
}, (t) => [check("model_providers_type_check", sql`${t.type} in ('openai-compatible','anthropic','openai')`)]);

export const tool_sources = pgTable("tool_sources", {
  id: id(),
  kind: text().notNull(),
  name: text().notNull(),
  url: text().notNull(),
  headers_enc: jsonb().$type<{ enc: string } | null>(), // 整体加密后的 {enc}
  created_at: ts(),
  updated_at: ts(),
}, (t) => [check("tool_sources_kind_check", sql`${t.kind} in ('mcp-http','mcp-sse')`)]);

export const tools = pgTable(
  "tools",
  {
    id: id(),
    source_id: uuid().references(() => tool_sources.id, { onDelete: "cascade" }),
    source_tool_name: text(),
    name: text().notNull().unique(),
    description: text().notNull().default(""),
    input_schema: jsonb().notNull().$type<Record<string, unknown>>(),
    sensitive: boolean().notNull().default(false),
    kind: text().notNull(),
    http_method: text(),
    http_url: text(),
    http_headers_enc: jsonb().$type<{ enc: string } | null>(),
    http_param_location: text(),
    created_at: ts(),
    updated_at: ts(),
  },
  (t) => [
    check("tools_kind_check", sql`${t.kind} in ('mcp','http')`),
    check("tools_param_location_check", sql`${t.http_param_location} is null or ${t.http_param_location} in ('body','query')`),
  ],
);

export const skills = pgTable("skills", {
  id: id(),
  name: text().notNull().unique(),
  body: text().notNull(),
  created_at: ts(),
  updated_at: ts(),
});

export const skill_attachments = pgTable("skill_attachments", {
  id: id(),
  skill_id: uuid().notNull().references(() => skills.id, { onDelete: "cascade" }),
  filename: text().notNull(),
  content_type: text().notNull(),
  data: bytea().notNull(),
});

export const agents = pgTable("agents", {
  id: id(),
  name: text().notNull(),
  description: text().notNull().default(""),
  system_prompt: text().notNull().default(""),
  provider_id: uuid().notNull().references(() => model_providers.id),
  model: text().notNull(),
  fallback_provider_id: uuid().references(() => model_providers.id),
  fallback_model: text(),
  policy: jsonb().notNull().$type<Record<string, unknown>>(),
  production_version_id: uuid(), // 与 agent_versions 互相引用，不加外键
  api_key_hash: text().unique(),
  api_key_enc: text(), // MASTER_KEY 加密的 key 原文，登录后可再次查看；鉴权仍比对 api_key_hash
  deleted_at: timestamp({ withTimezone: true }),
  created_at: ts(),
  updated_at: ts(),
});

export const agent_tools = pgTable(
  "agent_tools",
  {
    agent_id: uuid().notNull().references(() => agents.id, { onDelete: "cascade" }),
    tool_id: uuid().notNull().references(() => tools.id),
  },
  (t) => [primaryKey({ columns: [t.agent_id, t.tool_id] })],
);

export const agent_skills = pgTable(
  "agent_skills",
  {
    agent_id: uuid().notNull().references(() => agents.id, { onDelete: "cascade" }),
    skill_id: uuid().notNull().references(() => skills.id),
  },
  (t) => [primaryKey({ columns: [t.agent_id, t.skill_id] })],
);

export const agent_versions = pgTable(
  "agent_versions",
  {
    id: id(),
    agent_id: uuid().notNull().references(() => agents.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    config: jsonb().notNull().$type<Record<string, unknown>>(),
    created_by: uuid(),
    created_at: ts(),
  },
  (t) => [uniqueIndex("agent_versions_agent_version_unique").on(t.agent_id, t.version)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: text().primaryKey(), // session_id
    agent_id: uuid().notNull(),
    messages: jsonb().notNull().default([]).$type<Array<{ role: string; content: unknown }>>(),
    title: text().notNull().default(""), // 默认取首条消息前缀
    mode: text().notNull().default("chat"),
    deleted_at: timestamp({ withTimezone: true }), // 软删除：会话列表不再出现，runs 保留
    created_at: ts(),
    updated_at: ts(), // 最近活跃时间
  },
  (t) => [
    check("conversations_mode_check", sql`${t.mode} in ('chat','playground')`),
    index("conversations_agent_updated_idx").on(t.agent_id, t.updated_at),
  ],
);

export const runs = pgTable(
  "runs",
  {
    id: id(),
    agent_id: uuid().notNull(),
    agent_version_id: uuid(),
    snapshot: jsonb().$type<Record<string, unknown> | null>(), // playground 草稿运行的即时配置快照
    mode: text().notNull(),
    status: text().notNull().default("queued"),
    session_id: text(),
    policy: jsonb().notNull().$type<Record<string, unknown>>(),
    messages: jsonb().notNull().default([]).$type<Array<Record<string, unknown>>>(),
    pending_approval: jsonb().$type<Record<string, unknown> | null>(),
    worker_id: text(),
    claim_token: text(),
    heartbeat_at: timestamp({ withTimezone: true }),
    execution_ms: integer().notNull().default(0),
    token_usage: jsonb().notNull().default({}).$type<Record<string, number>>(),
    failure_reason: text(),
    input: text().notNull(),
    final_output: text(),
    created_at: ts(),
    started_at: timestamp({ withTimezone: true }),
    finished_at: timestamp({ withTimezone: true }),
  },
  (t) => [
    index("runs_status_idx").on(t.status),
    check("runs_mode_check", sql`${t.mode} in ('api','playground','evaluation','chat')`),
    check(
      "runs_status_check",
      sql`${t.status} in ('queued','running','succeeded','failed','waiting_approval')`,
    ),
  ],
);

export const run_steps = pgTable(
  "run_steps",
  {
    id: serial().primaryKey(),
    run_id: uuid().notNull().references(() => runs.id, { onDelete: "cascade" }),
    seq: integer().notNull(),
    type: text().notNull(),
    started_at: timestamp({ withTimezone: true }).notNull(),
    duration_ms: integer().notNull(),
    input: jsonb().$type<unknown>(),
    output: jsonb().$type<unknown>(),
    error: text(),
    tokens: jsonb().$type<Record<string, number> | null>(),
    model: text(),
  },
  (t) => [
    uniqueIndex("run_steps_run_seq_unique").on(t.run_id, t.seq),
    check("run_steps_type_check", sql`${t.type} in ('model_call','tool_call','tool_result','final')`),
  ],
);
