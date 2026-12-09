import { agentUpdateSchema } from "@agent-base/core";
import { isResponse, requireUser } from "@/lib/server/auth";
import { deleteAgent, getAgent, updateAgent } from "@/lib/server/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const agent = await getAgent(id);
  return agent ? Response.json({ agent }) : Response.json({ error: "智能体不存在" }, { status: 404 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = agentUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await updateAgent(id, parsed.data);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ agent: result });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const deleted = await deleteAgent(id);
  return deleted ? Response.json({ ok: true }) : Response.json({ error: "智能体不存在" }, { status: 404 });
}
