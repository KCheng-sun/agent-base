import { MAX_PAGE_SIZE, totalPages, type Page } from "@agent-base/db";
import { z } from "zod";

const int = (min: number, max?: number) =>
  z.preprocess((v) => (v === undefined || v === "" ? undefined : Number(v)), z.number().int().min(min).max(max ?? Number.MAX_SAFE_INTEGER).optional());

/** 列表接口的 `page` / `pageSize` 查询参数；缺省第 1 页、20 条。 */
export const pagingSchema = z.object({ page: int(1), pageSize: int(1, MAX_PAGE_SIZE) });
export type PagingQuery = z.infer<typeof pagingSchema>;

export type QueryLike = Record<string, string | string[] | undefined>;

/** HTTP 层：不合法返回 null（调用方回 400）。 */
export function parsePaging(query: QueryLike): PagingQuery | null {
  const parsed = pagingSchema.safeParse({ page: first(query.page), pageSize: first(query.pageSize) });
  return parsed.success ? parsed.data : null;
}

/** 页面层：不合法当第 1 页。 */
export function pagePaging(query: QueryLike): PagingQuery {
  return parsePaging(query) ?? {};
}

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** 响应里的 `pagination` 块；数组键原样保留。 */
export const paginationOf = (page: Page<unknown>) => ({
  page: page.page,
  pageSize: page.pageSize,
  total: page.total,
  totalPages: totalPages(page.total, page.pageSize),
});

const BAD_PAGING = Response.json({ error: "分页参数不合法：page ≥ 1，pageSize 1–100" }, { status: 400 });

/** 列表 GET 的统一出口：数组键原样保留，外加 `pagination`；`extra` 补充块级字段（如运行列表的指标）。 */
export async function listResponse<T extends object>(
  req: Request,
  key: string,
  load: (paging: PagingQuery) => Promise<Page<unknown> & T>,
  extra: (page: Page<unknown> & T) => Record<string, unknown> = () => ({}),
): Promise<Response> {
  const paging = parsePaging(Object.fromEntries(new URL(req.url).searchParams));
  if (!paging) return BAD_PAGING;
  const page = await load(paging);
  return Response.json({ [key]: page.items, ...extra(page), pagination: paginationOf(page) });
}

/** 选择器 / 对话框等需要「全量」的调用：取上限 100 条。 */
export const ALL: PagingQuery = { pageSize: MAX_PAGE_SIZE };
