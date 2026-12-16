import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { users } from "@agent-base/db/schema";
import { paginate, totalField } from "@agent-base/db";
import { createUser, isResponse, requireAdmin, toSafeUser } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listResponse } from "@/lib/server/paging";

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  name: z.string().max(100).optional(),
  role: z.enum(["admin", "member"]).default("member"),
});

export async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  return listResponse(req, "users", (paging) =>
    paginate(paging, (limit, offset) => db.select({ row: users, _total: totalField() }).from(users).orderBy(desc(users.created_at)).limit(limit).offset(offset), (r) => toSafeUser(r.row)),
  );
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
