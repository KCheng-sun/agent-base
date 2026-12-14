import { z } from "zod";
import { parseHttpToolWithModel } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { decryptApiKey } from "@/lib/server/model-providers";
import { db } from "@/lib/server/db";
import { model_providers } from "@agent-base/db/schema";
import { eq } from "drizzle-orm";

const parseHttpSchema = z.object({
  providerId: z.string().uuid(),
  model: z.string().min(1),
  source: z.string().trim().min(1, "请粘贴 curl 命令或接口文档").max(50_000),
});

/** AI 从 curl / 接口文档提取 HTTP 工具定义（只回填表单，不落库）。 */
export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = parseHttpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const [provider] = await db.select().from(model_providers).where(eq(model_providers.id, parsed.data.providerId));
  if (!provider) return Response.json({ error: "模型供应商不存在" }, { status: 404 });
  const result = await parseHttpToolWithModel({
    provider: { id: provider.id, name: provider.name, type: provider.type as "openai-compatible" | "anthropic" | "openai", baseUrl: provider.base_url, apiKey: decryptApiKey(provider) },
    model: parsed.data.model,
    source: parsed.data.source,
  });
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ tool: result.tool });
}
