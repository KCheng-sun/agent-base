import { getExternalRun } from "@/lib/server/invocation";
import { isResponse, requireUser } from "@/lib/server/auth";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const auth = req.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    // key 鉴权：key 必须拥有该运行（无效 401 / 不属于 404）
    const out = await getExternalRun(id, auth.slice(7));
    if (typeof out === "string") return new Response(null, { status: out === "unauthorized" ? 401 : 404 });
  } else {
    const user = await requireUser(req);
    if (isResponse(user)) return user;
  }
  // 代理 worker 内部流
  const workerUrl = process.env.WORKER_URL;
  const token = process.env.WORKER_INTERNAL_TOKEN;
  if (!workerUrl || !token) return new Response("streaming not configured", { status: 503 });
  const upstream = await fetch(`${workerUrl.replace(/\/$/, "")}/internal/runs/${id}/events`, {
    headers: { "x-internal-token": token },
  });
  if (upstream.status !== 200 || !upstream.body) return new Response(null, { status: upstream.status === 401 ? 502 : upstream.status });
  return new Response(upstream.body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
  });
}
