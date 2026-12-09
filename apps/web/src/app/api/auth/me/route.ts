import { getSessionUser } from "@/lib/server/auth";

export async function GET(req: Request) {
  const user = await getSessionUser(req);
  if (!user) return Response.json({ error: "未登录" }, { status: 401 });
  return Response.json({ user });
}
