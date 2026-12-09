import { isResponse, requireAdmin } from "@/lib/server/auth";
import { deleteToolSource } from "@/lib/server/tools";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  const result = await deleteToolSource(id);
  if (!result.ok) return Response.json({ error: "该源的工具仍被智能体草稿引用", agents: result.agents }, { status: 409 });
  return Response.json({ ok: true });
}
