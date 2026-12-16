import { isResponse, requireUser } from "@/lib/server/auth";
import { approveRun, runExists } from "@/lib/server/runs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (isResponse(auth)) return auth;
  const { id } = await params;
  if (!(await runExists(id))) return Response.json({ error: "运行不存在" }, { status: 404 });
  const result = await approveRun(id, auth);
  if (result === null) return Response.json({ error: "运行不在待批准状态" }, { status: 409 });
  return Response.json({ ok: true });
}
