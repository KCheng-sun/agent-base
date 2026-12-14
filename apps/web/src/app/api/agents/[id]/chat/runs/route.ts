import { isResponse, requireUser } from "@/lib/server/auth";
import { startChatRun, type ChatTarget } from "@/lib/server/runs";

const ERROR_STATUS = { agent_not_found: 404, no_version: 409, version_not_found: 404, session_mismatch: 400 } as const;
const ERROR_MESSAGE = {
  agent_not_found: "智能体不存在",
  no_version: "智能体没有已发布版本，无法发起运行",
  version_not_found: "版本不存在",
  session_mismatch: "会话不属于该智能体",
} as const;

/** "production" | "draft" | 版本号（正整数）；其余不合法。 */
function parseTarget(value: unknown): ChatTarget | undefined | "invalid" {
  if (value === undefined || value === null) return undefined;
  if (value === "production" || value === "draft") return value;
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) return value;
  return "invalid";
}

/** 对话发起：登录用户。target 缺省生产版本（mode = chat）；草稿或指定版本是调试（mode = playground）。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { message?: unknown; sessionId?: unknown; target?: unknown } | null;
  if (!body || typeof body.message !== "string" || body.message.trim() === "") {
    return Response.json({ error: "message 不能为空" }, { status: 400 });
  }
  const target = parseTarget(body.target);
  if (target === "invalid") return Response.json({ error: "target 必须是 production、draft 或版本号" }, { status: 400 });
  const out = await startChatRun({
    agentId: id,
    message: body.message,
    sessionId: typeof body.sessionId === "string" && body.sessionId !== "" ? body.sessionId : undefined,
    ...(target === undefined ? {} : { target }),
  });
  if ("error" in out) return Response.json({ error: ERROR_MESSAGE[out.error] }, { status: ERROR_STATUS[out.error] });
  return Response.json({ runId: out.runId }, { status: 201 });
}
