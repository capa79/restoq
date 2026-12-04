import { parsePerms, permsLabel, permsOf, storePerms } from "@/lib/perms";
import { audit, db } from "@/lib/db";
import { apiUser, canManage, json } from "@/lib/api-auth";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare leder kan fjerne brukere." }, 403);
  const id = Number((await ctx.params).id);
  if (id === u.id) return json({ error: "Du kan ikke fjerne deg selv." }, 400);
  const p = await db();
  const t = (await p.query("SELECT email, role FROM users WHERE id = $1 AND org_id = $2 AND role IN ('owner','staff') AND NOT is_root", [id, u.org_id])).rows[0];
  if (!t) return json({ error: "Fant ikke brukeren." }, 404);
  if (t.role === "owner") {
    const n = Number((await p.query("SELECT count(*) FROM users WHERE org_id = $1 AND role = 'owner'", [u.org_id])).rows[0].count);
    if (n <= 1) return json({ error: "Det må alltid være minst én leder." }, 400);
  }
  await p.query("DELETE FROM users WHERE id = $1", [id]);
  await audit(u.email, "fjernet bruker", t.email, u.org_id);
  return json({ ok: true });
}

/**
 * Endre tilganger fra tilgangstabellen: { perms: { restoq: "none"|"read"|"write", pl, bookings, admin } }.
 * Gjelder med en gang (tilgangene leses ved hver forespørsel). Kunden må alltid ha minst én administrator.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan endre tilganger." }, 403);
  const id = Number((await ctx.params).id);
  const b = await req.json().catch(() => ({}));
  if (!b.perms || typeof b.perms !== "object") return json({ error: "Mangler tilganger." }, 400);
  const perms = parsePerms(b.perms);
  const p = await db();
  const t = (await p.query("SELECT email, role, modules FROM users WHERE id = $1 AND org_id = $2 AND role IN ('owner','staff') AND NOT is_root", [id, u.org_id])).rows[0];
  if (!t) return json({ error: "Fant ikke brukeren." }, 404);
  if (t.role === "owner" && !perms.admin) {
    const n = Number((await p.query("SELECT count(*) FROM users WHERE org_id = $1 AND role = 'owner'", [u.org_id])).rows[0].count);
    if (n <= 1) return json({ error: "Det må alltid være minst én administrator." }, 400);
  }
  const before = permsLabel(permsOf(t.role, t.modules));
  const st = storePerms(perms);
  await p.query("UPDATE users SET role = $2, modules = $3, access = 'all' WHERE id = $1", [id, st.role, st.modules]);
  await audit(u.email, "endret tilganger", `${t.email}: ${before} → ${permsLabel(perms)}`, u.org_id);
  return json({ ok: true, perms: permsOf(st.role, st.modules) });
}
