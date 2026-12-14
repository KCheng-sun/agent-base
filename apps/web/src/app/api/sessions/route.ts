import { isResponse, requireUser } from "@/lib/server/auth";
import { listSessions } from "@/lib/server/sessions";

/** 会话列表：未删除会话按最近活跃倒序；可按智能体与关键词筛选。 */
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const params = new URL(req.url).searchParams;
  const sessions = await listSessions({
    agentId: params.get("agentId") ?? undefined,
    q: params.get("q") ?? undefined,
  });
  return Response.json({ sessions });
}
