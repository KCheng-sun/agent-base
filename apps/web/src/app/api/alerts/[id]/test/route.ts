import { sendTestAlert } from "@/lib/server/alerts";
import { isResponse, requireUser } from "@/lib/server/auth";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const res = await sendTestAlert(id);
  if (!res.ok) return Response.json({ error: res.error }, { status: res.status });
  return Response.json({ ok: true });
}
