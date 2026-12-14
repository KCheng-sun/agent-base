import { isResponse, requireUser } from "@/lib/server/auth";
import { deleteAttachment, getAttachment } from "@/lib/server/skills";

type Ctx = { params: Promise<{ id: string; attId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id, attId } = await ctx.params;
  const attachment = await getAttachment(attId, id);
  if (!attachment) return Response.json({ error: "附件不存在" }, { status: 404 });
  const inline = new URL(req.url).searchParams.get("inline") === "1";
  return new Response(new Uint8Array(attachment.data), {
    headers: {
      "content-type": inline && attachment.contentType === "application/octet-stream" ? "text/plain; charset=utf-8" : attachment.contentType,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
    },
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { id, attId } = await ctx.params;
  const ok = await deleteAttachment(attId, id);
  return ok ? Response.json({ ok: true }) : Response.json({ error: "附件不存在" }, { status: 404 });
}
