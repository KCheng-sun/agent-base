import { AiSdkModelClient, ModelError, providerCreateSchema } from "@agent-base/core";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { outboundRejection } from "@/lib/server/outbound";

/** 先测后存：用未保存的配置发一条最小消息。失败时返回 200 + ok:false 与原因，便于表单直接展示。 */
export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = providerCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "参数不合法" }, { status: 400 });
  // 先测后存的地址也要过 SSRF 校验：这一步会真的发请求
  const rejected = await outboundRejection(parsed.data.baseUrl, "baseUrl");
  if (rejected) return rejected;

  const { models, ...provider } = parsed.data;
  try {
    await new AiSdkModelClient().complete({
      model: { provider, model: models[0]!.id },
      messages: [{ role: "user", content: "ping" }],
      tools: [],
    });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof ModelError) {
      if (e.status === 401 || e.status === 403) return Response.json({ ok: false, error: `鉴权失败（${e.status}）` });
      if (e.status === undefined) return Response.json({ ok: false, error: `无法连接：${e.message}` });
      return Response.json({ ok: false, error: `连接失败（${e.status}）：${e.message}` });
    }
    throw e;
  }
}
