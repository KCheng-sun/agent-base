import { isResponse, requireUser } from "@/lib/server/auth";
import { getApiKey, issueApiKey } from "@/lib/server/agents";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const result = await issueApiKey(id);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  return Response.json(result);
}

/** 查看已签发的 key：{ hasApiKey, viewable, apiKey }；旧 key 仅存哈希时 viewable=false。 */
export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const result = await getApiKey(id);
  if (result === undefined) return Response.json({ error: "智能体不存在" }, { status: 404 });
  return Response.json(result);
}
