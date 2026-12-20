// Værdata per dag fra Meteorologisk institutt (Frost API), lagret sammen med omsetningen så Restoq etter hvert kan
// forklare avvik («regn på en lørdag») og lage prognoser. Frost gir målte verdier bakover i tid og krever en gratis
// klient-ID (FROST_CLIENT_ID i Render, registreres på frost.met.no). Uten klient-ID gjør ingenting her noe.
// Stedet finnes fra organisasjonsnummeret: underenhetens beliggenhetsadresse (ellers forretningsadressen) i
// Enhetsregisteret → koordinater fra Kartverkets adresse-API → nærmeste målestasjon med nedbør.
import { db } from "./db";

export type WeatherDay = { rain: number | null; temp: number | null; tmax: number | null;
  /** Fra samme stasjon når den måler det (ikke alle gjør): laveste temperatur, skydekke i oktas (0–8), soltimer, sterkeste vind (m/s), snødybde (cm) */
  tmin?: number | null; cloud?: number | null; sun?: number | null; wind?: number | null; snow?: number | null };
export type WeatherDoc = {
  days: Record<string, WeatherDay>;
  place?: { address: string; lat: number; lon: number; station: string; stationName: string; distanceKm: number | null; at: string };
  // Stasjon for skydekke og sol når nedbørsstasjonen ikke måler det (f.eks. Bygdøy); skyFrom = hvor langt bakover den er hentet
  sky?: { station: string; name: string; distanceKm: number | null; at: string } | null;
  skyFrom?: string;
  lastRun?: string; lastOk?: string; lastError?: string | null;
  /** Koordinatene til stedet (fra Enhetsregisteret og Kartverket) – trengs for værvarselet og krever ikke Frost */
  geo?: { address: string; lat: number; lon: number; at: string } | null;
  /** Siste værvarsel fra MET (Locationforecast), per dag i norsk tid. Gjenbrukes til MET sier at det er utløpt. */
  forecast?: { at: string; expires: string; updated: string | null; days: ForecastDay[] };
  forecastError?: string | null;
  /** Org.nr. som stedet ble slått opp med – endres det på kunden, hentes alt på nytt med en gang */
  orgnr?: string;
  /** Første dag som er hentet bakover i tid (historikk) */
  histFrom?: string;
};
export type ForecastDay = { date: string; tmax: number | null; tmin: number | null; rain: number; wind: number | null; symbol: string | null };
const COL = "weather", ID = "days";
const FROST = "https://frost.met.no";
const ELEMENTS = ["sum(precipitation_amount P1D)", "mean(air_temperature P1D)", "max(air_temperature P1D)"];
// Hentes i en egen forespørsel: stasjonen måler ikke nødvendigvis alt, og da skal nedbør og temperatur likevel komme med
const EXTRA: Record<string, keyof WeatherDay> = {
  "min(air_temperature P1D)": "tmin", "mean(cloud_area_fraction P1D)": "cloud", "sum(duration_of_sunshine P1D)": "sun",
  "max(wind_speed P1D)": "wind", "surface_snow_thickness": "snow",
};
/** Hvor langt bakover historikken hentes første gang: to hele år pluss inneværende (for sammenligning med samme uke i fjor) */
const HIST_DAYS = 800;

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
/** «c/o …»-linjer er en annen virksomhets adresse (f.eks. regnskapsfører eller eier), ikke der stedet ligger */
const isCo = (line: string) => /^\s*(c\/o|co\.?|v\/)\s/i.test(line);
const realLines = (a: BrregAddr) => (a.adresse ?? []).filter((l) => l && !isCo(l));
const addrText = (a: BrregAddr) => [...realLines(a), [a.postnummer, a.poststed].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** Adressen til stedet. Rekkefølge: underenhet uten «c/o», foretakets forretningsadresse uten «c/o», ellers det som finnes.
 *  (About Contrasts' underenhet står registrert «c/o» eierselskapet i Lørenskog, mens restauranten ligger på forretningsadressen.) */
async function placeAddress(orgnr: string): Promise<BrregAddr | null> {
  const nr = orgnr.replace(/\D/g, "");
  if (nr.length !== 9) return null;
  const get = (u: string) => fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [sub, main] = await Promise.all([get(`https://data.brreg.no/enhetsregisteret/api/underenheter?overordnetEnhet=${nr}&size=20`), get(`https://data.brreg.no/enhetsregisteret/api/enheter/${nr}`)]);
  const subs = ((sub?._embedded?.underenheter ?? []) as { beliggenhetsadresse?: BrregAddr; slettedato?: string }[]).filter((x) => !x.slettedato && x.beliggenhetsadresse?.adresse?.length).map((x) => x.beliggenhetsadresse!);
  const all: BrregAddr[] = [...subs, ...[main?.forretningsadresse, main?.postadresse].filter((a): a is BrregAddr => !!a?.adresse?.length)];
  const clean = all.find((a) => !(a.adresse ?? []).some(isCo) && !(a.adresse ?? []).some((l) => /^postboks/i.test(l)));
  return clean ?? all.find((a) => realLines(a).length) ?? null;
}
/** Koordinater fra Kartverkets adresse-API (åpent, uten nøkkel) */
async function geocode(a: BrregAddr): Promise<{ lat: number; lon: number } | null> {
  const q = new URLSearchParams({ sok: realLines(a).join(" "), treffPerSide: "1", utkoordsys: "4258" });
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
/** Nærmeste målestasjon som måler både nedbør og temperatur per døgn (ellers den nærmeste med nedbør) */
async function nearestStation(lat: number, lon: number) {
  const near = async (el: string) => {
    const q = new URLSearchParams({ types: "SensorSystem", geometry: `nearest(POINT(${lon} ${lat}))`, nearestmaxcount: "15", elements: el, validtime: "now" });
    return ((await frost(`/sources/v0.jsonld?${q}`))?.data ?? []) as { id: string; shortName?: string; name?: string; distance?: number }[];
  };
  const [rain, temp] = await Promise.all([near(ELEMENTS[0]), near(ELEMENTS[2])]);
  const withTemp = new Set(temp.map((x) => String(x.id)));
  const s = rain.find((x) => withTemp.has(String(x.id))) ?? rain[0];
  return s ? { id: String(s.id), name: String(s.shortName || s.name || s.id), distanceKm: typeof s.distance === "number" ? Math.round(s.distance * 10) / 10 : null } : null;
}

/** Nærmeste stasjon som måler skydekke (helst) eller soltimer per døgn – til værikonene på tørre dager */
async function nearestSkyStation(lat: number, lon: number) {
  const near = async (el: string) => {
    const q = new URLSearchParams({ types: "SensorSystem", geometry: `nearest(POINT(${lon} ${lat}))`, nearestmaxcount: "5", elements: el, validtime: "now" });
    try { return ((await frost(`/sources/v0.jsonld?${q}`))?.data ?? []) as { id: string; shortName?: string; name?: string; distance?: number }[]; } catch { return []; }
  };
  const [cloud, sun] = await Promise.all([near("mean(cloud_area_fraction P1D)"), near("sum(duration_of_sunshine P1D)")]);
  const s = cloud[0] ?? sun[0];
  return s ? { station: String(s.id), name: String(s.shortName || s.name || s.id), distanceKm: typeof s.distance === "number" ? Math.round(s.distance * 10) / 10 : null, at: new Date().toISOString() } : null;
}

const OSLO_DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" });
const OSLO_HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hour: "2-digit", hourCycle: "h23" });
// MET krever at klienten identifiserer seg med navn og kontaktadresse (vilkårene for api.met.no)
const MET_UA = "Restoq/1.0 (+https://restoq.no; APX Capital AS)";

/** Koordinatene til stedet: fra Frost-oppsettet hvis det finnes, ellers slås adressen opp (lagres i 30 dager) */
async function ensureGeo(orgId: number, doc: WeatherDoc): Promise<{ lat: number; lon: number; address: string } | null> {
  if (doc.place) return { lat: doc.place.lat, lon: doc.place.lon, address: doc.place.address };
  if (doc.geo && Date.now() - new Date(doc.geo.at).getTime() < 30 * 864e5) return doc.geo;
  const orgnr = String((await (await db()).query("SELECT orgnr FROM orgs WHERE id = $1", [orgId])).rows[0]?.orgnr ?? "");
  const addr = await placeAddress(orgnr);
  if (!addr) throw new Error("Fant ikke adressen i Enhetsregisteret (sjekk org.nr. på kunden).");
  const pt = await geocode(addr);
  if (!pt) throw new Error(`Fant ikke koordinater for ${addrText(addr)}.`);
  doc.geo = { address: addrText(addr), lat: pt.lat, lon: pt.lon, at: new Date().toISOString() };
  return doc.geo;
}

type MetStep = { time: string; data: { instant: { details: { air_temperature?: number; wind_speed?: number } };
  next_1_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } };
  next_6_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number; air_temperature_max?: number; air_temperature_min?: number } } } };

/** Gjør timeserien fra Locationforecast om til dager i norsk tid: maks/min temperatur, nedbør, vind og symbolet midt på dagen */
export function forecastDays(series: MetStep[]): ForecastDay[] {
  const by: Record<string, { t: number[]; w: number[]; rain: number; rainTo: number; sym: { h: number; s: string }[] }> = {};
  for (const st of series) {
    const t = new Date(st.time); const day = OSLO_DAY.format(t), h = Number(OSLO_HOUR.format(t));
    const b = (by[day] ??= { t: [], w: [], rain: 0, rainTo: 0, sym: [] });
    const d = st.data;
    if (d.instant.details.air_temperature != null) b.t.push(d.instant.details.air_temperature);
    if (d.instant.details.wind_speed != null) b.w.push(d.instant.details.wind_speed);
    if (d.next_6_hours?.details?.air_temperature_max != null) b.t.push(d.next_6_hours.details.air_temperature_max);
    if (d.next_6_hours?.details?.air_temperature_min != null) b.t.push(d.next_6_hours.details.air_temperature_min);
    // Nedbør: timesverdier der de finnes; ellers 6-timersverdien, uten å telle samme timer to ganger
    const ms = t.getTime();
    if (d.next_1_hours?.details?.precipitation_amount != null) { if (ms >= b.rainTo) { b.rain += d.next_1_hours.details.precipitation_amount; b.rainTo = ms + 36e5; } }
    else if (d.next_6_hours?.details?.precipitation_amount != null && ms >= b.rainTo) { b.rain += d.next_6_hours.details.precipitation_amount; b.rainTo = ms + 6 * 36e5; }
    const s = d.next_1_hours?.summary?.symbol_code ?? d.next_6_hours?.summary?.symbol_code;
    if (s) b.sym.push({ h, s });
  }
  return Object.entries(by).sort(([a], [b]) => a.localeCompare(b)).map(([date, b]) => {
    // Symbolet nærmest kl. 14 (når serveringen er i gang); dagsymboler foretrekkes framfor natt
    const sym = b.sym.slice().sort((x, y) => Math.abs(x.h - 14) - Math.abs(y.h - 14))[0]?.s ?? null;
    return { date, tmax: b.t.length ? Math.round(Math.max(...b.t) * 10) / 10 : null, tmin: b.t.length ? Math.round(Math.min(...b.t) * 10) / 10 : null,
      rain: Math.round(b.rain * 10) / 10, wind: b.w.length ? Math.round(Math.max(...b.w) * 10) / 10 : null, symbol: sym };
  });
}

/** Værvarselet for stedet (MET Locationforecast, åpent API uten nøkkel). Hentes på nytt først når MET sier at det er utløpt. */
export async function getForecast(orgId: number): Promise<WeatherDoc> {
  const doc = await getDoc(orgId);
  // Org.nr. endret siden sist (f.eks. lagt inn etter en feil): glem stedet og varselet og slå opp på nytt
  const orgnr = String((await (await db()).query("SELECT orgnr FROM orgs WHERE id = $1", [orgId])).rows[0]?.orgnr ?? "").replace(/\D/g, "");
  const key = `${orgnr}:v2`; // v2: nytt adressevalg (hopper over «c/o»)
  if ((doc.orgnr ?? "") !== key && !doc.place) { doc.geo = null; doc.forecast = undefined; }
  doc.orgnr = key;
  if (doc.forecast && new Date(doc.forecast.expires).getTime() > Date.now()) return doc;
  try {
    const g = await ensureGeo(orgId, doc);
    if (!g) throw new Error("Fant ikke stedet.");
    // MET ber om maks fire desimaler i koordinatene (bedre hurtigbuffer hos dem)
    const q = new URLSearchParams({ lat: g.lat.toFixed(4), lon: g.lon.toFixed(4) });
    const r = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?${q}`, { headers: { "User-Agent": MET_UA, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`MET svarte ${r.status}.`);
    const j = await r.json();
    const exp = Date.parse(r.headers.get("expires") ?? "");
    doc.forecast = {
      at: new Date().toISOString(),
      // Minst 30 minutter mellom hver henting, uansett hva MET svarer
      expires: new Date(Math.max(Number.isFinite(exp) ? exp : 0, Date.now() + 30 * 6e4)).toISOString(),
      updated: j?.properties?.meta?.updated_at ?? null,
      days: forecastDays(j?.properties?.timeseries ?? []),
    };
    doc.forecastError = null;
  } catch (e) {
    doc.forecastError = e instanceof Error ? e.message : String(e);
    // Prøv igjen om 15 minutter, ikke ved hver sidevisning
    if (doc.forecast) doc.forecast.expires = new Date(Date.now() + 15 * 6e4).toISOString();
    else doc.forecast = { at: new Date().toISOString(), expires: new Date(Date.now() + 15 * 6e4).toISOString(), updated: null, days: [] };
  }
  await putDoc(orgId, doc);
  return doc;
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
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const add = (d: string, n: number) => ymd(new Date(Date.parse(d + "T00:00:00Z") + n * 864e5));
    const today = ymd(new Date());
    // Første gang (eller når historikken mangler): hent bakover HIST_DAYS dager, i biter på ett år
    const histTarget = add(today, -HIST_DAYS);
    const ranges: [string, string][] = [];
    if (!doc.histFrom || doc.histFrom > histTarget) {
      const stop = doc.histFrom && doc.histFrom > histTarget ? doc.histFrom : add(today, -days);
      for (let f = histTarget; f < stop; f = add(f, 365)) ranges.push([f, add(f, 365) < stop ? add(f, 365) : stop]);
    }
    ranges.push([add(today, -days), add(today, 1)]);
    let n = 0;
    const put = (row: { referenceTime: string; observations: { elementId: string; value: number }[] }, extra: boolean) => {
      // Døgnverdiene gjelder døgnet som starter på referansetidspunktet (06 UTC for nedbør); datoen brukes som dag
      const day = String(row.referenceTime).slice(0, 10);
      const cur: WeatherDay = doc.days[day] ?? { rain: null, temp: null, tmax: null };
      for (const o of row.observations ?? []) {
        if (!extra) {
          if (o.elementId === ELEMENTS[0]) cur.rain = o.value;
          else if (o.elementId === ELEMENTS[1]) cur.temp = o.value;
          else if (o.elementId === ELEMENTS[2]) cur.tmax = o.value;
        } else if (EXTRA[o.elementId]) (cur as Record<string, unknown>)[EXTRA[o.elementId]] = o.value;
      }
      doc.days[day] = cur;
      return day;
    };
    for (const [f, t] of ranges) {
      const q = new URLSearchParams({ sources: doc.place.station, referencetime: `${f}/${t}`, elements: ELEMENTS.join(","), timeoffsets: "default", levels: "default" });
      const j = await frost(`/observations/v0.jsonld?${q}`);
      for (const row of (j?.data ?? [])) { put(row, false); n++; }
      // Tilleggsverdier: feil her (stasjonen måler ikke det) skal ikke stoppe hentingen
      try {
        const qx = new URLSearchParams({ sources: doc.place.station, referencetime: `${f}/${t}`, elements: Object.keys(EXTRA).join(","), timeoffsets: "default", levels: "default" });
        const jx = await frost(`/observations/v0.jsonld?${qx}`);
        for (const row of (jx?.data ?? [])) put(row, true);
      } catch { /* ingen tilleggsverdier for stasjonen */ }
    }
    if (!doc.histFrom || doc.histFrom > histTarget) doc.histFrom = histTarget;
    // Skydekke og sol fra nærmeste stasjon som måler det, for dager der nedbørsstasjonen mangler dem
    try {
      if (doc.sky === undefined || (doc.sky && Date.now() - new Date(doc.sky.at).getTime() > 30 * 864e5)) { doc.sky = await nearestSkyStation(doc.place.lat, doc.place.lon); doc.skyFrom = undefined; }
      if (doc.sky && doc.sky.station !== doc.place.station) {
        const sr: [string, string][] = [];
        if (!doc.skyFrom || doc.skyFrom > histTarget) { const stop = add(today, -days); for (let f = histTarget; f < stop; f = add(f, 365)) sr.push([f, add(f, 365) < stop ? add(f, 365) : stop]); }
        sr.push([add(today, -days), add(today, 1)]);
        for (const [f, t] of sr) {
          const q = new URLSearchParams({ sources: doc.sky.station, referencetime: `${f}/${t}`, elements: "mean(cloud_area_fraction P1D),sum(duration_of_sunshine P1D)", timeoffsets: "default", levels: "default" });
          const j = await frost(`/observations/v0.jsonld?${q}`);
          for (const row of (j?.data ?? []) as { referenceTime: string; observations: { elementId: string; value: number }[] }[]) {
            const day = String(row.referenceTime).slice(0, 10), cur = doc.days[day]; if (!cur) continue;
            for (const o of row.observations ?? []) {
              if (o.elementId.startsWith("mean(cloud") && cur.cloud == null) cur.cloud = o.value;
              else if (o.elementId.startsWith("sum(duration_of_sunshine") && cur.sun == null) cur.sun = o.value;
            }
          }
        }
        doc.skyFrom = histTarget;
      }
    } catch { /* skydekke er bare til ikonene; feil her skal ikke stoppe hentingen */ }
    doc.lastOk = new Date().toISOString(); doc.lastError = null;
    await putDoc(orgId, doc);
    return { days: n, station: doc.place.stationName };
  } catch (e) {
    doc.lastError = e instanceof Error ? e.message : String(e);
    await putDoc(orgId, doc);
    throw e;
  }
}
