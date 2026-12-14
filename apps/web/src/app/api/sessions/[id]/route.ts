import { isResponse, requireUser } from "@/lib/server/auth";
import { deleteSession, getSession } from "@/lib/server/sessions";

/** 会话详情：元数据 + 全部运行及步骤。 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await params;
  const detail = await getSession(id);
  if (!detail) return Response.json({ error: "会话不存在" }, { status: 404 });
  return Response.json(detail);
}

/** 软删除会话：运行记录保留。 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!(await deleteSession(id))) return Response.json({ error: "会话不存在" }, { status: 404 });
  return new Response(null, { status: 204 });
}
