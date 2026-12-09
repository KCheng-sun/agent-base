import { isResponse, requireUser } from "@/lib/server/auth";
import { issueApiKey } from "@/lib/server/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const result = await issueApiKey(id);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  return Response.json(result);
}
