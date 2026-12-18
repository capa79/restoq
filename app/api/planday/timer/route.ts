import { apiUser, json } from "@/lib/api-auth";
import { plandayHours } from "@/lib/planday";

// Planlagte timer per dag fra Planday (sum for alle ansatte, uten navn) for ?fra=YYYY-MM-DD&til=YYYY-MM-DD (høyst 800 dager).
// Lagres per dag så lange perioder går fort etter første gang.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const q = new URL(req.url).searchParams;
  try {
    return json(await plandayHours(u.org_id!, q.get("fra") ?? "", q.get("til") ?? ""));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente timene fra Planday." }, 400);
  }
}
