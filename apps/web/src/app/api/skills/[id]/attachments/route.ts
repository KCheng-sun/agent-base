import { isResponse, requireUser } from "@/lib/server/auth";
import { addAttachment } from "@/lib/server/skills";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id } = await ctx.params;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return Response.json({ error: "缺少文件（字段名 file）" }, { status: 400 });
  }
  const result = await addAttachment(id, {
    name: file.name,
    type: file.type || "application/octet-stream",
    data: Buffer.from(await file.arrayBuffer()),
  });
  if (result === undefined) return Response.json({ error: "skill 不存在" }, { status: 404 });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ attachment: result });
}
