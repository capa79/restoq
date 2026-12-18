import { apiUser, json } from "@/lib/api-auth";
import { plandayPunch } from "@/lib/planday";

// Stemplet tid per dag fra stempelklokka i Planday (sum for alle ansatte, uten navn) for ?fra=YYYY-MM-DD&til=YYYY-MM-DD.
// state: ok | noscope (Restoq-appen mangler punchclockshift:read) | error
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const q = new URL(req.url).searchParams;
  try {
    return json(await plandayPunch(u.org_id!, q.get("fra") ?? "", q.get("til") ?? ""));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente stemplet tid fra Planday." }, 400);
  }
}
