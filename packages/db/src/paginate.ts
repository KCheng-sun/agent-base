import { sql } from "drizzle-orm";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface Paging {
  page: number;
  pageSize: number;
}

export type PagingInput = { page?: number; pageSize?: number } | undefined;

export interface Page<T> extends Paging {
  items: T[];
  total: number;
}

/** 放进 select 里：同一查询带回满足条件的总行数（窗口函数，不受 limit 影响）。 */
export const totalField = () => sql<number>`count(*) over()::int`.as("_total");

/** 规范化分页参数：page 非正整数回 1，pageSize 夹在 1..MAX，缺省 20。 */
export function normalizePaging(input: PagingInput = {}): Paging {
  const page = Number.isInteger(input.page) && (input.page as number) >= 1 ? (input.page as number) : 1;
  const size = Number.isInteger(input.pageSize) ? (input.pageSize as number) : DEFAULT_PAGE_SIZE;
  return { page, pageSize: Math.min(Math.max(size, 1), MAX_PAGE_SIZE) };
}

export const totalPages = (total: number, pageSize: number) => Math.max(1, Math.ceil(total / pageSize));

/**
 * 跑一页查询。`run(limit, offset)` 由调用方构造查询并带上 totalField()；
 * 越过末页（0 行但 page > 1）时再探一次首页，保证 total 正确。
 */
export async function paginate<T, R = T>(
  input: PagingInput,
  run: (limit: number, offset: number) => Promise<Array<T & { _total: number }>>,
  pick: (row: T) => R = (row) => row as unknown as R,
): Promise<Page<R>> {
  const { page, pageSize } = normalizePaging(input);
  let rows = await run(pageSize, (page - 1) * pageSize);
  // 越过末页（0 行但 page > 1）：探一次首页只为拿 total，items 仍为空
  const total = rows[0]?._total ?? (page > 1 ? (await run(1, 0))[0]?._total ?? 0 : 0);
  return { items: rows.map((r) => pick(r)), total, page, pageSize };
}

/** 给 HTTP 层用的 zod 形状说明：page ≥ 1，pageSize 1..MAX。 */
