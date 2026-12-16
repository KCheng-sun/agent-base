import { toolSourceCreateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { listSources, registerMcpSource } from "@/lib/server/tools";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  return listResponse(req, "sources", listSources);
}

export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = toolSourceCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await registerMcpSource(parsed.data);
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ source: result.source, tools: result.tools });
}
