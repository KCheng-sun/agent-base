import { isResponse, requireUser } from "@/lib/server/auth";
import { pagePaging, paginationOf } from "@/lib/server/paging";
import { datasetUpdateSchema, deleteDataset, getDataset, updateDataset } from "@/lib/server/datasets";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  // 用例表分页（?page=），不合法当第 1 页；总数字段 caseCount 仍按全部用例算
  const dataset = await getDataset(id, pagePaging(Object.fromEntries(new URL(req.url).searchParams)));
  if (!dataset) return Response.json({ error: "用例集不存在" }, { status: 404 });
  return Response.json({ dataset, pagination: paginationOf(dataset.cases) });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = datasetUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const dataset = await updateDataset(id, parsed.data);
  if (!dataset) return Response.json({ error: "用例集不存在" }, { status: 404 });
  return Response.json({ dataset });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const res = await deleteDataset(id);
  if (!res.ok) {
    return Response.json({ error: "该用例集已被评测引用，无法删除", evaluations: res.evaluations }, { status: 409 });
  }
  return Response.json({ ok: true });
}
