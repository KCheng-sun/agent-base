import { listAlertEvents } from "@/lib/server/alerts";
import { isResponse, requireUser } from "@/lib/server/auth";
import { listResponse } from "@/lib/server/paging";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (isResponse(user)) return user;
  return listResponse(req, "events", listAlertEvents);
}
