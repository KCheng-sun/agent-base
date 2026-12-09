import { clearSessionCookie, destroySession } from "@/lib/server/auth";

export async function POST(req: Request) {
  await destroySession(req);
  return Response.json({ ok: true }, { headers: { "set-cookie": clearSessionCookie() } });
}
