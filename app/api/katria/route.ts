import { apiUser, json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getKatria, syncKatria } from "@/lib/katria";

export const maxDuration = 180;

// Kassetall fra Katria: GET for administrator og P/L-brukere; POST (hent nå) bare administrator.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!u.org_id || !(u.perms.admin || u.perms.pl)) return json({ error: "Ingen tilgang." }, 403);
  return json(await getKatria(u.org_id));
}
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!u.org_id || !u.perms.admin) return json({ error: "Bare administrator kan hente fra Katria." }, 403);
  try {
    const r = await syncKatria(u.org_id);
    await audit(u.email, "hentet tall fra Katria", r.days.map((d) => d.date).join(", "), u.org_id);
    return json({ ok: true, ...r, doc: await getKatria(u.org_id) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Hentingen fra Katria feilet." }, 502);
  }
}
