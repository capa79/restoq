// LetME Dispo: Restoqs Dispo-modul vist innebygd i LetME Plan (iframe på dispo.letme-app.com).
// LetME logger brukeren inn med en signert JWT (ES256 eller RS256) som lever i 60 sekunder og bare kan brukes én gang.
// Restoq har bare LetMEs offentlige nøkkel (JWKS), så Restoq kan sjekke nøkler, men aldri lage dem.
// Første innlogging oppretter kunden (stedet) og brukeren; rollen fra LetME gjelder ved hver innlogging.
// Spesifikasjon: «LetME Dispo – embedding guide for LetME and Restoq».
import { createHash, createPublicKey, verify as verifySig, type KeyObject } from "node:crypto";
import { audit, db } from "./db";
import { putDoc } from "./invoices";
import { uniqueSlug } from "./brand";
import { presetPerms, storePerms } from "./perms";

const env = (k: string, d = "") => (process.env[k] ?? d).trim();
const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

/** Innstillinger fra miljøvariabler (Render). Uten JWKS er LetME-innlogging slått av. */
export function letmeConfig() {
  return {
    jwksUrl: env("LETME_JWKS_URL"),
    /** JWKS som JSON direkte i miljøvariabelen (test, eller når LetME sender nøkkelen i stedet for en adresse) */
    jwksInline: env("LETME_JWKS"),
    issuer: env("LETME_ISSUER", "letme"),
    audience: env("LETME_AUDIENCE", "restoq-dispo"),
    /** Sidene som får vise Dispo i en ramme (frame-ancestors) og som får meldinger fra rammen */
    parents: list(env("LETME_PARENT_ORIGINS", "https://app.letme-app.com")),
    /** LetMEs underdomener som peker til Restoq */
    hosts: list(env("LETME_EMBED_HOSTS", "dispo.letme-app.com,dispo-test.letme-app.com")).map((h) => h.toLowerCase()),
    /** Av-bryter for hele LetME-innloggingen (LETME_DISABLED=1) */
    disabled: env("LETME_DISABLED") === "1",
  };
}
export const letmeEnabled = () => {
  const c = letmeConfig();
  return !c.disabled && !!(c.jwksUrl || c.jwksInline);
};
export const isLetmeHost = (host: string | null | undefined) => !!host && letmeConfig().hosts.includes(host.toLowerCase().split(":")[0]);

/** Sidene i Dispo som LetME kan åpne direkte (page i nøkkelen og letme:navigate) → visningene i appen */
export const LETME_PAGES: Record<string, string> = {
  overview: "dispo", orders: "bestill", receiving: "mottak", count: "telling", waste: "svinn", invoices: "faktura", suppliers: "leverandorer", items: "varer",
};

// ---------- nøkler ----------
type Jwk = import("node:crypto").JsonWebKeyInput["key"] & { kid?: string; kty?: string; alg?: string; use?: string };
let cache: { at: number; keys: Jwk[] } | null = null;

async function loadKeys(force = false): Promise<Jwk[]> {
  const c = letmeConfig();
  if (c.jwksInline) {
    const j = JSON.parse(c.jwksInline);
    return (Array.isArray(j?.keys) ? j.keys : [j]) as Jwk[];
  }
  if (!force && cache && Date.now() - cache.at < 10 * 60_000) return cache.keys;
  const res = await fetch(c.jwksUrl, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new LetmeError("jwks", `Fikk ikke hentet LetMEs nøkler (HTTP ${res.status}).`);
  const j = await res.json();
  const keys = (Array.isArray(j?.keys) ? j.keys : []) as Jwk[];
  cache = { at: Date.now(), keys };
  return keys;
}

export class LetmeError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const b64 = (s: string) => Buffer.from(s, "base64url");
const json = (s: string) => JSON.parse(b64(s).toString("utf8"));

export type LetmeClaims = {
  sub: string; jti: string; iat: number; exp: number;
  venue: { id: string; name: string; orgnr: string };
  user: { email: string; name: string; role: "admin" | "manager" | "staff" };
  locale: "nb" | "en";
  page: string | null;
};

/** Sjekker signatur, utsteder, mottaker, tid og engangsbruk. Kaster LetmeError med kode ved feil. */
export async function verifyLetmeToken(token: string): Promise<LetmeClaims> {
  const c = letmeConfig();
  if (!letmeEnabled()) throw new LetmeError("disabled", "LetME-innlogging er ikke slått på.");
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || token.length > 8000) throw new LetmeError("malformed", "Ugyldig nøkkel.");
  let header: { alg?: string; kid?: string; typ?: string }, payload: Record<string, unknown>;
  try { header = json(parts[0]); payload = json(parts[1]); } catch { throw new LetmeError("malformed", "Ugyldig nøkkel."); }
  const alg = header.alg;
  if (alg !== "ES256" && alg !== "RS256") throw new LetmeError("alg", "Nøkkelen er signert med en algoritme Restoq ikke godtar.");

  const pick = (keys: Jwk[]) => keys.find((k) => (header.kid ? k.kid === header.kid : true) && (alg === "ES256" ? k.kty === "EC" : k.kty === "RSA") && (!k.use || k.use === "sig"));
  let jwk = pick(await loadKeys());
  if (!jwk && !c.jwksInline) jwk = pick(await loadKeys(true)); // ny nøkkel hos LetME: hent på nytt én gang
  if (!jwk) throw new LetmeError("kid", "Fant ikke LetME-nøkkelen nøkkelen er signert med.");
  let key: KeyObject;
  try { key = createPublicKey({ key: jwk, format: "jwk" }); } catch { throw new LetmeError("jwks", "LetMEs offentlige nøkkel kunne ikke leses."); }
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const ok = alg === "ES256"
    ? verifySig("sha256", data, { key, dsaEncoding: "ieee-p1363" }, b64(parts[2]))
    : verifySig("sha256", data, key, b64(parts[2]));
  if (!ok) throw new LetmeError("signature", "Signaturen stemmer ikke.");

  const now = Math.floor(Date.now() / 1000), skew = 30;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  const iat = num(payload.iat), exp = num(payload.exp);
  if (payload.iss !== c.issuer) throw new LetmeError("iss", "Feil utsteder.");
  const aud = payload.aud;
  if (!(aud === c.audience || (Array.isArray(aud) && aud.includes(c.audience)))) throw new LetmeError("aud", "Nøkkelen er ikke ment for Restoq.");
  if (!(exp > now - skew)) throw new LetmeError("expired", "Nøkkelen er utløpt.");
  if (!(iat <= now + skew) || exp - iat > 300) throw new LetmeError("iat", "Nøkkelen har ugyldig tid.");
  if (typeof payload.nbf === "number" && payload.nbf > now + skew) throw new LetmeError("nbf", "Nøkkelen gjelder ikke ennå.");

  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const sub = str(payload.sub, 128), jti = str(payload.jti, 128);
  const v = (payload.venue ?? {}) as Record<string, unknown>, u = (payload.user ?? {}) as Record<string, unknown>;
  const venue = { id: str(v.id, 128), name: str(v.name, 120), orgnr: str(v.orgnr, 20).replace(/\D/g, "") };
  if (!sub || !jti || !venue.id) throw new LetmeError("claims", "Nøkkelen mangler bruker, sted eller id.");
  const role = u.role === "admin" || u.role === "manager" ? u.role : "staff";
  const email = str(u.email, 200).toLowerCase();
  const user = { email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "", name: str(u.name, 100), role } as LetmeClaims["user"];
  const page = typeof payload.page === "string" && LETME_PAGES[payload.page] ? payload.page : null;

  // Engangsbruk: samme jti avvises til den er utløpt
  const p = await db();
  await p.query("DELETE FROM sso_jti WHERE expires_at < now()");
  const ins = await p.query("INSERT INTO sso_jti (jti, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT (jti) DO NOTHING", [`letme:${jti}`, exp + skew]);
  if (!ins.rowCount) throw new LetmeError("replay", "Nøkkelen er allerede brukt.");

  return { sub, jti, iat, exp, venue, user, locale: payload.locale === "en" ? "en" : "nb", page };
}

/** LetMEs utseende i Dispo (navn, farger). Logo og font kommer når LetME sender merkevarefilene. */
const LETME_BRAND = { head: "#1B1726", accent: "#E8455F", logo: null, tagline: "LetME Dispo · powered by Restoq", palette: ["#F9A15B", "#F0566A", "#D47BF2", "#9D3BE0"] };

/** Tilgang i Restoq ut fra rollen i LetME: admin = stedets administrator, ellers registrere i Dispo. */
function access(role: LetmeClaims["user"]["role"]) {
  return role === "admin" ? storePerms(presetPerms("owner")) : storePerms(presetPerms("staff"));
}

/** Finner eller oppretter kunden (stedet) og brukeren. Returnerer Restoq-bruker og kunde. */
export async function provisionLetme(t: LetmeClaims): Promise<{ userId: number; orgId: number; created: { org: boolean; user: boolean } }> {
  const p = await db();
  const created = { org: false, user: false };
  let org = (await p.query("SELECT id, name, archived_at FROM orgs WHERE modules->'letme'->>'venue' = $1 ORDER BY id LIMIT 1", [t.venue.id])).rows[0];
  if (org?.archived_at) throw new LetmeError("venue", "Stedet er ikke aktivt i Restoq.");
  if (!org) {
    const name = t.venue.name || "LetME-sted";
    const modules = { letme: { venue: t.venue.id }, hr: false, pl: false };
    org = (await p.query(
      "INSERT INTO orgs (name, slug, orgnr, note, modules) VALUES ($1, $2, $3, $4, $5) RETURNING id, name",
      [name, await uniqueSlug(name), t.venue.orgnr, "Opprettet fra LetME (LetME Dispo).", JSON.stringify(modules)]
    )).rows[0];
    await putDoc(Number(org.id), "config", "brand", { ...LETME_BRAND, name }, null);
    created.org = true;
    await audit("letme", "opprettet kunde fra LetME", `${name} (sted ${t.venue.id})`, Number(org.id));
  } else if (t.venue.name && t.venue.name !== org.name) {
    await p.query("UPDATE orgs SET name = $2 WHERE id = $1", [org.id, t.venue.name]);
  }
  const orgId = Number(org.id);
  const acc = access(t.user.role);
  const name = t.user.name || t.user.email || "LetME-bruker";
  const link = (await p.query("SELECT user_id FROM letme_links WHERE venue_id = $1 AND sub = $2", [t.venue.id, t.sub])).rows[0];
  let userId: number;
  if (link) {
    userId = Number(link.user_id);
    await p.query("UPDATE users SET name = $2, role = $3, modules = $4, org_id = $5 WHERE id = $1", [userId, name, acc.role, acc.modules, orgId]);
    await p.query("UPDATE letme_links SET email = $3, role = $4, last_login_at = now() WHERE venue_id = $1 AND sub = $2", [t.venue.id, t.sub, t.user.email, t.user.role]);
  } else {
    // E-post er unik i Restoq og en bruker hører til én kunde: LetME-brukere får en intern adresse per sted (kan ikke logge inn på restoq.no)
    const h = createHash("sha256").update(`${t.venue.id}\n${t.sub}`).digest("hex").slice(0, 24);
    const email = `letme-${h}@letme.invalid`;
    userId = Number((await p.query(
      `INSERT INTO users (org_id, email, name, role, modules) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [orgId, email, name, acc.role, acc.modules]
    )).rows[0].id);
    await p.query(
      `INSERT INTO letme_links (venue_id, sub, user_id, org_id, email, role) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (venue_id, sub) DO UPDATE SET user_id = EXCLUDED.user_id, last_login_at = now()`,
      [t.venue.id, t.sub, userId, orgId, t.user.email, t.user.role]
    );
    created.user = true;
  }
  return { userId, orgId, created };
}
