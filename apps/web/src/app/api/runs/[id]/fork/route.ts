import { isResponse, requireUser } from "@/lib/server/auth";
import { forkRun, runExists } from "@/lib/server/runs";

type Ctx = { params: Promise<{ id: string }> };

/** 从源运行的某一步派生调试运行（run-fork spec）。 */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { seq?: unknown } | null;
  const seq = typeof body?.seq === "number" && Number.isInteger(body.seq) ? body.seq : null;
  if (seq === null) return Response.json({ error: "缺少目标步骤 seq" }, { status: 400 });
  if (!(await runExists(id))) return Response.json({ error: "运行不存在" }, { status: 404 });
  const result = await forkRun(id, seq);
  if (result === undefined) return Response.json({ error: "运行不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ run: result }, { status: 201 });
}
