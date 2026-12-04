import { db } from "./db";
import { decrypt, encrypt } from "./crypto";

/**
 * Easytable (bookingsystem). API-dokumentasjon: https://api.easytable.com/swagger/index.html
 * Hvert kall sender X-Api-Key (API-nøkkel fra Easytable) og X-Place-Token (nøkkel for den enkelte restauranten).
 * Begge får kunden fra Easytables kundeservice. Har Restoq en egen API-nøkkel fra Easytable (EASYTABLE_API_KEY),
 * holder det at kunden legger inn place token.
 *
 * Personvern: bookingene inneholder navn, telefon og e-post til gjestene. Restoq lagrer ALDRI dette –
 * bare antall bookinger og gjester per dag, som brukes til å planlegge innkjøp.
 */
// Kan overstyres for testing (EASYTABLE_BASE_URL); ellers Easytables eget API
const BASE = (process.env.EASYTABLE_BASE_URL || "https://api.easytable.com").replace(/\/$/, "");
const PAST_DAYS = 14;
const AHEAD_DAYS = 28;
/** Selskap fra så mange personer varsles («store selskaper») */
export const LARGE_PARTY = 8;

export class EasytableError extends Error {}

export type EtDay = { d: string; bookings: number; guests: number; lunch: number; dinner: number; large: number; largest: number };
type Info = { connectedAt?: string; lastSync?: string | null; lastError?: string | null; days?: EtDay[]; ownKey?: boolean };
type Secret = { apiKey?: string; placeToken: string };

const envKey = () => (process.env.EASYTABLE_API_KEY ?? "").trim();
export const easytableServerKey = () => envKey().length > 0;

const osloDate = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (iso: string, n: number) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

async function call(sec: Secret, path: string, query: Record<string, string>) {
  const apiKey = (sec.apiKey || envKey()).trim();
  if (!apiKey) throw new EasytableError("Mangler API-nøkkel fra Easytable.");
  const url = `${BASE}${path}?${new URLSearchParams(query)}`;
  const r = await fetch(url, { headers: { "X-Api-Key": apiKey, "X-Place-Token": sec.placeToken, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (r.status === 401 || r.status === 403) throw new EasytableError("Easytable godtok ikke nøklene. Sjekk API-nøkkelen og place token.");
  if (r.status === 429) throw new EasytableError("Easytable ber oss vente litt (for mange forespørsler). Prøv igjen om et minutt.");
  if (!r.ok) throw new EasytableError(`Easytable svarte ${r.status}.`);
  return r.json();
}

type RawBooking = { date?: string; arrival?: string; persons?: number; status?: string; walkin?: boolean };
const CANCELLED = /cancel|annul|avbest|afbest|slett|delet|no.?show|rejected|declined/i;

/** Bookinger for perioden, summert per dag. Ingen personopplysninger tas vare på. */
async function fetchDays(sec: Secret, from: string, to: string): Promise<EtDay[]> {
  let j: { bookings?: RawBooking[] };
  try {
    j = await call(sec, "/v2/bookings/period", { fromDate: from, toDate: to });
  } catch (e) {
    // Dokumentasjonen skriver datoene som YYYY/MM/DD – prøv det hvis ISO-format avvises
    if (e instanceof EasytableError && /svarte 400/.test(e.message)) j = await call(sec, "/v2/bookings/period", { fromDate: from.replace(/-/g, "/"), toDate: to.replace(/-/g, "/") });
    else throw e;
  }
  const byDay = new Map<string, EtDay>();
  for (let d = from; d <= to; d = addDays(d, 1)) byDay.set(d, { d, bookings: 0, guests: 0, lunch: 0, dinner: 0, large: 0, largest: 0 });
  for (const b of j.bookings ?? []) {
    if (b.status && CANCELLED.test(b.status)) continue;
    const d = String(b.date ?? "").slice(0, 10).replace(/\//g, "-");
    const day = byDay.get(d);
    if (!day) continue;
    const n = Math.max(0, Math.round(Number(b.persons) || 0));
    const hour = Number(String(b.arrival ?? "").slice(0, 2));
    day.bookings += 1;
    day.guests += n;
    if (Number.isFinite(hour) && hour < 15) day.lunch += n; else day.dinner += n;
    if (n >= LARGE_PARTY) day.large += 1;
    day.largest = Math.max(day.largest, n);
  }
  return [...byDay.values()];
}

async function load(orgId: number): Promise<{ sec: Secret; info: Info } | null> {
  const r = (await (await db()).query("SELECT secret, info FROM integrations WHERE org_id = $1 AND provider = 'easytable'", [orgId])).rows[0];
  if (!r) return null;
  return { sec: JSON.parse(decrypt(r.secret)) as Secret, info: (r.info ?? {}) as Info };
}

export async function connectEasytable(orgId: number, placeToken: string, apiKey?: string) {
  const sec: Secret = { placeToken: placeToken.trim(), ...(apiKey && apiKey.trim() ? { apiKey: apiKey.trim() } : {}) };
  if (!sec.apiKey && !envKey()) throw new EasytableError("Lim inn API-nøkkelen fra Easytable.");
  const today = osloDate(new Date());
  const days = await fetchDays(sec, addDays(today, -PAST_DAYS), addDays(today, AHEAD_DAYS)); // sjekker samtidig at nøklene virker
  const info: Info = { connectedAt: new Date().toISOString(), lastSync: new Date().toISOString(), lastError: null, days, ownKey: !!sec.apiKey };
  await (await db()).query(
    `INSERT INTO integrations (org_id, provider, secret, info) VALUES ($1, 'easytable', $2, $3)
     ON CONFLICT (org_id, provider) DO UPDATE SET secret = EXCLUDED.secret, info = EXCLUDED.info`,
    [orgId, encrypt(JSON.stringify(sec)), JSON.stringify(info)]
  );
  return info;
}

export async function syncEasytable(orgId: number) {
  const x = await load(orgId);
  if (!x) throw new EasytableError("Easytable er ikke koblet til.");
  const today = osloDate(new Date());
  const p = await db();
  try {
    const days = await fetchDays(x.sec, addDays(today, -PAST_DAYS), addDays(today, AHEAD_DAYS));
    const info: Info = { ...x.info, days, lastSync: new Date().toISOString(), lastError: null };
    await p.query("UPDATE integrations SET info = $2 WHERE org_id = $1 AND provider = 'easytable'", [orgId, JSON.stringify(info)]);
    return { days: days.length, guests: days.filter((d) => d.d >= today).reduce((s, d) => s + d.guests, 0) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await p.query("UPDATE integrations SET info = info || $2::jsonb WHERE org_id = $1 AND provider = 'easytable'", [orgId, JSON.stringify({ lastError: msg })]);
    throw e;
  }
}

/** Status og dagstall til appen (ingen nøkler eller personopplysninger) */
export async function easytableStatus(orgId: number) {
  const r = (await (await db()).query("SELECT info FROM integrations WHERE org_id = $1 AND provider = 'easytable'", [orgId])).rows[0];
  const info = (r?.info ?? {}) as Info;
  return {
    available: true,
    serverKey: easytableServerKey(),
    connected: !!r,
    since: info.connectedAt ?? null,
    lastSync: info.lastSync ?? null,
    error: info.lastError ?? null,
    days: info.days ?? [],
    largeParty: LARGE_PARTY,
  };
}

export async function disconnectEasytable(orgId: number) {
  await (await db()).query("DELETE FROM integrations WHERE org_id = $1 AND provider = 'easytable'", [orgId]);
}
