import { isResponse, requireUser } from "@/lib/server/auth";
import { publishAgent } from "@/lib/server/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const result = await publishAgent(id, user.id);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ version: result });
}
