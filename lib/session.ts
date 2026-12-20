import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";

export const SESSION_COOKIE = "restoq_session";
export const SESSION_DAYS = 30;

export type Role = "admin" | "owner" | "staff";
import { permsOf, type Perms } from "./perms";

export type CurrentUser = {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** Tilganger satt av kundens administrator (Restoq Se/Registrere, P/L, Bookings, Admin) */
  perms: Perms;
  /** Rå tilgangsliste (users.modules) */
  modules: string[];
  is_root: boolean;
  is_developer: boolean;
  must_change_password: boolean;
  /** Kunden brukeren jobber i (for admin: kunden som er åpnet, ellers null) */
  org_id: number | null;
  org_name: string | null;
  /** Brukeren har slått på tofaktor */
  totp: boolean;
  /** Når denne økten sist ble bekreftet med tofaktorkode (null = ikke bekreftet) */
  mfa_at: string | null;
  /** Økten kommer fra en innebygd innlogging (f.eks. «letme»): appen vises da bare med Dispo, uten Restoqs meny */
  embed: string | null;
};

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** mfa = økten er bekreftet med tofaktorkode (lib/mfa.ts) */
export async function createSession(userId: number, mfa = false, embed: string | null = null) {
  const token = randomBytes(32).toString("base64url");
  const p = await db();
  // Innebygde økter (LetME) varer kortere: LetME henter en ny innloggingsnøkkel når økten er ute
  const days = embed ? "1" : String(SESSION_DAYS);
  await p.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, mfa_at, embed) VALUES ($1, $2, now() + ($3 || ' days')::interval, CASE WHEN $4 THEN now() END, $5)`,
    [hashToken(token), userId, days, mfa, embed]
  );
  await p.query("UPDATE users SET last_login_at = now() WHERE id = $1", [userId]);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: (embed ? 1 : SESSION_DAYS) * 24 * 60 * 60,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const p = await db();
    await p.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  }
  jar.delete(SESSION_COOKIE);
}

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = await sessionToken();
  if (!token) return null;
  const p = await db();
  const { rows } = await p.query(
    `SELECT u.id, u.email, u.name, u.role, u.modules, u.is_root, u.is_developer, u.must_change_password, s.last_seen_at, s.mfa_at, s.embed, (u.totp_enabled_at IS NOT NULL) AS totp,
            COALESCE(CASE WHEN u.role = 'admin' THEN s.acting_org_id ELSE u.org_id END, NULL) AS org_id,
            o.name AS org_name
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN orgs o ON o.id = (CASE WHEN u.role = 'admin' THEN s.acting_org_id ELSE u.org_id END)
      WHERE s.token_hash = $1 AND s.expires_at > now()
        AND (u.role = 'admin' OR o.archived_at IS NULL)`,
    [hashToken(token)]
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  if (Date.now() - new Date(r.last_seen_at).getTime() > 10 * 60 * 1000) {
    p.query("UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1", [hashToken(token)]).catch(() => {});
  }
  return {
    id: Number(r.id),
    email: r.email,
    name: r.name,
    role: r.role,
    perms: permsOf(r.role, Array.isArray(r.modules) ? r.modules : []),
    modules: Array.isArray(r.modules) ? r.modules : [],
    is_root: r.is_root,
    is_developer: r.is_developer || r.role === "admin",
    must_change_password: r.must_change_password,
    org_id: r.org_id == null ? null : Number(r.org_id),
    org_name: r.org_name ?? null,
    totp: !!r.totp,
    mfa_at: r.mfa_at ? new Date(r.mfa_at).toISOString() : null,
    embed: r.embed ?? null,
  };
}

export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) redirect("/login");
  if (u.must_change_password) redirect("/bytt-passord");
  return u;
}

/** Startside etter innlogging: admin → /admin, utvikler uten kunde → /utvikler, ellers appen. */
export function homeFor(u: { role: string; is_developer?: boolean; org_id?: number | null }, next = "/app"): string {
  if (u.role === "admin" && next === "/app") return "/admin";
  if (!u.org_id && u.is_developer && next === "/app") return "/utvikler";
  return next;
}

export async function requireDeveloper(): Promise<CurrentUser> {
  const u = await requireUser();
  if (!u.is_developer) redirect("/app");
  return u;
}

export async function requireAdmin(): Promise<CurrentUser> {
  const u = await requireUser();
  if (u.role !== "admin") redirect("/app");
  return u;
}

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "ukjent").trim();
}

export function safeNext(next: string | null | undefined, fallback = "/app"): string {
  if (!next || !next.startsWith("/")) return fallback;
  // Nettlesere fjerner tabulator og linjeskift i adresser og leser \ som /, så «/\t/evil.no» blir «//evil.no».
  // Godta derfor ingen kontrolltegn, mellomrom eller \, og ikke // først.
  if (/[\u0000-\u001f\u007f\s\\]/.test(next) || next.startsWith("//") || /^\/[^/]*:/.test(next)) return fallback;
  return next;
}

/** Sjekker at et skjema/API-kall kommer fra vår egen side (vern mot CSRF) */
export async function sameOrigin(req: Request): Promise<boolean> {
  const origin = req.headers.get("origin");
  if (!origin) return req.method === "GET";
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
