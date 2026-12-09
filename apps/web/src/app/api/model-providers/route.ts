import { providerCreateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { createProvider, listProviders } from "@/lib/server/model-providers";

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  return Response.json({ providers: await listProviders() });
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
  const existing = (await listProviders()).find((p) => p.name === parsed.data.name);
  if (existing) return Response.json({ error: "名称已存在", fields: [{ path: "name", message: "已存在同名供应商" }] }, { status: 409 });
  return Response.json({ provider: await createProvider(parsed.data) });
}
