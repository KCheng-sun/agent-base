import Ajv from "ajv";
import { z } from "zod";

export const providerTypeSchema = z.enum(["openai-compatible", "anthropic", "openai"]);

export const providerModelSchema = z.object({
  id: z.string().min(1),
  contextWindow: z.number().int().positive(),
});

export const providerCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: providerTypeSchema,
  baseUrl: z.string().url(),
  apiKey: z.string().min(1),
  models: z.array(providerModelSchema).min(1),
});

/** 编辑时 apiKey 可省略（保留原密钥），其余字段可部分更新 */
export const providerUpdateSchema = providerCreateSchema
  .omit({ apiKey: true })
  .partial()
  .extend({ apiKey: z.string().min(1).optional() });

/** MCP 工具源注册：先连后存，发现失败则不落库。 */
export const toolSourceCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  transport: z.enum(["http", "sse"]),
  url: z.string().url(),
  headers: z.record(z.string().min(1), z.string()).optional(),
});

export const httpToolCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(""),
  method: z.string().trim().min(1).max(10),
  url: z.string().url(),
  headers: z.record(z.string().min(1), z.string()).optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  paramLocation: z.enum(["body", "query"]),
  sensitive: z.boolean().default(false),
});

export const headersPatchSchema = z.object({
  set: z.record(z.string().min(1), z.string()).optional(),
  remove: z.array(z.string().min(1)).optional(),
});

export const httpToolUpdateSchema = httpToolCreateSchema.partial().extend({
  headersPatch: headersPatchSchema.optional(),
});

/** skill：平台共享库，任何登录用户可读写。 */
export const skillCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  body: z.string().min(1),
});

export const skillUpdateSchema = skillCreateSchema.partial();

/** 运行策略：草稿存 agents.policy，发布时并入版本快照。 */
export const runPolicySchema = z.object({
  maxSteps: z.number().int().min(1).max(1000).default(20),
  timeoutMs: z.number().int().min(1000).max(3_600_000).default(300_000),
  perToolTimeoutMs: z.number().int().min(100).max(600_000).default(60_000),
  maxRetries: z.number().int().min(0).max(10).default(3),
  tokenBudget: z.number().int().positive().nullable().default(null), // null = 不限
  approvalTimeoutMinutes: z.number().int().min(1).max(10_080).nullable().default(60), // null = 不限；等待审批超过该时长自动拒绝
});

export const agentCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(""),
  systemPrompt: z.string().max(100_000).default(""),
  providerId: z.string().uuid(),
  model: z.string().min(1).max(200),
  fallbackProviderId: z.string().uuid().nullable().default(null),
  fallbackModel: z.string().min(1).max(200).nullable().default(null),
  toolIds: z.array(z.string().uuid()).max(50).default([]),
  skillIds: z.array(z.string().uuid()).max(50).default([]),
  subagentIds: z.array(z.string().uuid()).max(20).default([]),
  policy: runPolicySchema.prefault({}),
});

/** 编辑时全部字段可省略（省略=不改）；数组与策略整体替换，不与库里的旧值合并。 */
export const agentUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(2000),
    systemPrompt: z.string().max(100_000),
    providerId: z.string().uuid(),
    model: z.string().min(1).max(200),
    fallbackProviderId: z.string().uuid().nullable(),
    fallbackModel: z.string().min(1).max(200).nullable(),
    toolIds: z.array(z.string().uuid()).max(50),
    skillIds: z.array(z.string().uuid()).max(50),
    subagentIds: z.array(z.string().uuid()).max(20),
    policy: runPolicySchema,
  })
  .partial();

const metaAjv = new Ajv();

/** inputSchema 必须是运行时可编译的合法 JSON Schema（draft-07 兼容子集）。 */
export function validateInputSchema(
  schema: Record<string, unknown>,
): { ok: true } | { ok: false; error: string } {
  if (!metaAjv.validateSchema(schema)) {
    return { ok: false, error: `输入 schema 不合法: ${metaAjv.errorsText(metaAjv.errors)}` };
  }
  return { ok: true };
}

export const agentRollbackSchema = z.object({ versionId: z.string().uuid() });
