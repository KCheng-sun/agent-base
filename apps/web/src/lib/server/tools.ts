import { and, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { discoverMcpTools, mask, validateInputSchema, type ToolDefinition } from "@agent-base/core";
import type { httpToolCreateSchema, httpToolUpdateSchema, toolSourceCreateSchema } from "@agent-base/core";
import { agent_tools, agents, tool_sources, tools } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { cipher } from "./cipher";
import { db } from "./db";
import { assertOutboundUrl } from "./outbound";

export type ToolSourceCreate = z.infer<typeof toolSourceCreateSchema>;
export type HttpToolCreate = z.infer<typeof httpToolCreateSchema>;
export type HttpToolUpdate = z.infer<typeof httpToolUpdateSchema>;
type ToolRow = typeof tools.$inferSelect;
type SourceRow = typeof tool_sources.$inferSelect;

export interface ToolSourceView {
  id: string;
  name: string;
  kind: string;
  url: string;
  headers: Record<string, string>; // 掩码
  createdAt: Date;
  updatedAt: Date;
}

export interface ToolView {
  id: string;
  sourceId: string | null;
  sourceToolName: string | null;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  sensitive: boolean;
  kind: string;
  httpMethod: string | null;
  httpUrl: string | null;
  httpHeaders: Record<string, string>; // 掩码
  httpParamLocation: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const encHeaders = (headers?: Record<string, string>): { enc: string } | null =>
  headers && Object.keys(headers).length ? { enc: cipher.encrypt(JSON.stringify(headers)) } : null;

const decHeaders = (enc: { enc: string } | null): Record<string, string> =>
  enc?.enc ? (JSON.parse(cipher.decrypt(enc.enc)) as Record<string, string>) : {};

const maskHeaders = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, mask(value)]));

const toSourceView = (row: SourceRow): ToolSourceView => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  url: row.url,
  headers: maskHeaders(decHeaders(row.headers_enc)),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toToolView = (row: ToolRow): ToolView => ({
  id: row.id,
  sourceId: row.source_id,
  sourceToolName: row.source_tool_name,
  name: row.name,
  description: row.description,
  inputSchema: row.input_schema,
  sensitive: row.sensitive,
  kind: row.kind,
  httpMethod: row.http_method,
  httpUrl: row.http_url,
  httpHeaders: maskHeaders(decHeaders(row.http_headers_enc)),
  httpParamLocation: row.http_param_location,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export function listTools(paging: PagingInput = {}): Promise<Page<ToolView>> {
  return paginate(
    paging,
    (limit, offset) =>
      db.select({ row: tools, _total: totalField() }).from(tools).orderBy(tools.name).limit(limit).offset(offset),
    (r) => toToolView(r.row),
  );
}

export function listSources(paging: PagingInput = {}): Promise<Page<ToolSourceView>> {
  return paginate(
    paging,
    (limit, offset) =>
      db.select({ row: tool_sources, _total: totalField() }).from(tool_sources).orderBy(tool_sources.name).limit(limit).offset(offset),
    (r) => toSourceView(r.row),
  );
}

/** 引用某工具（或某源下全部工具）的未删除智能体草稿。 */
async function draftReferrers(toolIds: string[]): Promise<Array<{ id: string; name: string }>> {
  if (!toolIds.length) return [];
  return db
    .select({ id: agents.id, name: agents.name })
    .from(agent_tools)
    .innerJoin(agents, eq(agent_tools.agent_id, agents.id))
    .where(and(inArray(agent_tools.tool_id, toolIds), isNull(agents.deleted_at)));
}

// drizzle 0.45 会把 pg 错误包一层（cause 链），code 要穿透取
const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

export async function createHttpTool(input: HttpToolCreate): Promise<ToolView | { error: string }> {
  const check = validateInputSchema(input.inputSchema);
  if (!check.ok) return { error: check.error };
  const outbound = await assertOutboundUrl(input.url);
  if (!outbound.ok) return { error: outbound.error };
  try {
    const [row] = await db
      .insert(tools)
      .values({
        name: input.name,
        description: input.description,
        input_schema: input.inputSchema,
        sensitive: input.sensitive,
        kind: "http",
        http_method: input.method,
        http_url: input.url,
        http_headers_enc: encHeaders(input.headers),
        http_param_location: input.paramLocation,
        updated_at: new Date(),
      })
      .returning();
    return toToolView(row!);
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "工具名已存在" };
    throw e;
  }
}

export async function updateTool(id: string, input: HttpToolUpdate): Promise<ToolView | undefined | { error: string }> {
  const patch: Partial<typeof tools.$inferInsert> = { updated_at: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.sensitive !== undefined) patch.sensitive = input.sensitive;
  if (input.method !== undefined) patch.http_method = input.method;
  if (input.url !== undefined) patch.http_url = input.url;
  if (input.paramLocation !== undefined) patch.http_param_location = input.paramLocation;
  if (input.headers !== undefined) patch.http_headers_enc = encHeaders(input.headers);
  if (input.headersPatch) {
    // 局部增删：未改动的键保留原密文，避免前端把掩码当明文回写
    const [current] = await db.select({ http_headers_enc: tools.http_headers_enc }).from(tools).where(eq(tools.id, id));
    if (!current) return undefined;
    const merged = decHeaders(current.http_headers_enc);
    for (const k of input.headersPatch.remove ?? []) delete merged[k];
    Object.assign(merged, input.headersPatch.set ?? {});
    patch.http_headers_enc = encHeaders(merged);
  }
  if (input.inputSchema !== undefined) {
    const check = validateInputSchema(input.inputSchema);
    if (!check.ok) return { error: check.error };
    patch.input_schema = input.inputSchema;
  }
  if (input.url !== undefined) {
    const outbound = await assertOutboundUrl(input.url);
    if (!outbound.ok) return { error: outbound.error };
  }
  try {
    const [row] = await db.update(tools).set(patch).where(eq(tools.id, id)).returning();
    return row ? toToolView(row) : undefined;
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "工具名已存在" };
    throw e;
  }
}

export async function deleteTool(id: string): Promise<{ ok: true } | { ok: false; agents: Array<{ id: string; name: string }> }> {
  const refs = await draftReferrers([id]);
  if (refs.length) return { ok: false, agents: refs };
  await db.delete(tools).where(eq(tools.id, id));
  return { ok: true };
}

/** MCP 源注册：先发现（连接失败则不落库），再原子写入源与发现的工具。 */
export async function registerMcpSource(
  input: ToolSourceCreate,
): Promise<{ ok: true; source: ToolSourceView; tools: ToolView[] } | { ok: false; error: string }> {
  const headers = input.headers ?? {};
  // SSRF 防护：校验必须在发现请求之前
  const outbound = await assertOutboundUrl(input.url);
  if (!outbound.ok) return { ok: false, error: outbound.error };
  let discovered: ToolDefinition[];
  try {
    discovered = await discoverMcpTools({ transport: input.transport, url: input.url, headers }, { timeoutMs: 10_000 });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  try {
    return await db.transaction(async (tx) => {
      const [source] = await tx
        .insert(tool_sources)
        .values({
          kind: input.transport === "http" ? "mcp-http" : "mcp-sse",
          name: input.name,
          url: input.url,
          headers_enc: encHeaders(headers),
          updated_at: new Date(),
        })
        .returning();
      const rows = await tx
        .insert(tools)
        .values(
          discovered.map((t) => ({
            source_id: source!.id,
            source_tool_name: t.name,
            name: t.name,
            description: t.description,
            input_schema: t.inputSchema,
            sensitive: false,
            kind: "mcp",
            updated_at: new Date(),
          })),
        )
        .returning();
      return { ok: true as const, source: toSourceView(source!), tools: rows.map(toToolView) };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "工具名已存在（与现有工具冲突）" };
    throw e;
  }
}

/** 删除 MCP 源：其工具随 FK 级联删除，但被草稿引用时先拒绝。 */
export async function deleteToolSource(
  id: string,
): Promise<{ ok: true } | { ok: false; agents: Array<{ id: string; name: string }> }> {
  const owned = await db.select({ id: tools.id }).from(tools).where(eq(tools.source_id, id));
  const refs = await draftReferrers(owned.map((t) => t.id));
  if (refs.length) return { ok: false, agents: refs };
  await db.delete(tool_sources).where(eq(tool_sources.id, id));
  return { ok: true };
}
