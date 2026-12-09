import { startExternalRun } from "@/lib/server/invocation";

const ERROR_STATUS: Record<string, number> = { unauthorized: 401, no_version: 409, version_not_found: 404 };
const ERROR_MESSAGE: Record<string, string> = {
  unauthorized: "API key 无效",
  no_version: "智能体没有已发布版本，无法发起运行",
  version_not_found: "指定的版本不存在",
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!key) return Response.json({ error: ERROR_MESSAGE.unauthorized }, { status: 401 });
  let body: { message?: unknown; session_id?: unknown; version?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "请求体必须是 JSON" }, { status: 400 });
  }
  if (typeof body.message !== "string" || body.message.trim() === "") {
    return Response.json({ error: "message 必填" }, { status: 400 });
  }
  const { id } = await params;
  const result = await startExternalRun({
    agentId: id,
    apiKey: key,
    message: body.message,
    sessionId: typeof body.session_id === "string" ? body.session_id : undefined,
    version: typeof body.version === "number" ? body.version : undefined,
  });
  if ("error" in result) {
    return Response.json({ error: ERROR_MESSAGE[result.error] }, { status: ERROR_STATUS[result.error] });
  }
  return Response.json({ run_id: result.runId }, { status: 201 });
}
