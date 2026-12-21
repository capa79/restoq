import { apiUser, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { getKatria, katriaAutoSync, syncKatria } from "@/lib/katria";
import { topUpDemoSeries } from "@/lib/demo";

export const maxDuration = 180;

// Kassetall fra Katria: GET for administrator og P/L-brukere; POST (hent nå) bare administrator.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!u.org_id || !(u.perms.admin || u.perms.pl)) return json({ error: "Ingen tilgang." }, 403);
  await topUpDemoSeries(u.org_id).catch(() => {}); // demokunden: fiktive tall fram til i dag
  const doc = await getKatria(u.org_id);
  // Den planlagte hentingen (GitHub Actions) går ikke alltid som planlagt. Er tallene gamle når noen åpner appen,
  // hentes de i bakgrunnen; appen spør igjen litt senere. Bare når Katria-innloggingen finnes i hvelvet.
  let syncing = false;
  const hasLogin = (await (await db()).query("SELECT 1 FROM docs WHERE org_id = $1 AND col = 'vault' AND data->>'kind' = 'katria' LIMIT 1", [u.org_id])).rowCount;
  if (hasLogin) syncing = katriaAutoSync(u.org_id, doc);
  return json({ ...doc, syncing });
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
