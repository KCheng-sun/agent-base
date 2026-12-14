import { isResponse, requireUser } from "@/lib/server/auth";
import { listRuns } from "@/lib/server/runs";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const params = new URL(req.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  const result = await listRuns({
    agentId: params.get("agentId") ?? undefined,
    status: params.get("status") ?? undefined,
    mode: params.get("mode") ?? undefined,
    sessionId: params.get("sessionId") ?? undefined,
    from: from ? new Date(from) : undefined,
    to: to ? new Date(to) : undefined,
  });
  return Response.json(result);
}
