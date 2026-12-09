import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { users } from "@agent-base/db/schema";
import { createUser, isResponse, requireAdmin, toSafeUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  name: z.string().max(100).optional(),
  role: z.enum(["admin", "member"]).default("member"),
});

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const rows = await db.select().from(users).orderBy(desc(users.created_at));
  return Response.json({ users: rows.map(toSafeUser) });
}

export async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const parsed = createUserSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "邮箱或密码格式不正确" }, { status: 400 });
  if (await findEmail(parsed.data.email)) return Response.json({ error: "邮箱已存在" }, { status: 409 });
  return Response.json({ user: await createUser(parsed.data, parsed.data.role) }, { status: 200 });
}

async function findEmail(email: string) {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return row;
}
