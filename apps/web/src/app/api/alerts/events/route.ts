import { listAlertEvents } from "@/lib/server/alerts";
import { isResponse, requireUser } from "@/lib/server/auth";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return Response.json({ events: await listAlertEvents() });
}
