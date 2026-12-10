import { isResponse, requireUser } from "@/lib/server/auth";
import { listRuns, startPlaygroundRun } from "@/lib/server/runs";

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

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const body = (await req.json().catch(() => null)) as
    | { agentId?: unknown; message?: unknown; sessionId?: unknown; version?: unknown }
    | null;
  if (!body || typeof body.agentId !== "string" || body.agentId.length !== 36) {
    return Response.json({ error: "agentId 必填" }, { status: 400 });
  }
  if (typeof body.message !== "string" || body.message.trim() === "") {
    return Response.json({ error: "message 不能为空" }, { status: 400 });
  }
  const out = await startPlaygroundRun({
    agentId: body.agentId,
    message: body.message,
    sessionId: typeof body.sessionId === "string" && body.sessionId !== "" ? body.sessionId : undefined,
    version: typeof body.version === "number" ? body.version : undefined,
  });
  if ("error" in out) {
    const status = out.error === "agent_not_found" ? 404 : 404;
    return Response.json({ error: out.error === "agent_not_found" ? "智能体不存在" : "版本不存在" }, { status });
  }
  return Response.json({ runId: out.runId }, { status: 201 });
}
