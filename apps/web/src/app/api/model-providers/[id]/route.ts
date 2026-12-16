import { providerUpdateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { deleteProvider, updateProvider } from "@/lib/server/model-providers";
import { outboundRejection } from "@/lib/server/outbound";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  const parsed = providerUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  if (parsed.data.baseUrl !== undefined) {
    const rejected = await outboundRejection(parsed.data.baseUrl, "baseUrl");
    if (rejected) return rejected;
  }
  const view = await updateProvider(id, parsed.data);
  return view ? Response.json({ provider: view }) : Response.json({ error: "供应商不存在" }, { status: 404 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  const result = await deleteProvider(id);
  if (!result.ok) return Response.json({ error: "该供应商仍被智能体引用", agents: result.agents }, { status: 409 });
  return Response.json({ ok: true });
}
