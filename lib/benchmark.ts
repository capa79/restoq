// Benchmark mot andre restauranter: offentlige årsregnskap fra Regnskapsregisteret (Brønnøysundregistrene) for
// virksomheter med samme næringskode (SN2025, f.eks. 56.110 Drift av restauranter) i samme kommune, i et omsetningsbånd rundt kundens egen omsetning.
// Kundens egne tall er de siste 12 hele månedene i resultatregnskapet i Restoq (P/L), ellers siste årsregnskap.
//
// Regnskapsregisteret gir bare hovedtall: driftsinntekter, lønnskostnad, sum driftskostnader, driftsresultat og
// resultat før skatt. Varekostnad og EBITDA finnes ikke der, så de sammenlignes ikke. Marginer sammenlignes i
// prosentpoeng, ikke som prosent av prosent.
import { db } from "./db";
import { computeStatement, type Statement } from "./pl/compute";

const ENH = "https://data.brreg.no/enhetsregisteret/api";
const REGN = "https://data.brreg.no/regnskapsregisteret/regnskap";
const COL = "bench", ID = "result";
const MAX_SCAN = 2000, MIN_PEERS = 8;

type Enhet = { organisasjonsnummer: string; navn: string; registreringsdatoEnhetsregisteret?: string; antallAnsatte?: number; harRegistrertAntallAnsatte?: boolean; naeringskode1?: { kode: string; beskrivelse: string }; forretningsadresse?: { kommunenummer?: string; kommune?: string }; konkurs?: boolean; underAvvikling?: boolean; underTvangsavviklingEllerTvangsopplosning?: boolean };
type Regnskap = { regnskapsperiode?: { fraDato: string; tilDato: string }; resultatregnskapResultat?: { ordinaertResultatFoerSkattekostnad?: number; driftsresultat?: { driftsresultat?: number; driftsinntekter?: { sumDriftsinntekter?: number }; driftskostnad?: { loennskostnad?: number; sumDriftskostnad?: number } } } };
export type Figures = { year: number | null; months: number; revenue: number; ebit: number | null; wages: number | null; ebt: number | null; employees: number | null };
type Peer = Figures & { orgnr: string };
export type Metric = { key: string; label: string; unit: "kr" | "pct"; mine: number | null; p25: number | null; p50: number | null; p75: number | null; higherIsBetter: boolean; diff: number | null };
export type Benchmark = {
  at: string; status: "ok" | "few" | "error"; error?: string;
  naering: { kode: string; beskrivelse: string } | null; kommune: string | null; year: number | null;
  band: { min: number; max: number } | null; peers: number; scanned: number;
  mine: Figures & { source: "pl" | "brreg"; label: string } | null; metrics: Metric[];
};

const get = async (url: string) => {
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r || !r.ok) return null;
  return r.json().catch(() => null);
};
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const months = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / (30.44 * 864e5)));

/** Siste årsregnskap for et organisasjonsnummer (det med senest sluttdato) */
async function latestAccounts(orgnr: string, employees: number | null): Promise<Figures | null> {
  const j = (await get(`${REGN}/${orgnr}`)) as Regnskap[] | null;
  if (!Array.isArray(j) || !j.length) return null;
  const r = [...j].sort((a, b) => String(b.regnskapsperiode?.tilDato).localeCompare(String(a.regnskapsperiode?.tilDato)))[0];
  const rr = r.resultatregnskapResultat, dr = rr?.driftsresultat, per = r.regnskapsperiode;
  const revenue = n(dr?.driftsinntekter?.sumDriftsinntekter);
  if (!per || revenue == null || revenue <= 0) return null;
  return { year: Number(per.tilDato.slice(0, 4)), months: months(per.fraDato, per.tilDato), revenue, ebit: n(dr?.driftsresultat), wages: n(dr?.driftskostnad?.loennskostnad), ebt: n(rr?.ordinaertResultatFoerSkattekostnad), employees };
}

/** Kundens egne tall: siste 12 hele måneder fra resultatregnskapene i Restoq (nyeste regnskap gjelder per måned) */
async function ownFromPl(orgId: number): Promise<(Figures & { label: string }) | null> {
  const { rows } = await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'pl' ORDER BY updated_at ASC", [orgId]);
  const byMonth: Record<string, { rev: number; ebit: number; wages: number; ebt: number }> = {};
  for (const r of rows) {
    const st = (r.data as { statement?: Statement }).statement;
    if (!st?.periods?.length) continue;
    const calc = computeStatement(st);
    st.periods.forEach((p, i) => {
      if (!p.from || !p.to || p.from.slice(0, 7) !== p.to.slice(0, 7)) return; // bare hele enkeltmåneder
      const c = calc.periods[i];
      if (!c || c.empty) return;
      byMonth[p.from.slice(0, 7)] = { rev: c.totals.driftsinntekter, ebit: c.totals.driftsresultat, wages: c.groups.lonn, ebt: c.totals.resultat_for_skatt };
    });
  }
  const thisMonth = new Date().toISOString().slice(0, 7);
  const keys = Object.keys(byMonth).filter((k) => k < thisMonth).sort().slice(-12);
  if (keys.length < 3) return null;
  const sum = (f: (x: (typeof byMonth)[string]) => number) => keys.reduce((s, k) => s + f(byMonth[k]), 0);
  const rev = sum((x) => x.rev);
  if (rev <= 0) return null;
  const fmt = (k: string) => `${["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"][Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`;
  return { year: Number(keys[keys.length - 1].slice(0, 4)), months: keys.length, revenue: rev, ebit: sum((x) => x.ebit), wages: sum((x) => x.wages), ebt: sum((x) => x.ebt), employees: null, label: `${fmt(keys[0])}–${fmt(keys[keys.length - 1])} (P/L i Restoq)` };
}

const quant = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};

/** Regner ut benchmarken på nytt (tar typisk 20–60 sekunder første gang; oppslagene i registrene er åpne og uten nøkkel) */
export async function buildBenchmark(orgId: number): Promise<Benchmark> {
  const base: Benchmark = { at: new Date().toISOString(), status: "error", naering: null, kommune: null, year: null, band: null, peers: 0, scanned: 0, mine: null, metrics: [] };
  const orgnr = String((await (await db()).query("SELECT orgnr FROM orgs WHERE id = $1", [orgId])).rows[0]?.orgnr ?? "").replace(/\D/g, "");
  if (orgnr.length !== 9) return { ...base, error: "Kunden mangler organisasjonsnummer (legges inn i /admin → Kunder)." };
  const me = (await get(`${ENH}/enheter/${orgnr}`)) as Enhet | null;
  const kode = me?.naeringskode1?.kode, kommune = me?.forretningsadresse?.kommunenummer;
  if (!me || !kode || !kommune) return { ...base, error: "Fant ikke næringskode og kommune i Enhetsregisteret." };
  base.naering = { kode, beskrivelse: me.naeringskode1!.beskrivelse };
  base.kommune = me.forretningsadresse?.kommune ?? kommune;

  // Egne tall: P/L i Restoq (siste 12 hele måneder), ellers siste årsregnskap i Regnskapsregisteret
  const pl = await ownFromPl(orgId);
  const brregOwn = await latestAccounts(orgnr, me.antallAnsatte ?? null);
  const mine = pl && pl.months >= 6 ? { ...pl, employees: me.antallAnsatte ?? null, source: "pl" as const }
    : brregOwn ? { ...brregOwn, source: "brreg" as const, label: `Årsregnskap ${brregOwn.year}${brregOwn.months < 12 ? ` (${brregOwn.months} mnd)` : ""} (Regnskapsregisteret)` }
    : pl ? { ...pl, employees: me.antallAnsatte ?? null, source: "pl" as const } : null;
  base.mine = mine;

  // Virksomheter med samme næringskode i samme kommune (aksjeselskaper som ikke er konkurs eller under avvikling)
  const list: Enhet[] = [];
  // Bare selskaper registrert før forrige år startet: nyere selskaper har ikke et helt årsregnskap å sammenligne med
  const cutoff = `${new Date().getFullYear() - 1}-01-01`;
  for (let page = 0; page < MAX_SCAN / 100; page++) {
    const q = new URLSearchParams({ naeringskode: kode, kommunenummer: kommune, organisasjonsform: "AS", konkurs: "false", underAvvikling: "false", size: "100", page: String(page) });
    const j = await get(`${ENH}/enheter?${q}`);
    const e = (j?._embedded?.enheter ?? []) as Enhet[];
    list.push(...e.filter((x) => x.organisasjonsnummer !== orgnr && !x.underTvangsavviklingEllerTvangsopplosning && (!x.registreringsdatoEnhetsregisteret || x.registreringsdatoEnhetsregisteret < cutoff)));
    if (e.length < 100) break;
  }
  base.scanned = list.length;
  const peers: Peer[] = [];
  for (let i = 0; i < list.length; i += 8) {
    const got = await Promise.all(list.slice(i, i + 8).map(async (x) => { const f = await latestAccounts(x.organisasjonsnummer, x.harRegistrertAntallAnsatte === false ? null : x.antallAnsatte ?? null); return f ? { ...f, orgnr: x.organisasjonsnummer } : null; }));
    peers.push(...(got.filter(Boolean) as Peer[]));
  }
  // Samme regnskapsår for alle: det året flest har levert, og bare hele år
  const years: Record<number, number> = {};
  for (const p of peers) if (p.year && p.months >= 11) years[p.year] = (years[p.year] ?? 0) + 1;
  const year = Number(Object.entries(years).sort((a, b) => b[1] - a[1] || Number(b[0]) - Number(a[0]))[0]?.[0] ?? 0) || null;
  base.year = year;
  const sameYear = peers.filter((p) => p.year === year && p.months >= 11);
  // Omsetningsbånd rundt egen omsetning (×½–×2), utvides til ×⅓–×3 og deretter alle hvis for få
  const rev = mine ? (mine.revenue / mine.months) * 12 : null;
  let pool = sameYear, band: Benchmark["band"] = null;
  if (rev && rev > 0) for (const f of [2, 3]) {
    const inBand = sameYear.filter((p) => p.revenue >= rev / f && p.revenue <= rev * f);
    if (inBand.length >= MIN_PEERS) { pool = inBand; band = { min: Math.round(rev / f), max: Math.round(rev * f) }; break; }
  }
  base.band = band; base.peers = pool.length;
  if (!pool.length) return { ...base, status: "few", error: "Fant ingen sammenlignbare årsregnskap." };

  const pct = (a: number | null, b: number | null) => (a == null || b == null || !b ? null : (a / b) * 100);
  const mk = (key: string, label: string, unit: Metric["unit"], higherIsBetter: boolean, own: number | null, vals: (number | null)[]): Metric => {
    const v = vals.filter((x): x is number => x != null && Number.isFinite(x));
    const p50 = quant(v, 0.5);
    // Kroner: avvik i prosent av medianen. Marginer: avvik i prosentpoeng.
    const diff = own == null || p50 == null ? null : unit === "kr" ? (p50 ? ((own - p50) / Math.abs(p50)) * 100 : null) : own - p50;
    return { key, label, unit, mine: own, p25: quant(v, 0.25), p50, p75: quant(v, 0.75), higherIsBetter, diff };
  };
  const ownRev12 = mine ? (mine.revenue / mine.months) * 12 : null;
  const metrics: Metric[] = [
    mk("revenue", "Driftsinntekter (per år)", "kr", true, ownRev12, pool.map((p) => p.revenue)),
    mk("ebitMargin", "Driftsmargin (driftsresultat i % av driftsinntekter)", "pct", true, mine ? pct(mine.ebit, mine.revenue) : null, pool.map((p) => pct(p.ebit, p.revenue))),
    mk("wagePct", "Lønnskostnad i % av driftsinntekter", "pct", false, mine ? pct(mine.wages, mine.revenue) : null, pool.map((p) => pct(p.wages, p.revenue))),
    mk("ebtMargin", "Resultat før skatt i % av driftsinntekter", "pct", true, mine ? pct(mine.ebt, mine.revenue) : null, pool.map((p) => pct(p.ebt, p.revenue))),
  ];
  // Omsetning per ansatt bare når både kunden og nok av de andre har registrert antall ansatte
  const perEmp = pool.filter((p) => p.employees && p.employees > 0).map((p) => p.revenue / p.employees!);
  if (perEmp.length >= MIN_PEERS && mine?.employees) metrics.push(mk("revPerEmployee", "Driftsinntekter per ansatt", "kr", true, ownRev12! / mine.employees, perEmp));
  return { ...base, status: pool.length >= MIN_PEERS ? "ok" : "few", metrics };
}

const building = new Map<number, Promise<void>>();
/** Lagret benchmark (fornyes etter 14 dager i bakgrunnen); null mens den regnes ut første gang */
export async function getBenchmark(orgId: number, force = false): Promise<{ bench: Benchmark | null; building: boolean }> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, COL, ID])).rows[0];
  const bench = (r?.data as Benchmark) ?? null;
  const old = !bench || force || Date.now() - Date.parse(bench.at) > 14 * 864e5 || (bench.status === "error" && Date.now() - Date.parse(bench.at) > 36e5);
  if (old && !building.has(orgId)) {
    const p = buildBenchmark(orgId)
      .then(async (b) => {
        await (await db()).query(`INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, COL, ID, JSON.stringify(b)]);
      })
      .catch(() => {})
      .finally(() => building.delete(orgId));
    building.set(orgId, p);
  }
  return { bench, building: building.has(orgId) };
}
