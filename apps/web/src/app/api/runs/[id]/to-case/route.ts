import { isResponse, requireUser } from "@/lib/server/auth";
import { runToCaseSchema, saveRunAsCase } from "@/lib/server/datasets";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = runToCaseSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await saveRunAsCase(id, parsed.data.datasetId, parsed.data.expected);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ case: result }, { status: 201 });
}
