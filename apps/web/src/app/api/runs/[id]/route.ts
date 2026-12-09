import { isResponse, requireUser } from "@/lib/server/auth";
import { getRun } from "@/lib/server/runs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await params;
  const detail = await getRun(id);
  if (!detail) return Response.json({ error: "运行不存在" }, { status: 404 });
  return Response.json(detail);
}
