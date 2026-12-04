import { apiUser, json } from "@/lib/api-auth";
import { canUseEasytable } from "@/lib/modules";
import { easytableDay } from "@/lib/easytable";

// Bookinglisten for én dag (?d=YYYY-MM-DD), hentet direkte fra Easytable. ?ny=1 henter på nytt.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!(await canUseEasytable(u))) return json({ error: "Du har ikke tilgang til Easytable." }, 403);
  const q = new URL(req.url).searchParams;
  try {
    const list = await easytableDay(u.org_id!, q.get("d") ?? "", q.get("ny") === "1");
    return json({ date: q.get("d"), bookings: list, fetchedAt: new Date().toISOString() });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente fra Easytable." }, 400);
  }
}
