import { httpToolCreateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { createHttpTool, listTools } from "@/lib/server/tools";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  return listResponse(req, "tools", listTools);
}

export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = httpToolCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await createHttpTool(parsed.data);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ tool: result });
}
