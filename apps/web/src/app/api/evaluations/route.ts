import { isResponse, requireUser } from "@/lib/server/auth";
import { createEvaluation, evaluationCreateSchema, listEvaluations } from "@/lib/server/evaluations";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return listResponse(req, "evaluations", listEvaluations);
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const parsed = evaluationCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  try {
    return Response.json({ evaluation: await createEvaluation(parsed.data) }, { status: 201 });
  } catch (e) {
    if (e instanceof Error && /在线评审/.test(e.message)) return Response.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
