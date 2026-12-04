import { audit, db } from "@/lib/db";
import { apiUser, ID_RE, json } from "@/lib/api-auth";

/**
 * Ta en vare ut av sortimentet (eller inn igjen). Brukes fra varetellingen av ansatte med Restoq «Registrere» –
 * derfor et eget, smalt API i stedet for å gi dem skrivetilgang til hele vareoppsettet (som bare administrator har).
 * Varen slettes ikke: den skjules fra telling og bestilling, mens tidligere tellinger, fakturaer og P/L beholdes.
 */
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (u.perms.restoq !== "write") return json({ error: "Du har ikke tilgang til å endre varene." }, 403);
  const b = await req.json().catch(() => ({}));
  const id = String(b.id ?? "");
  const out = b.out !== false;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig vare." }, 400);

  const p = await db();
  const c = await p.connect();
  try {
    await c.query("BEGIN");
    const row = (await c.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'items' FOR UPDATE", [u.org_id])).rows[0];
    const cfg = (row?.data && typeof row.data === "object" ? row.data : {}) as { ov?: Record<string, Record<string, unknown>> };
    cfg.ov = cfg.ov && typeof cfg.ov === "object" ? cfg.ov : {};
    const o = { ...(cfg.ov[id] ?? {}) };
    if (o.removed) { await c.query("ROLLBACK"); return json({ error: "Varen er slettet." }, 404); }
    if (out) {
      if (!o.discontinued) o.activeBefore = o.active === undefined ? null : o.active;
      o.discontinued = true;
      o.discontinuedAt = new Date().toISOString();
      o.discontinuedBy = u.name || u.email;
      o.active = false; // ingen bestillingsforslag
    } else {
      // Tilbake i sortimentet: «aktiv i planlegging» settes tilbake til det den var før
      if ("activeBefore" in o) { if (o.activeBefore === null) delete o.active; else o.active = o.activeBefore; }
      delete o.discontinued; delete o.discontinuedAt; delete o.discontinuedBy; delete o.activeBefore;
    }
    cfg.ov[id] = o;
    await c.query(
      `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'config', 'items', $2, $3, now())
       ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [u.org_id, JSON.stringify(cfg), u.id]
    );
    await c.query("COMMIT");
    await audit(u.email, out ? "tok vare ut av sortimentet" : "tok vare inn i sortimentet igjen", id, u.org_id);
    return json({ ok: true, items: cfg });
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
