import { isResponse, requireUser } from "@/lib/server/auth";
import { getAgent, listVersions } from "@/lib/server/agents";
import { listResponse } from "@/lib/server/paging";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  if (!(await getAgent(id))) return Response.json({ error: "智能体不存在" }, { status: 404 });
  return listResponse(req, "versions", (p) => listVersions(id, p));
}
