import { db } from "@/lib/db";
import { apiUser, canManage, json } from "@/lib/api-auth";
import { EMAIL_RE, inviteUser } from "@/lib/users";
import { parsePerms, permsOf } from "@/lib/perms";

export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan se brukerne." }, 403);
  const p = await db();
  const { rows } = await p.query(
    "SELECT id, email, name, role, modules, must_change_password, last_login_at, (google_sub IS NOT NULL) AS google, (totp_enabled_at IS NOT NULL) AS totp FROM users WHERE org_id = $1 ORDER BY role, name, email",
    [u.org_id]
  );
  return json({ users: rows.map((r) => ({ id: Number(r.id), email: r.email, name: r.name, role: r.role, perms: permsOf(r.role, r.modules), must_change_password: r.must_change_password, last_login_at: r.last_login_at, google: r.google, totp: r.totp, me: Number(r.id) === u.id })) });
}

/** Legg til bruker med tilganger fra tilgangstabellen. «Send midlertidig» (uten perms) gir bare nytt passord. */
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan legge til brukere." }, 403);
  const b = await req.json().catch(() => ({}));
  const email = String(b.email ?? "").trim().toLowerCase();
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!EMAIL_RE.test(email)) return json({ error: "Skriv inn en gyldig e-postadresse." }, 400);
  try {
    const r = await inviteUser({ orgId: u.org_id!, email, name, perms: b.perms ? parsePerms(b.perms) : undefined, by: u.email, orgName: u.org_name ?? "" });
    return json({ ok: true, ...r });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke legge til brukeren." }, 400);
  }
}
