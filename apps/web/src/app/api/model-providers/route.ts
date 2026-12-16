import { providerCreateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { createProvider, listProviders, providerNameExists } from "@/lib/server/model-providers";
import { listResponse } from "@/lib/server/paging";
import { outboundRejection } from "@/lib/server/outbound";

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  return listResponse(req, "providers", listProviders);
}

export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = providerCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  if (await providerNameExists(parsed.data.name)) return Response.json({ error: "名称已存在", fields: [{ path: "name", message: "已存在同名供应商" }] }, { status: 409 });
  const rejected = await outboundRejection(parsed.data.baseUrl, "baseUrl");
  if (rejected) return rejected;
  return Response.json({ provider: await createProvider(parsed.data) });
}
