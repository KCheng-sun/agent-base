import { isResponse, requireUser } from "@/lib/server/auth";
import { startChatRun } from "@/lib/server/runs";

const ERROR_STATUS = { agent_not_found: 404, no_version: 409 } as const;
const ERROR_MESSAGE = {
  agent_not_found: "智能体不存在",
  no_version: "智能体没有已发布版本，无法发起运行",
} as const;

/** 聊天页发起：登录用户，固定生产版本，mode = chat。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { message?: unknown; sessionId?: unknown } | null;
  if (!body || typeof body.message !== "string" || body.message.trim() === "") {
    return Response.json({ error: "message 不能为空" }, { status: 400 });
  }
  const out = await startChatRun({
    agentId: id,
    message: body.message,
    sessionId: typeof body.sessionId === "string" && body.sessionId !== "" ? body.sessionId : undefined,
  });
  if ("error" in out) return Response.json({ error: ERROR_MESSAGE[out.error] }, { status: ERROR_STATUS[out.error] });
  return Response.json({ runId: out.runId }, { status: 201 });
}
