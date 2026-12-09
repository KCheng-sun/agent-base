import { getExternalRun } from "@/lib/server/invocation";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!key) return Response.json({ error: "API key 无效" }, { status: 401 });
  const { id } = await params;
  const result = await getExternalRun(id, key);
  if (result === "unauthorized") return Response.json({ error: "API key 无效" }, { status: 401 });
  if (result === "not_found") return Response.json({ error: "运行不存在" }, { status: 404 });
  return Response.json(result);
}
