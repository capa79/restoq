import { apiUser, json } from "@/lib/api-auth";
import { plandayShifts } from "@/lib/planday";

// Staff: planlagte vakter fra Planday for perioden ?fra=YYYY-MM-DD&til=YYYY-MM-DD (lagres ikke)
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!u.org_id || !(u.perms.admin || u.perms.staff)) return json({ error: "Du har ikke tilgang til Personal." }, 403);
  const q = new URL(req.url).searchParams;
  try {
    return json(await plandayShifts(u.org_id, q.get("fra") ?? "", q.get("til") ?? ""));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente vaktplanen fra Planday." }, 400);
  }
}
