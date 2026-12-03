// Deling av P/L med ansatte via e-post. Mottakeren får en personlig lenke med lesetilgang til kundens resultatregnskap
// (samme oppstilling som utskriftssiden). Lenken gir ingen innlogging og ingen tilgang til bestilling, lager eller resten av appen.
// Bare hashen av lenken lagres; lenken kan stoppes når som helst og utløper av seg selv.
import { createHash, randomBytes } from "node:crypto";
import { audit, db } from "../db";
import { appUrl, mailEnabled, sendMail } from "../mail";
import { EMAIL_RE } from "../users";

export const SHARE_DAYS = [30, 90, 365] as const;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export const shareUrl = (token: string) => `${appUrl()}/pl-delt/${token}`;

export type PlShare = { id: number; email: string; name: string; createdBy: string; createdAt: string; expiresAt: string; lastViewAt: string | null; views: number; active: boolean };

export async function listShares(orgId: number): Promise<PlShare[]> {
  const { rows } = await (await db()).query(
    "SELECT id, email, name, created_by, created_at, expires_at, last_view_at, views, revoked_at FROM pl_shares WHERE org_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC",
    [orgId],
  );
  return rows.map((r) => ({ id: Number(r.id), email: r.email, name: r.name, createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, lastViewAt: r.last_view_at, views: Number(r.views), active: new Date(r.expires_at) > new Date() }));
}

/** Oppretter en lenke per mottaker og sender den på e-post. Eldre aktive lenker til samme adresse stoppes. */
export async function createShares(opts: { orgId: number; orgName: string; by: string; byName: string; recipients: { email: string; name: string }[]; days: number; message: string }) {
  const p = await db();
  const days = (SHARE_DAYS as readonly number[]).includes(opts.days) ? opts.days : 90;
  const out: { email: string; emailed: boolean; url: string | null }[] = [];
  for (const r of opts.recipients) {
    const email = r.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) continue;
    const token = randomBytes(24).toString("base64url");
    await p.query("UPDATE pl_shares SET revoked_at = now() WHERE org_id = $1 AND lower(email) = $2 AND revoked_at IS NULL", [opts.orgId, email]);
    await p.query(
      `INSERT INTO pl_shares (org_id, email, name, token_hash, created_by, expires_at) VALUES ($1, $2, $3, $4, $5, now() + ($6 || ' days')::interval)`,
      [opts.orgId, email, r.name.slice(0, 80), hash(token), opts.by, String(days)],
    );
    const url = shareUrl(token);
    const emailed = await sendMail(
      email,
      `Resultatregnskap for ${opts.orgName}`,
      `Hei${r.name ? " " + r.name : ""}!\n\n${opts.byName} har delt resultatregnskapet (P/L) for ${opts.orgName} med deg i Restoq.${opts.message ? `\n\n«${opts.message}»` : ""}\n\nÅpne det her: ${url}\n\nLenken er personlig og gir bare lesetilgang til resultatregnskapet. Den gjelder i ${days} dager. Ikke send den videre.\n\nHilsen Restoq`,
    );
    out.push({ email, emailed, url: emailed ? null : url });
  }
  await audit(opts.by, "delte P/L", out.map((o) => o.email).join(", "), opts.orgId);
  return { sent: out, mail: mailEnabled() };
}

export async function revokeShare(orgId: number, id: number, by: string) {
  const r = await (await db()).query("UPDATE pl_shares SET revoked_at = now() WHERE org_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING email", [orgId, id]);
  if (r.rows[0]) await audit(by, "stoppet deling av P/L", r.rows[0].email, orgId);
  return !!r.rows[0];
}

/** Gyldig lenke → kunde og mottaker. Teller visningen. */
export async function resolveShare(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const r = (await (await db()).query(
    `UPDATE pl_shares s SET views = views + 1, last_view_at = now() FROM orgs o
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND o.id = s.org_id
     RETURNING s.org_id, s.email, s.name, s.created_by, o.name AS org_name, o.modules, o.archived_at`,
    [hash(token)],
  )).rows[0];
  if (!r || r.modules?.pl === false || r.archived_at) return null; // modulen er slått av, eller kunden er arkivert
  return { orgId: Number(r.org_id), orgName: r.org_name as string, email: r.email as string, name: r.name as string, sharedBy: r.created_by as string };
}
