import { agentRollbackSchema } from "@agent-base/core";
import { isResponse, requireUser } from "@/lib/server/auth";
import { rollbackAgent } from "@/lib/server/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const parsed = agentRollbackSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "参数不合法" }, { status: 400 });
  const result = await rollbackAgent(id, parsed.data.versionId);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ agent: result });
}
