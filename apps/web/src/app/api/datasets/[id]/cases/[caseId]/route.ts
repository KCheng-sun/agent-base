import { isResponse, requireUser } from "@/lib/server/auth";
import { deleteDatasetCase } from "@/lib/server/datasets";

type Ctx = { params: Promise<{ id: string; caseId: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id, caseId } = await ctx.params;
  const deleted = await deleteDatasetCase(id, caseId);
  if (!deleted) return Response.json({ error: "用例不存在" }, { status: 404 });
  return Response.json({ ok: true });
}
