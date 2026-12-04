import { apiUser, json } from "@/lib/api-auth";
import { canUseEasytable } from "@/lib/modules";
import { easytableRange, lastShape } from "@/lib/easytable";

// Bookinglisten for én dag (?d=YYYY-MM-DD) eller en periode (?fra=…&til=…), hentet direkte fra Easytable. ?ny=1 henter på nytt.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!(await canUseEasytable(u))) return json({ error: "Du har ikke tilgang til Easytable." }, 403);
  const q = new URL(req.url).searchParams;
  try {
    const from = q.get("fra") ?? q.get("d") ?? "", to = q.get("til") ?? q.get("d") ?? "";
    const list = await easytableRange(u.org_id!, from, to, q.get("ny") === "1");
    // Administrator får se formen på Easytables svar (antall, datoformat, statuskoder – ingen navn) til feilsøking
    const shape = u.perms.admin ? lastShape.get(u.org_id!) ?? null : null;
    return json({ from, to, bookings: list, fetchedAt: new Date().toISOString(), ...(shape ? { shape } : {}) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente fra Easytable." }, 400);
  }
}
