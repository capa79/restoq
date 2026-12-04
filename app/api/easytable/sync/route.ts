import { apiUser, json } from "@/lib/api-auth";
import { canUseEasytable } from "@/lib/modules";
import { easytableStatus, syncEasytable } from "@/lib/easytable";

// Hent bookinger fra Easytable nå (ellers skjer det automatisk hver time via /api/cron?bare=easytable)
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!(await canUseEasytable(u))) return json({ error: "Du har ikke tilgang til Easytable." }, 403);
  try {
    await syncEasytable(u.org_id!);
    return json(await easytableStatus(u.org_id!));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente fra Easytable." }, 400);
  }
}
