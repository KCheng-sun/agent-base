import { isResponse, requireUser } from "@/lib/server/auth";
import { listResponse } from "@/lib/server/paging";
import { listRuns } from "@/lib/server/runs";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const params = new URL(req.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  // parent / forked：运行详情页「查看全部子运行 / 派生运行」跳到运行列表时带上的筛选
  return listResponse(
    req,
    "runs",
    (paging) =>
      listRuns(
        {
          agentId: params.get("agentId") ?? undefined,
          status: params.get("status") ?? undefined,
          mode: params.get("mode") ?? undefined,
          sessionId: params.get("sessionId") ?? undefined,
          parentRunId: params.get("parent") ?? undefined,
          forkedFromRunId: params.get("forked") ?? undefined,
          from: from ? new Date(from) : undefined,
          to: to ? new Date(to) : undefined,
        },
        paging,
      ),
    ({ metrics, summary, summarizedRounds }) => ({ metrics, summary, summarizedRounds }),
  );
}
