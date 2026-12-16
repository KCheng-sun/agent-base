import { isResponse, requireUser } from "@/lib/server/auth";
import { createDataset, datasetCreateSchema, listDatasets } from "@/lib/server/datasets";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return listResponse(req, "datasets", listDatasets);
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  const parsed = datasetCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "参数不合法", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  return Response.json({ dataset: await createDataset(parsed.data) }, { status: 201 });
}
