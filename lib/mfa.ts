// Tofaktorinnlogging (TOTP med autentiseringsapp). Kreves for brukere med tilgang til personalregisteret
// (Personal → Kontroll, Ansatte, Kontraktsautomat), fordi det inneholder lønn, kontonummer og sykefravær
// (GDPR art. 32: sikkerhet tilpasset risikoen). Andre brukere kan slå det på frivillig.
//
// Flyt: har brukeren tofaktor, spør innloggingen (passord eller Google) etter kode før økten lages (/login/kode).
// Økten merkes da med mfa_at. Personal krever at økten er bekreftet de siste HR_MFA_HOURS timene; ellers ber appen
// om kode (eller om oppsett, hvis brukeren ikke har tofaktor ennå).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { decrypt, encrypt } from "./crypto";
import { db } from "./db";
import { hashToken, sessionToken } from "./session";
import { newRecoveryCodes, newTotpSecret, verifyTotp } from "./totp";

export const MFA_COOKIE = "restoq_mfa";
/** Hvor lenge en kodebekreftelse gjelder for Personal før appen spør igjen */
export const HR_MFA_HOURS = 12;
const CHALLENGE_MIN = 5;
const MAX_ATTEMPTS = 5;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const normRecovery = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function userTotp(userId: number) {
  const r = (await (await db()).query("SELECT totp_secret, totp_enabled_at, totp_last_step, totp_recovery FROM users WHERE id = $1", [userId])).rows[0];
  return {
    enabled: !!r?.totp_enabled_at,
    secret: r?.totp_secret ? decrypt(r.totp_secret) : null,
    lastStep: r?.totp_last_step == null ? null : Number(r.totp_last_step),
    recovery: (r?.totp_recovery ?? []) as string[],
  };
}

/** Sjekker en kode (6 sifre fra appen, eller en reservekode). Brukte koder kan ikke brukes igjen. */
export async function checkCode(userId: number, code: string): Promise<"totp" | "reserve" | null> {
  const t = await userTotp(userId);
  if (!t.enabled || !t.secret) return null;
  const p = await db();
  const digits = code.replace(/\s/g, "");
  if (/^\d{6}$/.test(digits)) {
    const step = verifyTotp(t.secret, digits, t.lastStep);
    if (step == null) return null;
    // Bare én bruk per kode: oppdateres bare hvis ingen andre forespørsler brukte steget i mellomtiden
    const u = await p.query("UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)", [userId, step]);
    return u.rowCount ? "totp" : null;
  }
  const h = sha(normRecovery(code));
  const hit = t.recovery.find((x) => x.length === h.length && timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  if (!hit) return null;
  const u = await p.query("UPDATE users SET totp_recovery = array_remove(totp_recovery, $2) WHERE id = $1 AND $2 = ANY(totp_recovery)", [userId, hit]);
  return u.rowCount ? "reserve" : null;
}

/** Starter oppsett: lagrer en ny (ikke aktivert) hemmelighet og gir den tilbake for QR-koden */
export async function beginSetup(userId: number) {
  const secret = newTotpSecret();
  await (await db()).query("UPDATE users SET totp_secret = $2 WHERE id = $1 AND totp_enabled_at IS NULL", [userId, encrypt(secret)]);
  return secret;
}

/** Fullfører oppsett når koden fra appen stemmer. Gir reservekodene (vises bare én gang). */
export async function finishSetup(userId: number, code: string): Promise<string[] | null> {
  const p = await db();
  const r = (await p.query("SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1", [userId])).rows[0];
  if (!r?.totp_secret || r.totp_enabled_at) return null;
  const step = verifyTotp(decrypt(r.totp_secret), code, null);
  if (step == null) return null;
  const codes = newRecoveryCodes();
  await p.query("UPDATE users SET totp_enabled_at = now(), totp_last_step = $2, totp_recovery = $3 WHERE id = $1", [userId, step, codes.map((c) => sha(normRecovery(c)))]);
  return codes;
}

export async function newRecovery(userId: number) {
  const codes = newRecoveryCodes();
  await (await db()).query("UPDATE users SET totp_recovery = $2 WHERE id = $1", [userId, codes.map((c) => sha(normRecovery(c)))]);
  return codes;
}

/** Fjerner tofaktor (brukeren selv når det ikke kreves, eller kundens administrator / Restoq-admin ved tapt telefon) */
export async function resetTotp(userId: number) {
  const p = await db();
  await p.query("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery = '{}' WHERE id = $1", [userId]);
  await p.query("UPDATE sessions SET mfa_at = NULL WHERE user_id = $1", [userId]);
  await p.query("DELETE FROM mfa_challenges WHERE user_id = $1", [userId]);
}

/** Merker økten som bekreftet med tofaktor */
export async function markSessionMfa() {
  const t = await sessionToken();
  if (t) await (await db()).query("UPDATE sessions SET mfa_at = now() WHERE token_hash = $1", [hashToken(t)]);
}

export async function needsLoginCode(userId: number) {
  return !!(await (await db()).query("SELECT 1 FROM users WHERE id = $1 AND totp_enabled_at IS NOT NULL", [userId])).rowCount;
}

/** Påbegynt innlogging som venter på kode. Setter informasjonskapsel; kalleren sender brukeren til /login/kode. */
export async function startChallenge(userId: number, next: string, method: "passord" | "google") {
  const token = randomBytes(32).toString("base64url");
  const p = await db();
  await p.query("DELETE FROM mfa_challenges WHERE expires_at < now() OR user_id = $1", [userId]);
  await p.query(`INSERT INTO mfa_challenges (token_hash, user_id, next, method, expires_at) VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval)`, [hashToken(token), userId, next, method, String(CHALLENGE_MIN)]);
  return token;
}
export const challengeCookie = (token: string) => ({ name: MFA_COOKIE, value: token, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: CHALLENGE_MIN * 60 });

export async function currentChallenge() {
  const t = (await cookies()).get(MFA_COOKIE)?.value;
  if (!t) return null;
  const r = (await (await db()).query(
    "SELECT c.token_hash, c.user_id, c.next, c.method, c.attempts, u.email FROM mfa_challenges c JOIN users u ON u.id = c.user_id WHERE c.token_hash = $1 AND c.expires_at > now()",
    [hashToken(t)]
  )).rows[0];
  return r ? { hash: r.token_hash as string, userId: Number(r.user_id), next: r.next as string, method: r.method as string, attempts: Number(r.attempts), email: r.email as string } : null;
}
/** Teller feil kode; etter MAX_ATTEMPTS må brukeren logge inn på nytt */
export async function failChallenge(hash: string) {
  const r = (await (await db()).query("UPDATE mfa_challenges SET attempts = attempts + 1 WHERE token_hash = $1 RETURNING attempts", [hash])).rows[0];
  if (!r || Number(r.attempts) >= MAX_ATTEMPTS) { await (await db()).query("DELETE FROM mfa_challenges WHERE token_hash = $1", [hash]); return true; }
  return false;
}
export async function endChallenge(hash: string) {
  await (await db()).query("DELETE FROM mfa_challenges WHERE token_hash = $1", [hash]);
  (await cookies()).delete(MFA_COOKIE);
}

/** Status for Personal: ok, «verify» (har tofaktor, men økten må bekreftes) eller «setup» (må sette opp) */
export function hrMfaState(u: { totp: boolean; mfa_at: string | null }): "ok" | "verify" | "setup" {
  if (!u.totp) return "setup";
  if (!u.mfa_at || Date.now() - new Date(u.mfa_at).getTime() > HR_MFA_HOURS * 3600 * 1000) return "verify";
  return "ok";
}
