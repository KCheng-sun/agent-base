import { credentialsSchema, createUser, respondWithSession, userCount } from "@/lib/server/auth";

export async function POST(req: Request) {
  const parsed = credentialsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "邮箱或密码格式不正确" }, { status: 400 });
  if ((await userCount()) > 0) return Response.json({ error: "已存在用户，请登录" }, { status: 403 });
  const user = await createUser(parsed.data, "admin");
  return respondWithSession(user);
}
