import { httpToolUpdateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { deleteTool, updateTool } from "@/lib/server/tools";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  const parsed = httpToolUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await updateTool(id, parsed.data);
  if (result === undefined) return Response.json({ error: "工具不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ tool: result });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  const result = await deleteTool(id);
  if (!result.ok) return Response.json({ error: "该工具仍被智能体草稿引用", agents: result.agents }, { status: 409 });
  return Response.json({ ok: true });
}
