import { apiUser, canManage, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { requirePassword } from "@/lib/reauth";

// Nullstiller kundens konto: sletter leverandører, varer, tellinger, bestillinger, avskrivning, fakturaer,
// pakksedler, innstillinger og opplastede filer. Brukere, logo/farger, stedets side (/v/…) og personalregisteret (col «hr») beholdes.
// Krever administrator, bekreftelse og passord. Koblinger (Tripletex, Planday) slettes bare hvis kunden ber om det.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan nullstille kontoen." }, 403);
  const b = await req.json().catch(() => ({}));
  if (b?.confirm !== true) return json({ error: "Bekreft at du forstår at alt slettes." }, 400);
  const denied = await requirePassword(u, b?.password, "nullstilling av kontoen");
  if (denied) return denied;
  const orgId = u.org_id!;
  const p = await db();
  const c = await p.connect();
  try {
    await c.query("BEGIN");
    const docs = (await c.query("DELETE FROM docs WHERE org_id = $1 AND NOT (col = 'config' AND id = 'brand') AND col <> 'hr'", [orgId])).rowCount ?? 0;
    const files = (await c.query("DELETE FROM files WHERE org_id = $1 AND id <> 'brand-hero' AND id NOT LIKE 'hr-%'", [orgId])).rowCount ?? 0;
    await c.query("DELETE FROM scan_ops WHERE org_id = $1", [orgId]);
    const integ = b?.integrations === true ? (await c.query("DELETE FROM integrations WHERE org_id = $1", [orgId])).rowCount ?? 0 : 0;
    await c.query("COMMIT");
    await audit(u.email, "nullstilte kontoen", `${docs} dokumenter, ${files} filer${integ ? `, ${integ} koblinger` : ""}`, orgId);
    return json({ ok: true, docs, files, integrations: integ });
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("nullstilling", e);
    return json({ error: "Kunne ikke nullstille kontoen. Ingenting ble slettet." }, 500);
  } finally {
    c.release();
  }
}
