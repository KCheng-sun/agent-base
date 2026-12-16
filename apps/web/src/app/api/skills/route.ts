import { skillCreateSchema } from "@agent-base/core";
import { isResponse, requireUser } from "@/lib/server/auth";
import { createSkill, listSkills } from "@/lib/server/skills";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return listResponse(req, "skills", listSkills);
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const parsed = skillCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const result = await createSkill(parsed.data);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ skill: result });
}
