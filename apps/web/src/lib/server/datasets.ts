import { asc, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { dataset_cases, datasets, evaluations, runs } from "@agent-base/db/schema";
import { paginate, totalField, type Page, type PagingInput } from "@agent-base/db";
import { db } from "./db";

export const datasetCreateSchema = z.object({
  name: z.string().trim().min(1, "请填写用例集名称").max(120),
  description: z.string().max(2000).optional().default(""),
});

export const datasetUpdateSchema = z.object({
  name: z.string().trim().min(1, "请填写用例集名称").max(120).optional(),
  description: z.string().max(2000).optional(),
});

export const datasetCaseCreateSchema = z.object({
  input: z.string().trim().min(1, "请填写用例输入").max(20_000),
  expected: z.string().max(20_000).nullable().optional(),
});

export const runToCaseSchema = z.object({
  datasetId: z.string().uuid("请选择有效的用例集"),
  expected: z.string().max(20_000).nullable().optional(),
});

export interface DatasetListItem {
  id: string;
  name: string;
  description: string;
  caseCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DatasetCaseView {
  id: string;
  datasetId: string;
  input: string;
  expected: string | null;
  createdAt: Date;
}

export interface DatasetDetail extends DatasetListItem {
  cases: Page<DatasetCaseView>;
}

export function listDatasets(paging: PagingInput = {}): Promise<Page<DatasetListItem>> {
  return paginate(
    paging,
    (limit, offset) =>
      db
        .select({
          id: datasets.id,
          name: datasets.name,
          description: datasets.description,
          createdAt: datasets.created_at,
          updatedAt: datasets.updated_at,
          caseCount: count(dataset_cases.id),
          _total: totalField(),
        })
        .from(datasets)
        .leftJoin(dataset_cases, eq(dataset_cases.dataset_id, datasets.id))
        .groupBy(datasets.id)
        .orderBy(desc(datasets.updated_at))
        .limit(limit)
        .offset(offset),
    (r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      caseCount: r.caseCount,
    }),
  );
}

export async function getDataset(id: string, paging: PagingInput = {}): Promise<DatasetDetail | undefined> {
  const [row] = await db.select().from(datasets).where(eq(datasets.id, id));
  if (!row) return undefined;
  const cases = await paginate(
    paging,
    (limit, offset) =>
      db
        .select({ row: dataset_cases, _total: totalField() })
        .from(dataset_cases)
        .where(eq(dataset_cases.dataset_id, id))
        .orderBy(asc(dataset_cases.created_at))
        .limit(limit)
        .offset(offset),
    (r) => r.row,
  );
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    caseCount: cases.total,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cases: { ...cases, items: cases.items.map((c) => ({
      id: c.id,
      datasetId: c.dataset_id,
      input: c.input,
      expected: c.expected,
      createdAt: c.created_at,
    })) },
  };
}

export async function createDataset(input: z.infer<typeof datasetCreateSchema>): Promise<DatasetListItem> {
  const [row] = await db
    .insert(datasets)
    .values({ name: input.name, description: input.description ?? "", updated_at: new Date() })
    .returning();
  return {
    id: row!.id,
    name: row!.name,
    description: row!.description,
    caseCount: 0,
    createdAt: row!.created_at,
    updatedAt: row!.updated_at,
  };
}

export async function updateDataset(
  id: string,
  input: z.infer<typeof datasetUpdateSchema>,
): Promise<DatasetListItem | undefined> {
  const patch: Partial<typeof datasets.$inferInsert> = { updated_at: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  const [row] = await db.update(datasets).set(patch).where(eq(datasets.id, id)).returning();
  if (!row) return undefined;
  const detail = await getDataset(row.id);
  return detail
    ? {
        id: detail.id,
        name: detail.name,
        description: detail.description,
        caseCount: detail.caseCount,
        createdAt: detail.createdAt,
        updatedAt: detail.updatedAt,
      }
    : undefined;
}

export async function deleteDataset(
  id: string,
): Promise<{ ok: true } | { ok: false; evaluations: Array<{ id: string; name: string }> }> {
  const refs = await db
    .select({ id: evaluations.id, name: evaluations.name })
    .from(evaluations)
    .where(eq(evaluations.dataset_id, id));
  if (refs.length > 0) return { ok: false, evaluations: refs };
  await db.delete(datasets).where(eq(datasets.id, id));
  return { ok: true };
}

export async function createDatasetCase(
  datasetId: string,
  input: z.infer<typeof datasetCaseCreateSchema>,
): Promise<DatasetCaseView> {
  const expected = input.expected?.trim() ? input.expected.trim() : null;
  const [row] = await db
    .insert(dataset_cases)
    .values({ dataset_id: datasetId, input: input.input, expected })
    .returning();
  await db.update(datasets).set({ updated_at: new Date() }).where(eq(datasets.id, datasetId));
  return {
    id: row!.id,
    datasetId: row!.dataset_id,
    input: row!.input,
    expected: row!.expected,
    createdAt: row!.created_at,
  };
}

export async function deleteDatasetCase(datasetId: string, caseId: string): Promise<boolean> {
  const [row] = await db
    .delete(dataset_cases)
    .where(sql`${dataset_cases.id} = ${caseId}::uuid and ${dataset_cases.dataset_id} = ${datasetId}::uuid`)
    .returning({ id: dataset_cases.id });
  return Boolean(row);
}

export async function saveRunAsCase(
  runId: string,
  datasetId: string,
  expected?: string | null,
): Promise<DatasetCaseView | { error: string; status: number }> {
  const [run] = await db.select({ id: runs.id, input: runs.input }).from(runs).where(eq(runs.id, runId));
  if (!run) return { error: "运行不存在", status: 404 };
  const [ds] = await db.select({ id: datasets.id }).from(datasets).where(eq(datasets.id, datasetId));
  if (!ds) return { error: "用例集不存在", status: 404 };
  return createDatasetCase(datasetId, { input: run.input, expected: expected ?? null });
}
