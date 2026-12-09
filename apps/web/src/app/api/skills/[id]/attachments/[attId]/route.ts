import { isResponse, requireUser } from "@/lib/server/auth";
import { getAttachment } from "@/lib/server/skills";

type Ctx = { params: Promise<{ id: string; attId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const { attId } = await ctx.params;
  const attachment = await getAttachment(attId);
  if (!attachment) return Response.json({ error: "附件不存在" }, { status: 404 });
  return new Response(new Uint8Array(attachment.data), {
    headers: {
      "content-type": attachment.contentType,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
    },
  });
}
