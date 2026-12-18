import { db } from "./db";
import { decrypt, encrypt } from "./crypto";

/**
 * Easytable (bookingsystem). API-dokumentasjon: https://api.easytable.com/swagger/index.html
 * Hvert kall sender X-Api-Key (API-nøkkel fra Easytable) og X-Place-Token (nøkkel for den enkelte restauranten).
 * Begge får kunden fra Easytables kundeservice. Har Restoq en egen API-nøkkel fra Easytable (EASYTABLE_API_KEY),
 * holder det at kunden legger inn place token.
 *
 * Personvern: bookingene inneholder navn, telefon og e-post til gjestene. Restoq lagrer ALDRI dette –
 * bare antall bookinger og gjester per dag, som brukes til å planlegge innkjøp. Bookinglisten for én dag
 * (navn, bord, notater – aldri telefon eller e-post) hentes direkte fra Easytable når noen med tilgang
 * åpner den, og holdes bare et par minutter i minnet.
 */
// Kan overstyres for testing (EASYTABLE_BASE_URL); ellers Easytables eget API
const BASE = (process.env.EASYTABLE_BASE_URL || "https://api.easytable.com").replace(/\/$/, "");
const PAST_DAYS = 14;
const AHEAD_DAYS = 28;
/** Selskap fra så mange personer varsles («store selskaper») */
export const LARGE_PARTY = 8;

export class EasytableError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

export type EtDay = { d: string; bookings: number; guests: number; lunch: number; dinner: number; large: number; largest: number; noshow: number; noshowGuests: number;
  /** Avbestilt (ikke no-show), walk-ins og nettbookinger blant bookingene som gjelder */
  cancelled: number; cancelledGuests: number; walkin: number; walkinGuests: number; web: number };
type Info = { connectedAt?: string; lastSync?: string | null; lastError?: string | null; days?: EtDay[]; ownKey?: boolean; seatsLunch?: number; seatsDinner?: number };
type Secret = { apiKey?: string; placeToken: string; demo?: boolean };

const envKey = () => (process.env.EASYTABLE_API_KEY ?? "").trim();
export const easytableServerKey = () => envKey().length > 0;

const osloDate = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (iso: string, n: number) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

const lastCall = new Map<string, number>();
async function call(sec: Secret, path: string, query: Record<string, string>) {
  const apiKey = (sec.apiKey || envKey()).trim();
  if (!apiKey) throw new EasytableError("Mangler API-nøkkel fra Easytable.");
  // Easytable tillater ett periodekall annethvert sekund per restaurant: vent til det har gått nok tid
  const prev = lastCall.get(sec.placeToken) ?? 0;
  const wait = prev + 2_100 - Date.now();
  lastCall.set(sec.placeToken, Math.max(Date.now(), prev + 2_100));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const url = `${BASE}${path}?${new URLSearchParams(query)}`;
  const r = await fetch(url, { headers: { "X-Api-Key": apiKey, "X-Place-Token": sec.placeToken, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (r.ok) return r.json();
  // Ta med Easytables egen forklaring (kort, uten nøkler) så feilen kan feilsøkes
  let why = "";
  try { why = (await r.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160); } catch {}
  why = why.split(apiKey).join("…").split(sec.placeToken).join("…");
  const tail = ` (Easytable svarte ${r.status}${why ? `: ${why}` : ""})`;
  if (r.status === 401) throw new EasytableError("Easytable godtok ikke nøklene. Sjekk at API-nøkkelen og place token er limt inn helt, og at nøkkelen er lagret i Easytable." + tail, r.status);
  if (r.status === 403) throw new EasytableError("Nøkkelen mangler tilgang. I Easytable → Settings → API må endepunktet «Get Bookings Between Dates» være huket av for nøkkelen." + tail, r.status);
  if (r.status === 429) throw new EasytableError("Easytable ber oss vente litt (for mange forespørsler). Prøv igjen om et minutt.", r.status);
  throw new EasytableError(`Easytable svarte ${r.status}${why ? `: ${why}` : ""}.`, r.status);
}

type RawBooking = { date?: string; arrival?: string; persons?: number; status?: string | number; walkin?: boolean; webBooking?: boolean };
const CANCELLED = /cancel|annul|avbest|afbest|slett|delet|no.?show|rejected|declined/i;
/** Easytable: status 1 = aktiv, 2 = avbestilt, 3 = ikke møtt (no-show). Tekst godtas også. */
const STATUS_TXT: Record<string, string> = { "1": "Aktiv", "2": "Avbestilt", "3": "Ikke møtt" };
/** Ikke møtt (no-show): status 3, eller tekst som sier det */
const isNoShow = (st: unknown) => { const v = String(st ?? "").trim(); return v === "3" || /no.?show|ikke.?møtt|udeblevet/i.test(v); };
const isCancelled = (st: unknown) => { const v = String(st ?? "").trim(); return v === "2" || v === "3" || CANCELLED.test(v); };
/** Dato fra Easytable til YYYY-MM-DD, uansett om den kommer som 2026-12-04, 2026/12/04, 2026-12-04T00:00:00 eller 04.12.2026 */
export const etDate = (v: unknown) => {
  const t = String(v ?? "").trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  // Easytable svarer i amerikansk format med skråstrek: 12/04/2026 = 4. desember (MM/DD/YYYY).
  // Med punktum eller bindestrek er det norsk rekkefølge (DD.MM.YYYY). Er første tall over 12, må det være dagen.
  m = /^(\d{1,2})([-/.])(\d{1,2})[-/.](\d{4})/.exec(t);
  if (m) {
    let [mo, da] = m[2] === "/" ? [+m[1], +m[3]] : [+m[3], +m[1]];
    if (mo > 12 && da <= 12) [mo, da] = [da, mo];
    return `${m[4]}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
  }
  return "";
};
/** Bookinglisten i svaret (bookings / Bookings / data) */
const etList = (j: unknown): Record<string, unknown>[] => {
  if (Array.isArray(j)) return j as Record<string, unknown>[];
  const o = (j ?? {}) as Record<string, unknown>;
  for (const k of ["bookings", "Bookings", "data", "items"]) if (Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
  return [];
};
/** Gjør nøklene små (Easytable kan svare med «Date», «Persons» osv.) */
const lc = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.charAt(0).toLowerCase() + k.slice(1), v]));

/** Bookinger for perioden, summert per dag. Ingen personopplysninger tas vare på. */
async function fetchDays(sec: Secret, from: string, to: string): Promise<EtDay[]> {
  let j: unknown;
  // Dokumentasjonen krever YYYY/MM/DD; prøv ISO-format bare hvis det avvises som feil input
  const slash = (d: string) => d.replace(/-/g, "/");
  if (sec.demo) j = demoRaw(from, to);
  else try {
    j = await call(sec, "/v2/bookings/period", { fromDate: slash(from), toDate: slash(to) });
  } catch (e) {
    if (e instanceof EasytableError && (e.status === 400 || e.status === 422)) j = await call(sec, "/v2/bookings/period", { fromDate: from, toDate: to });
    else throw e;
  }
  const byDay = new Map<string, EtDay>();
  for (let d = from; d <= to; d = addDays(d, 1)) byDay.set(d, { d, bookings: 0, guests: 0, lunch: 0, dinner: 0, large: 0, largest: 0, noshow: 0, noshowGuests: 0, cancelled: 0, cancelledGuests: 0, walkin: 0, walkinGuests: 0, web: 0 });
  for (const raw of etList(j)) {
    const b = lc(raw) as RawBooking;
    const d = etDate(b.date);
    const day = byDay.get(d);
    if (!day) continue;
    const n = Math.max(0, Math.round(Number(b.persons) || 0));
    if (isNoShow(b.status)) { day.noshow += 1; day.noshowGuests += n; continue; }
    if (isCancelled(b.status)) { day.cancelled += 1; day.cancelledGuests += n; continue; }
    if (b.walkin) { day.walkin += 1; day.walkinGuests += n; } else if (b.webBooking) day.web += 1;
    const hour = Number(String(b.arrival ?? "").slice(0, 2));
    day.bookings += 1;
    day.guests += n;
    if (Number.isFinite(hour) && hour < 15) day.lunch += n; else day.dinner += n;
    if (n >= LARGE_PARTY) day.large += 1;
    day.largest = Math.max(day.largest, n);
  }
  return [...byDay.values()];
}

/** Én booking slik den vises i listen/bordplanen. Telefon og e-post tas ikke med. */
export type EtBooking = {
  id: number; date: string; time: string; end: string; minutes: number; name: string; company: string; persons: number;
  tables: string[]; room: string; status: string; cancelled: boolean; walkin: boolean; web: boolean;
  arrived: boolean; note: string; guestNote: string; tags: string[]; event: string;
};
type RawFull = RawBooking & {
  bookingID?: number; duration?: number; name?: string; companyName?: string; room?: string; webBooking?: boolean;
  arrived?: number; note?: string; customerNote?: string; guestNote?: string; eventName?: string;
  tables?: { tableName?: string | null }[] | null; tags?: { text?: string | null }[] | null;
};
const hhmm = (s: string) => { const m = /(\d{1,2})[:.](\d{2})/.exec(s); return m ? `${m[1].padStart(2, "0")}:${m[2]}` : ""; };
const plusMin = (t: string, min: number) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); const x = h * 60 + m + min; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
const clean = (v: unknown, n = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Formen på siste svar (uten personopplysninger), til feilsøking */
export const lastShape = new Map<number, { keys: string[]; count: number; dateSample: string[]; statusSample: string[] }>();
// Easytable tillater ett periodekall annethvert sekund: kort minnebuffer per kunde og dag
const dayCache = new Map<string, { at: number; list: Promise<EtBooking[]> }>();
const DAY_TTL = 90_000;

/** Lengste periode som kan hentes på én gang (dager) */
export const MAX_RANGE = 93;
/** Bookingene for en periode (fra–til), hentet direkte fra Easytable (lagres ikke i databasen) */
export async function easytableRange(orgId: number, from: string, to: string, fresh = false): Promise<EtBooking[]> {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!ok(from) || !ok(to) || to < from) throw new EasytableError("Ugyldig periode.");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 + 1 > MAX_RANGE) throw new EasytableError(`Velg en periode på høyst ${MAX_RANGE} dager.`);
  const key = `${orgId}:${from}:${to}`;
  const hit = dayCache.get(key);
  if (hit && Date.now() - hit.at < (fresh ? 10_000 : DAY_TTL)) return hit.list;
  const list = (async () => {
    const x = await load(orgId);
    if (!x) throw new EasytableError("Easytable er ikke koblet til.");
    const j = x.sec.demo ? demoRaw(from, to) : await call(x.sec, "/v2/bookings/period", { fromDate: from.replace(/-/g, "/"), toDate: to.replace(/-/g, "/") });
    const raw = etList(j).map((r) => lc(r) as RawFull);
    lastShape.set(orgId, { keys: Object.keys((j ?? {}) as object).slice(0, 10), count: raw.length, dateSample: raw.slice(0, 3).map((b) => String(b.date ?? "").slice(0, 25)), statusSample: [...new Set(raw.map((b) => String(b.status ?? "")))].slice(0, 6) });
    return raw
      .map((b) => ({ b, d: etDate(b.date) }))
      .filter(({ d }) => d >= from && d <= to)
      .map(({ b, d }): EtBooking => {
        const time = hhmm(String(b.arrival ?? ""));
        const minutes = Math.max(0, Math.round(Number(b.duration) || 0));
        return {
          id: Number(b.bookingID) || 0, date: d, time, minutes, end: plusMin(time, minutes || 120),
          name: clean(b.name, 80), company: clean(b.companyName, 80), persons: Math.max(0, Math.round(Number(b.persons) || 0)),
          tables: (b.tables ?? []).map((t) => clean(t?.tableName ?? (t as Record<string, unknown> | null)?.TableName, 20)).filter(Boolean), room: clean(b.room, 40),
          status: STATUS_TXT[String(b.status ?? "").trim()] ?? clean(b.status, 30), cancelled: isCancelled(b.status), walkin: !!b.walkin, web: !!b.webBooking,
          arrived: Number(b.arrived) > 0, note: clean(b.note), guestNote: clean(b.guestNote || b.customerNote),
          tags: (b.tags ?? []).map((t) => clean(t?.text ?? (t as Record<string, unknown> | null)?.Text, 30)).filter(Boolean), event: clean(b.eventName, 60),
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
  })();
  dayCache.set(key, { at: Date.now(), list });
  list.catch(() => dayCache.delete(key));
  for (const [k, v] of dayCache) if (Date.now() - v.at > DAY_TTL * 4) dayCache.delete(k);
  return list;
}

/** Bookingene for én dag */
export const easytableDay = (orgId: number, date: string, fresh = false) => easytableRange(orgId, date, date, fresh);

async function load(orgId: number): Promise<{ sec: Secret; info: Info } | null> {
  const r = (await (await db()).query("SELECT secret, info FROM integrations WHERE org_id = $1 AND provider = 'easytable'", [orgId])).rows[0];
  if (!r) return null;
  return { sec: JSON.parse(decrypt(r.secret)) as Secret, info: (r.info ?? {}) as Info };
}

export async function connectEasytable(orgId: number, placeToken: string, apiKey?: string) {
  const sec: Secret = { placeToken: placeToken.replace(/\s+/g, ""), ...(apiKey && apiKey.trim() ? { apiKey: apiKey.replace(/\s+/g, "") } : {}) };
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
    seatsLunch: info.seatsLunch ?? null,
    seatsDinner: info.seatsDinner ?? null,
  };
}

/** Antall plasser til lunsj og kveld (for belegg). 0 eller tomt = ikke satt. */
export async function setEasytableSeats(orgId: number, seatsLunch: number | null, seatsDinner: number | null) {
  const ok = (n: number | null) => (n == null || !Number.isFinite(n) || n <= 0 ? null : Math.min(5000, Math.round(n)));
  const r = await (await db()).query(
    "UPDATE integrations SET info = info || $2::jsonb WHERE org_id = $1 AND provider = 'easytable'",
    [orgId, JSON.stringify({ seatsLunch: ok(seatsLunch), seatsDinner: ok(seatsDinner) })]
  );
  if (!r.rowCount) throw new EasytableError("Easytable er ikke koblet til.");
}

export async function disconnectEasytable(orgId: number) {
  await (await db()).query("DELETE FROM integrations WHERE org_id = $1 AND provider = 'easytable'", [orgId]);
}

/* ───────────── Demokunde: fiktive bookinger ─────────────
 * Samme bookinger hver gang for samme dato (tallrekke fra datoen), i samme form som Easytables svar, så resten av
 * koden behandler dem som ekte. Navnene er oppdiktet. Lagres ikke; lages på nytt når noen åpner listen. */
const DEMO_NAMES = ["Hansen", "Johansen", "Olsen", "Larsen", "Andersen", "Pedersen", "Nilsen", "Kristiansen", "Jensen", "Karlsen", "Berg", "Haugen", "Hagen", "Eriksen", "Bakken", "Lund", "Strand", "Moen", "Solberg", "Dahl", "Lie", "Holm", "Aas", "Ruud"];
const DEMO_FIRST = ["Kari", "Ola", "Ingrid", "Lars", "Sofie", "Henrik", "Nora", "Emil", "Ida", "Jonas", "Maria", "Andreas", "Thea", "Martin", "Emma", "Sander"];
const DEMO_COMPANY = ["Fjellvik Eiendom AS", "Nordkyst Rådgivning AS", "Bryggen Arkitekter AS", "Lysaker IT AS"];
const DEMO_DAY_GUESTS = [70, 34, 40, 50, 66, 96, 112]; // bookede gjester per ukedag (søndag = 0)
function demoRng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }
// Bordene i demorestauranten: nummer, plasser og rom. Store selskaper sitter ved langbordet i selskapsrommet.
const DEMO_TABLES: { name: string; seats: number; room: string }[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ name: String(n), seats: 2, room: "Restaurant" })),
  ...[7, 8, 9, 10, 11, 12].map((n) => ({ name: String(n), seats: 4, room: "Restaurant" })),
  ...[13, 14, 15, 16].map((n) => ({ name: String(n), seats: 6, room: "Restaurant" })),
  { name: "Langbord", seats: 18, room: "Selskapsrom" },
];
const BUFFER = 15; // minutter mellom to bookinger ved samme bord
function demoRaw(from: string, to: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const today = osloDate(new Date());
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = demoRng(Number(d.replace(/-/g, "")) * 31 + 5);
    const wd = new Date(d + "T12:00:00Z").getUTCDay();
    const month = Number(d.slice(5, 7)), day = Number(d.slice(8, 10));
    // Stengt 1. juledag og 1. nyttårsdag
    if ((month === 12 && day === 25) || (month === 1 && day === 1)) continue;
    const season = month === 12 ? 1.25 : month === 1 || month === 7 ? 0.8 : 1;
    // Fram i tid er færre booket jo lenger fram man ser
    const ahead = Math.max(0, (Date.parse(d) - Date.parse(today)) / 864e5);
    const fill = d <= today ? 1 : Math.max(0.35, 1 - ahead * 0.025);
    // Ønskede bookinger for dagen, så får de bord etter hvert som de kommer (tidligst først)
    type Want = { start: number; minutes: number; persons: number; lunch: boolean; big: boolean };
    const wants: Want[] = [];
    let left = Math.round(DEMO_DAY_GUESTS[wd] * season * fill * (0.95 + r() * 0.2));
    while (left > 0) {
      const big = r() < (month === 12 ? 0.07 : 0.03);
      const persons = Math.min(Math.max(left, 1), big ? 8 + Math.floor(r() * 9) : [2, 2, 2, 2, 3, 4, 4, 5, 6][Math.floor(r() * 9)]);
      left -= persons;
      const lunch = !big && r() < (wd === 0 || wd === 6 ? 0.3 : 0.22);
      const start = lunch ? 11 * 60 + Math.floor(r() * 10) * 15 : 17 * 60 + Math.floor(r() * 16) * 15;
      wants.push({ start, minutes: big ? 180 : lunch ? 75 : 120, persons, lunch, big });
    }
    wants.sort((a, b) => a.start - b.start || b.persons - a.persons);
    const busy = new Map<string, [number, number][]>(DEMO_TABLES.map((t) => [t.name, []]));
    const free = (t: string, a: number, b: number) => busy.get(t)!.every(([x, y]) => b + BUFFER <= x || a >= y + BUFFER);
    let n = 0;
    for (const w of wants) {
      // Minste ledige bord med plass nok; ellers prøv litt senere (inntil en time), ellers får gjesten ikke bord
      let table: { name: string; seats: number; room: string } | undefined, start = w.start;
      for (let shift = 0; shift <= 60 && !table; shift += 15) {
        start = w.start + shift;
        if (start + w.minutes > 23 * 60 + 30) break;
        table = DEMO_TABLES.filter((t) => t.seats >= w.persons && (w.big ? t.room === "Selskapsrom" || t.seats >= 6 : t.room === "Restaurant") && free(t.name, start, start + w.minutes))
          .sort((a, b) => a.seats - b.seats)[0];
      }
      if (!table) continue;
      busy.get(table.name)!.push([start, start + w.minutes]);
      n++;
      const x = r();
      const status = d < today && x < 0.02 ? 3 : x < 0.05 ? 2 : 1;
      const walkin = d <= today && !w.big && r() < 0.08;
      const last = DEMO_NAMES[Math.floor(r() * DEMO_NAMES.length)], first = DEMO_FIRST[Math.floor(r() * DEMO_FIRST.length)];
      const company = w.big && r() < 0.6 ? DEMO_COMPANY[Math.floor(r() * DEMO_COMPANY.length)] : "";
      out.push({
        bookingID: Number(d.replace(/-/g, "").slice(2)) * 100 + n, date: d, arrival: `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`,
        duration: w.minutes, persons: w.persons, status, walkin, webBooking: !walkin && r() < 0.7,
        name: walkin ? "Walk-in" : `${first} ${last}`, companyName: company, room: table.room,
        arrived: d < today && status === 1 ? 1 : 0, tables: [{ tableName: table.name }],
        note: w.big ? (month === 12 ? "Julebord, felles meny" : "Selskap, ønsker meny tilsendt") : r() < 0.06 ? "Bursdag" : "",
        guestNote: r() < 0.05 ? "Én glutenfri" : r() < 0.04 ? "Barnestol" : "",
        tags: w.big ? [{ text: "Selskap" }] : [], eventName: "",
      });
    }
  }
  return out;
}
/** Kobler demokunden til fiktive bookinger og slår på bookingmodulen. Kunder med ekte Easytable-kobling røres ikke. */
export async function seedEasytableDemo(orgId: number): Promise<boolean> {
  const p = await db();
  const cur = await load(orgId).catch(() => null);
  if (cur && !cur.sec.demo) return false;
  const sec: Secret = { placeToken: "demo", demo: true };
  const today = osloDate(new Date());
  const days = await fetchDays(sec, addDays(today, -PAST_DAYS), addDays(today, AHEAD_DAYS));
  const now = new Date().toISOString();
  const info: Info = { connectedAt: now, lastSync: now, lastError: null, days, ownKey: false, seatsLunch: 60, seatsDinner: 104 };
  await p.query(
    `INSERT INTO integrations (org_id, provider, secret, info) VALUES ($1, 'easytable', $2, $3)
     ON CONFLICT (org_id, provider) DO UPDATE SET secret = EXCLUDED.secret, info = EXCLUDED.info`,
    [orgId, encrypt(JSON.stringify(sec)), JSON.stringify(info)]
  );
  await p.query("UPDATE orgs SET modules = jsonb_set(COALESCE(modules, '{}'::jsonb), '{easytable}', 'true'::jsonb) WHERE id = $1", [orgId]);
  return true;
}
