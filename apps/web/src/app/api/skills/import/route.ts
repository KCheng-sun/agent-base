import { isResponse, requireUser } from "@/lib/server/auth";
import { importSkillZip } from "@/lib/server/skills";

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "缺少 file 字段" }, { status: 400 });
  const explicitName = (form!.get("name") as string | null)?.trim() || undefined;
  const result = await importSkillZip(new Uint8Array(await file.arrayBuffer()), file.name, explicitName);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.error.includes("已存在") ? 409 : 400 });
  return Response.json({ skill: result.skill });
}
