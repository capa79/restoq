// Værdata per dag fra Meteorologisk institutt (Frost API), lagret sammen med omsetningen så Restoq etter hvert kan
// forklare avvik («regn på en lørdag») og lage prognoser. Frost gir målte verdier bakover i tid og krever en gratis
// klient-ID (FROST_CLIENT_ID i Render, registreres på frost.met.no). Uten klient-ID gjør ingenting her noe.
// Stedet finnes fra organisasjonsnummeret: underenhetens beliggenhetsadresse (ellers forretningsadressen) i
// Enhetsregisteret → koordinater fra Kartverkets adresse-API → nærmeste målestasjon med nedbør.
import { db } from "./db";

export type WeatherDay = { rain: number | null; temp: number | null; tmax: number | null };
export type WeatherDoc = {
  days: Record<string, WeatherDay>;
  place?: { address: string; lat: number; lon: number; station: string; stationName: string; distanceKm: number | null; at: string };
  lastRun?: string; lastOk?: string; lastError?: string | null;
};
const COL = "weather", ID = "days";
const FROST = "https://frost.met.no";
const ELEMENTS = ["sum(precipitation_amount P1D)", "mean(air_temperature P1D)", "max(air_temperature P1D)"];

export const weatherConfigured = () => Boolean(process.env.FROST_CLIENT_ID);
const frostAuth = () => "Basic " + Buffer.from(`${process.env.FROST_CLIENT_ID}:`).toString("base64");

async function getDoc(orgId: number): Promise<WeatherDoc> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, COL, ID])).rows[0];
  return (r?.data as WeatherDoc) ?? { days: {} };
}
async function putDoc(orgId: number, d: WeatherDoc) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, COL, ID, JSON.stringify(d)]);
}

type BrregAddr = { adresse?: string[]; postnummer?: string; poststed?: string; kommunenummer?: string };
const addrText = (a: BrregAddr) => [...(a.adresse ?? []), [a.postnummer, a.poststed].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** Adressen til stedet: første underenhet (beliggenhetsadresse), ellers foretakets forretningsadresse */
async function placeAddress(orgnr: string): Promise<BrregAddr | null> {
  const nr = orgnr.replace(/\D/g, "");
  if (nr.length !== 9) return null;
  const get = (u: string) => fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const sub = await get(`https://data.brreg.no/enhetsregisteret/api/underenheter?overordnetEnhet=${nr}&size=5`);
  const subs = (sub?._embedded?.underenheter ?? []) as { beliggenhetsadresse?: BrregAddr; slettedato?: string }[];
  const s = subs.find((x) => !x.slettedato && x.beliggenhetsadresse?.adresse?.length);
  if (s?.beliggenhetsadresse) return s.beliggenhetsadresse;
  const main = await get(`https://data.brreg.no/enhetsregisteret/api/enheter/${nr}`);
  return main?.forretningsadresse ?? main?.postadresse ?? null;
}
/** Koordinater fra Kartverkets adresse-API (åpent, uten nøkkel) */
async function geocode(a: BrregAddr): Promise<{ lat: number; lon: number } | null> {
  const q = new URLSearchParams({ sok: (a.adresse ?? []).join(" "), treffPerSide: "1", utkoordsys: "4258" });
  if (a.postnummer) q.set("postnummer", a.postnummer);
  const j = await fetch(`https://ws.geonorge.no/adresser/v1/sok?${q}`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const p = j?.adresser?.[0]?.representasjonspunkt;
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? { lat: p.lat, lon: p.lon } : null;
}
async function frost(path: string) {
  const r = await fetch(FROST + path, { headers: { Authorization: frostAuth() }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 404 || r.status === 412) return null; // ingen data for utvalget
  if (r.status === 401 || r.status === 403) throw new Error("Frost godtok ikke klient-ID-en (FROST_CLIENT_ID).");
  if (!r.ok) throw new Error(`Frost svarte ${r.status}.`);
  return r.json();
}
/** Nærmeste målestasjon som måler nedbør per døgn */
async function nearestStation(lat: number, lon: number) {
  const q = new URLSearchParams({ types: "SensorSystem", geometry: `nearest(POINT(${lon} ${lat}))`, nearestmaxcount: "5", elements: ELEMENTS[0], validtime: "now" });
  const j = await frost(`/sources/v0.jsonld?${q}`);
  const s = (j?.data ?? [])[0];
  return s ? { id: String(s.id), name: String(s.shortName || s.name || s.id), distanceKm: typeof s.distance === "number" ? Math.round(s.distance * 10) / 10 : null } : null;
}

/** Henter de siste dagene (standard 10) for én kunde og legger dem til i loggen */
export async function syncWeather(orgId: number, days = 10): Promise<{ days: number; station?: string; skipped?: string }> {
  if (!weatherConfigured()) return { days: 0, skipped: "FROST_CLIENT_ID mangler" };
  const doc = await getDoc(orgId);
  doc.lastRun = new Date().toISOString();
  try {
    // Finn stedet første gang (og på nytt hver 30. dag i tilfelle stasjonen er lagt ned eller adressen endret)
    if (!doc.place || Date.now() - new Date(doc.place.at).getTime() > 30 * 864e5) {
      const orgnr = String((await (await db()).query("SELECT orgnr FROM orgs WHERE id = $1", [orgId])).rows[0]?.orgnr ?? "");
      const addr = await placeAddress(orgnr);
      if (!addr) throw new Error("Fant ikke adressen i Enhetsregisteret (sjekk org.nr. på kunden).");
      const pt = await geocode(addr);
      if (!pt) throw new Error(`Fant ikke koordinater for ${addrText(addr)}.`);
      const st = await nearestStation(pt.lat, pt.lon);
      if (!st) throw new Error("Fant ingen målestasjon i nærheten.");
      doc.place = { address: addrText(addr), lat: pt.lat, lon: pt.lon, station: st.id, stationName: st.name, distanceKm: st.distanceKm, at: new Date().toISOString() };
    }
    const to = new Date(); const from = new Date(Date.now() - days * 864e5);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const q = new URLSearchParams({ sources: doc.place.station, referencetime: `${ymd(from)}/${ymd(to)}`, elements: ELEMENTS.join(","), timeoffsets: "default", levels: "default" });
    const j = await frost(`/observations/v0.jsonld?${q}`);
    let n = 0;
    for (const row of (j?.data ?? []) as { referenceTime: string; observations: { elementId: string; value: number }[] }[]) {
      // Døgnverdiene gjelder døgnet som starter på referansetidspunktet (06 UTC for nedbør); datoen brukes som dag
      const day = String(row.referenceTime).slice(0, 10);
      const cur: WeatherDay = doc.days[day] ?? { rain: null, temp: null, tmax: null };
      for (const o of row.observations ?? []) {
        if (o.elementId === ELEMENTS[0]) cur.rain = o.value;
        else if (o.elementId === ELEMENTS[1]) cur.temp = o.value;
        else if (o.elementId === ELEMENTS[2]) cur.tmax = o.value;
      }
      doc.days[day] = cur; n++;
    }
    doc.lastOk = new Date().toISOString(); doc.lastError = null;
    await putDoc(orgId, doc);
    return { days: n, station: doc.place.stationName };
  } catch (e) {
    doc.lastError = e instanceof Error ? e.message : String(e);
    await putDoc(orgId, doc);
    throw e;
  }
}
