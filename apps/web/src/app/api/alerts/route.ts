import { AlertThresholdError, alertRuleCreateSchema, createAlertRule, listAlertRules } from "@/lib/server/alerts";
import { isResponse, requireUser } from "@/lib/server/auth";
import { OutboundUrlError } from "@/lib/server/outbound";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return listResponse(req, "rules", listAlertRules);
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const parsed = alertRuleCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  try {
    return Response.json({ rule: await createAlertRule(parsed.data) }, { status: 201 });
  } catch (e) {
    if (e instanceof AlertThresholdError || e instanceof OutboundUrlError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
