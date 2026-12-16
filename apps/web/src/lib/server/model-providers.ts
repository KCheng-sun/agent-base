import { and, eq, isNull, or } from "drizzle-orm";
import type { z } from "zod";
import { agents, model_providers, type ProviderModel } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import type { providerCreateSchema, providerUpdateSchema } from "@agent-base/core";
import { cipher } from "./cipher";
import { db } from "./db";

export type ProviderCreate = z.infer<typeof providerCreateSchema>;
export type ProviderUpdate = z.infer<typeof providerUpdateSchema>;
type ProviderRow = typeof model_providers.$inferSelect;

export interface ProviderView {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  apiKey: string; // 掩码
  models: ProviderModel[];
  createdAt: Date;
  updatedAt: Date;
}

const mask = (plain: string) => `****${plain.length > 4 ? plain.slice(-4) : ""}`;

export function toView(row: ProviderRow): ProviderView {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    baseUrl: row.base_url,
    apiKey: mask(cipher.decrypt(row.api_key_enc)),
    models: row.models,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 运行时用的明文密钥，仅执行点调用。 */
export function decryptApiKey(row: Pick<ProviderRow, "api_key_enc">): string {
  return cipher.decrypt(row.api_key_enc);
}

/** 新建 / 改名时的同名校验 */
export async function providerNameExists(name: string): Promise<boolean> {
  return !!(await db.select({ id: model_providers.id }).from(model_providers).where(eq(model_providers.name, name)).limit(1))[0];
}

export function listProviders(paging: PagingInput = {}): Promise<Page<ProviderView>> {
  return paginate(
    paging,
    (limit, offset) =>
      db.select({ row: model_providers, _total: totalField() }).from(model_providers).orderBy(model_providers.name).limit(limit).offset(offset),
    (r) => toView(r.row),
  );
}

export async function createProvider(input: ProviderCreate): Promise<ProviderView> {
  const [row] = await db
    .insert(model_providers)
    .values({
      name: input.name,
      type: input.type,
      base_url: input.baseUrl,
      api_key_enc: cipher.encrypt(input.apiKey),
      models: input.models,
      updated_at: new Date(),
    })
    .returning();
  return toView(row!);
}

export async function updateProvider(id: string, input: ProviderUpdate): Promise<ProviderView | undefined> {
  const patch: Partial<typeof model_providers.$inferInsert> = { updated_at: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.type !== undefined) patch.type = input.type;
  if (input.baseUrl !== undefined) patch.base_url = input.baseUrl;
  if (input.models !== undefined) patch.models = input.models;
  if (input.apiKey !== undefined) patch.api_key_enc = cipher.encrypt(input.apiKey);
  const [row] = await db.update(model_providers).set(patch).where(eq(model_providers.id, id)).returning();
  return row ? toView(row) : undefined;
}

/** 被任何未删除智能体（草稿也算）引用时拒绝删除并返回引用方。 */
export async function deleteProvider(id: string): Promise<{ ok: true } | { ok: false; agents: Array<{ id: string; name: string }> }> {
  const refs = await db
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(and(isNull(agents.deleted_at), or(eq(agents.provider_id, id), eq(agents.fallback_provider_id, id))));
  if (refs.length) return { ok: false, agents: refs };
  await db.delete(model_providers).where(eq(model_providers.id, id));
  return { ok: true };
}
