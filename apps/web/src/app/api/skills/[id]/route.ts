import { skillUpdateSchema } from "@agent-base/core";
import { isResponse, requireUser } from "@/lib/server/auth";
import { deleteSkill, getSkill, updateSkill } from "@/lib/server/skills";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const skill = await getSkill(id);
  return skill ? Response.json({ skill }) : Response.json({ error: "skill 不存在" }, { status: 404 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = skillUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await updateSkill(id, parsed.data);
  if (result === undefined) return Response.json({ error: "skill 不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ skill: result });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const result = await deleteSkill(id);
  if (!result.ok) return Response.json({ error: "该 skill 仍被智能体草稿引用", agents: result.agents }, { status: 409 });
  return Response.json({ ok: true });
}
