import { isResponse, requireUser } from "@/lib/server/auth";
import { createDatasetCase, datasetCaseCreateSchema, getDataset } from "@/lib/server/datasets";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const ds = await getDataset(id);
  if (!ds) return Response.json({ error: "用例集不存在" }, { status: 404 });
  const parsed = datasetCaseCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  return Response.json({ case: await createDatasetCase(id, parsed.data) }, { status: 201 });
}
