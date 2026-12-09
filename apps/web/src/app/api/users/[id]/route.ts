import { eq } from "drizzle-orm";
import { users } from "@agent-base/db/schema";
import { isResponse, requireAdmin } from "@/lib/server/auth";
import { db } from "@/lib/server/db";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin(req);
  if (isResponse(admin)) return admin;
  const { id } = await ctx.params;
  if (id === admin.id) return Response.json({ error: "不能删除自己" }, { status: 400 });
  const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
  if (!deleted.length) return Response.json({ error: "用户不存在" }, { status: 404 });
  return Response.json({ ok: true });
}
