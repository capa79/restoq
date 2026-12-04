import { easytableEnabled } from "@/lib/modules";
import { accessFromRole } from "@/lib/session";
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

/** Endre rolle: administrator (owner) eller ansatt (staff). Kunden må alltid ha minst én administrator. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan endre roller." }, 403);
  const id = Number((await ctx.params).id);
  const b = await req.json().catch(() => ({}));
  // Tilgang til tilleggsmodulen Easytable for én ansatt (uten å endre rollen)
  if (b.role === undefined && typeof b.easytable === "boolean") {
    if (!(await easytableEnabled(u.org_id!))) return json({ error: "Easytable er ikke slått på for dere." }, 400);
    const p0 = await db();
    const t0 = (await p0.query("SELECT email FROM users WHERE id = $1 AND org_id = $2 AND NOT is_root", [id, u.org_id])).rows[0];
    if (!t0) return json({ error: "Fant ikke brukeren." }, 404);
    await p0.query(
      b.easytable
        ? "UPDATE users SET modules = array_append(array_remove(modules, 'easytable'), 'easytable') WHERE id = $1"
        : "UPDATE users SET modules = array_remove(modules, 'easytable') WHERE id = $1",
      [id]
    );
    await audit(u.email, b.easytable ? "ga tilgang til Easytable" : "fjernet tilgang til Easytable", t0.email, u.org_id);
    return json({ ok: true });
  }
  const role = b.role === "owner" ? "owner" : b.role === "staff" || b.role === "pl" || b.role === "telling" ? "staff" : null;
  const access = role === "staff" ? accessFromRole(b.role) : "all";
  if (!role) return json({ error: "Ugyldig rolle." }, 400);
  const p = await db();
  const t = (await p.query("SELECT email, role FROM users WHERE id = $1 AND org_id = $2 AND role IN ('owner','staff') AND NOT is_root", [id, u.org_id])).rows[0];
  if (!t) return json({ error: "Fant ikke brukeren." }, 404);
  if (t.role === "owner" && role === "staff") {
    const n = Number((await p.query("SELECT count(*) FROM users WHERE org_id = $1 AND role = 'owner'", [u.org_id])).rows[0].count);
    if (n <= 1) return json({ error: "Det må alltid være minst én administrator." }, 400);
  }
  await p.query("UPDATE users SET role = $2, access = $3 WHERE id = $1", [id, role, access]);
  await p.query("DELETE FROM sessions WHERE user_id = $1 AND user_id <> $2", [id, u.id]); // ny rolle gjelder fra neste innlogging
  await audit(u.email, role === "owner" ? "gjorde til administrator" : access === "pl" ? "ga bare P/L-tilgang" : access === "telling" ? "ga bare tilgang til varetelling" : "endret til ansatt", t.email, u.org_id);
  return json({ ok: true });
}
