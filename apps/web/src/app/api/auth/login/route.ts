import { credentialsSchema, findUserByEmail, respondWithSession, toSafeUser, verifyPassword } from "@/lib/server/auth";

export async function POST(req: Request) {
  const parsed = credentialsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "邮箱或密码错误" }, { status: 401 });

  const user = await findUserByEmail(parsed.data.email);
  const ok = user ? await verifyPassword(user.password_hash, parsed.data.password) : false;
  // 未知邮箱与错误密码返回同一提示
  if (!user || !ok) return Response.json({ error: "邮箱或密码错误" }, { status: 401 });
  return respondWithSession(toSafeUser(user));
}
