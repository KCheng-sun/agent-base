import { isResponse, requireUser } from "@/lib/server/auth";
import {
  evaluationUpdateSchema,
  getEvaluationReport,
  onlineStatusSchema,
  setOnlineStatus,
  updateEvaluation,
} from "@/lib/server/evaluations";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const report = await getEvaluationReport(id);
  if (!report) return Response.json({ error: "评测不存在" }, { status: 404 });
  return Response.json({ report });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  // 在线评审启停：{ status: "active" | "paused" }
  const status = onlineStatusSchema.safeParse(body?.status);
  if (status.success) {
    const item = await setOnlineStatus(id, status.data);
    if (!item) return Response.json({ error: "在线评审配置不存在" }, { status: 404 });
    return Response.json({ evaluation: item });
  }
  const parsed = evaluationUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const item = await updateEvaluation(id, parsed.data);
  if (!item) return Response.json({ error: "评测不存在" }, { status: 404 });
  return Response.json({ evaluation: item });
}
