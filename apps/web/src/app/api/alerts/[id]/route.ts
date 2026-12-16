import { AlertThresholdError, alertRuleUpdateSchema, deleteAlertRule, updateAlertRule } from "@/lib/server/alerts";
import { isResponse, requireUser } from "@/lib/server/auth";
import { OutboundUrlError } from "@/lib/server/outbound";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = alertRuleUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  try {
    const rule = await updateAlertRule(id, parsed.data);
    if (!rule) return Response.json({ error: "告警规则不存在" }, { status: 404 });
    return Response.json({ rule });
  } catch (e) {
    if (e instanceof AlertThresholdError || e instanceof OutboundUrlError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const ok = await deleteAlertRule(id);
  if (!ok) return Response.json({ error: "告警规则不存在" }, { status: 404 });
  return new Response(null, { status: 204 });
}
