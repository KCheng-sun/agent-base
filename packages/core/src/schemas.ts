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
