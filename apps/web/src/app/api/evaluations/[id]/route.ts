import { isResponse, requireUser } from "@/lib/server/auth";
import { pagePaging, paginationOf } from "@/lib/server/paging";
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
  // 离线报告的用例表 / 在线报告的最近评分分页（?page=）；汇总仍按全部评分行
  const report = await getEvaluationReport(id, pagePaging(Object.fromEntries(new URL(req.url).searchParams)));
  if (!report) return Response.json({ error: "评测不存在" }, { status: 404 });
  const list = report.evaluation.kind === "offline" ? report.cases : report.recentScores;
  return Response.json({ report, pagination: paginationOf(list) });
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
  if ("error" in item) return Response.json({ error: item.error }, { status: 409 });
  return Response.json({ evaluation: item.evaluation });
}
