// Simulert Tripletex for demokunden: svarer på de samme kallene som det ekte API-et (saldobalanse, kontoplan, mva-koder),
// med en fiktiv hovedbok etter Norsk Standard kontoplan (NS 4102). Salget per måned følger kassetallene i demoen
// (docs pos/katria), så Oversikt, Økonomi, P/L, balanse, budsjett og nøkkeltall henger sammen. Alt er oppdiktet.
// Ingenting skrives: alle kall som ville endret noe i Tripletex, avvises.
import { db } from "./db";

const OPENED = "2024-01-01"; // demostedet åpnet
const SEASON = [0.82, 0.9, 0.97, 1.0, 1.04, 1.02, 0.8, 0.92, 1.0, 1.02, 1.06, 1.24];
const osloToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
const dms = (d: string) => Date.parse(d + "T00:00:00Z");
const addD = (d: string, n: number) => new Date(dms(d) + n * 864e5).toISOString().slice(0, 10);
const daysIn = (k: string) => { const [y, m] = k.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const nextMonth = (k: string) => { let [y, m] = k.split("-").map(Number); m++; if (m > 12) { m = 1; y++; } return `${y}-${String(m).padStart(2, "0")}`; };
const rng = (seed: number) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };

type Acc = { no: number; name: string; vat?: number };
// Resultatkontoer: beløp per måned (positivt = som i et vanlig resultatregnskap), ut fra salget S og måneden
type PlAcc = Acc & { amt: (S: number, mon: number, r: () => number, loan: number) => number };
const PL: PlAcc[] = [
  { no: 3000, name: "Salg servering mat, høy sats", vat: 3, amt: (S) => S * 0.54 },
  { no: 3010, name: "Salg drikkevarer alkohol, høy sats", vat: 3, amt: (S) => S * 0.31 },
  { no: 3020, name: "Salg alkoholfrie drikker, høy sats", vat: 3, amt: (S) => S * 0.07 },
  { no: 3100, name: "Salg take away mat, middels sats", vat: 31, amt: (S) => S * 0.08 },
  { no: 3900, name: "Annen driftsinntekt", amt: (_S, _m, r) => (r() < 0.25 ? Math.round(1500 + r() * 4000) : 0) },
  { no: 4000, name: "Varekjøp mat", vat: 11, amt: (S, _m, r) => S * 0.62 * 0.315 * (0.95 + r() * 0.1) },
  { no: 4010, name: "Varekjøp drikkevarer alkohol", vat: 1, amt: (S, _m, r) => S * 0.31 * 0.27 * (0.95 + r() * 0.1) },
  { no: 4020, name: "Varekjøp alkoholfrie drikker", vat: 11, amt: (S, _m, r) => S * 0.07 * 0.22 * (0.95 + r() * 0.1) },
  { no: 4990, name: "Beholdningsendring varer", amt: (_S, _m, r) => Math.round((r() - 0.5) * 14000) },
  { no: 5000, name: "Lønn til ansatte", amt: (S, _m, r) => S * 0.235 * (0.97 + r() * 0.06) },
  { no: 5020, name: "Feriepenger", amt: (S) => S * 0.235 * 0.12 },
  { no: 5400, name: "Arbeidsgiveravgift", amt: (S) => S * 0.235 * 1.12 * 0.141 },
  { no: 5420, name: "Innberetningspliktig pensjonskostnad (OTP)", amt: (S) => S * 0.235 * 0.02 },
  { no: 5900, name: "Annen personalkostnad", amt: (_S, _m, r) => 2500 + r() * 2500 },
  { no: 6010, name: "Avskrivning inventar og kjøkkenutstyr", amt: () => 7500 },
  { no: 6300, name: "Leie lokaler", amt: () => 68000 },
  { no: 6340, name: "Lys og varme", amt: (_S, m) => 11000 * [1.6, 1.5, 1.2, 1.0, 0.8, 0.6, 0.6, 0.6, 0.8, 1.0, 1.3, 1.6][m] },
  { no: 6360, name: "Renhold", amt: () => 7500 },
  { no: 6390, name: "Renovasjon og avfall", amt: () => 3200 },
  { no: 6440, name: "Leie kassasystem og betalingsterminaler", amt: () => 3900 },
  { no: 6540, name: "Inventar og småanskaffelser", amt: (S, _m, r) => S * 0.012 * (0.5 + r()) },
  { no: 6560, name: "Rekvisita og emballasje", amt: (S) => S * 0.009 },
  { no: 6600, name: "Reparasjon og vedlikehold", amt: (_S, _m, r) => 2000 + r() * 9000 },
  { no: 6700, name: "Regnskapshonorar", amt: () => 11500 },
  { no: 6705, name: "Revisjonshonorar", amt: (_S, m) => (m === 2 ? 28000 : 0) },
  { no: 6800, name: "Kontorrekvisita", amt: () => 900 },
  { no: 6810, name: "Programvare og abonnementer", amt: () => 4800 },
  { no: 6900, name: "Telefon og internett", amt: () => 1400 },
  { no: 7140, name: "Reisekostnad", amt: (_S, _m, r) => r() * 1600 },
  { no: 7320, name: "Reklamekostnad", amt: (S) => S * 0.01 },
  { no: 7350, name: "Representasjon", amt: (_S, _m, r) => 800 + r() * 1400 },
  { no: 7500, name: "Forsikringspremie", amt: () => 3600 },
  { no: 7600, name: "Lisenser (TONO/GRAMO)", amt: () => 2100 },
  { no: 7770, name: "Bank- og kortgebyrer", amt: (S) => S * 0.014 },
  { no: 8040, name: "Renteinntekt bank", amt: () => 250 },
  { no: 8150, name: "Rentekostnad banklån", amt: (_S, _m, _r, loan) => (loan * 0.065) / 12 },
];
const BAL: Acc[] = [
  { no: 1200, name: "Inventar og kjøkkenutstyr" }, { no: 1460, name: "Varelager" }, { no: 1500, name: "Kundefordringer" },
  { no: 1700, name: "Forskuddsbetalt husleie" }, { no: 1920, name: "Bankinnskudd" }, { no: 1950, name: "Bankinnskudd for skattetrekk" },
  { no: 2000, name: "Aksjekapital" }, { no: 2050, name: "Annen egenkapital" }, { no: 2240, name: "Pantelån" },
  { no: 2400, name: "Leverandørgjeld" }, { no: 2600, name: "Forskuddstrekk" }, { no: 2700, name: "Utgående merverdiavgift" },
  { no: 2710, name: "Inngående merverdiavgift" }, { no: 2770, name: "Skyldig arbeidsgiveravgift" }, { no: 2940, name: "Skyldige feriepenger" },
  { no: 2990, name: "Annen påløpt kostnad" },
];
const INCOME = (no: number) => no >= 3000 && no < 4000 || no >= 8000 && no < 8100;
const loanAt = (d: string) => Math.max(0, 600000 - 10000 * Math.max(0, (dms(d) - dms(OPENED)) / (30.44 * 864e5)));

type Ledger = { months: string[]; S: Record<string, number>; Sfull: Record<string, number>; pl: Record<string, Map<number, number>>; today: string };
const cache = new Map<number, { at: number; l: Ledger }>();

/** Salget per måned: kassetallene der måneden er dekket, ellers et anslag med samme nivå, sesong og 7 % årlig vekst */
async function ledger(orgId: number): Promise<Ledger> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.l;
  const today = osloToday();
  const r0 = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'pos' AND id = 'katria'", [orgId])).rows[0];
  const days = ((r0?.data?.days ?? {}) as Record<string, { net?: number | null }>);
  const sum: Record<string, { v: number; n: number }> = {};
  for (const [d, x] of Object.entries(days)) if (x?.net != null) { const k = d.slice(0, 7); (sum[k] ??= { v: 0, n: 0 }).v += x.net; sum[k].n++; }
  const curK = today.slice(0, 7);
  const full = Object.entries(sum).filter(([k, x]) => k !== curK && x.n >= daysIn(k) - 1);
  const yearsAgo = (k: string) => (dms(today) - dms(k + "-15")) / (365 * 864e5);
  const base = full.length ? full.reduce((s, [k, x]) => s + (x.v * daysIn(k) / x.n) / SEASON[Number(k.slice(5)) - 1] * Math.pow(1.07, yearsAgo(k)), 0) / full.length : 560000;
  const months: string[] = [];
  for (let k = OPENED.slice(0, 7); k <= curK; k = nextMonth(k)) months.push(k);
  const S: Record<string, number> = {}, Sfull: Record<string, number> = {}, pl: Record<string, Map<number, number>> = {};
  for (const k of months) {
    const x = sum[k];
    const mon = Number(k.slice(5)) - 1;
    const posted = k === curK ? (Number(today.slice(8)) - 1) / daysIn(k) : 1; // inneværende måned: ført til og med i går
    const est = base * SEASON[mon] * Math.pow(1 / 1.07, Math.max(0, yearsAgo(k))) * posted;
    // Første halvår etter åpning: lavere salg mens stedet bygger seg opp
    const ramp = (dms(k + "-01") - dms(OPENED)) / (30.44 * 864e5) < 4 ? 0.8 : 1;
    S[k] = Math.round(x && (k === curK || x.n >= daysIn(k) - 1) ? x.v * (k === curK ? posted * daysIn(k) / Math.max(1, x.n) : daysIn(k) / x.n) : est * ramp);
    Sfull[k] = posted >= 0.2 ? Math.round(S[k] / posted) : Math.round(base * SEASON[mon] * Math.pow(1 / 1.07, Math.max(0, yearsAgo(k))) * ramp);
    const r = rng(Number(k.replace("-", "")) * 97 + orgId);
    const loan = loanAt(k + "-01");
    const m = new Map<number, number>();
    for (const a of PL) {
      const fixedScale = a.no >= 3000 && a.no < 3900 || a.no >= 4000 && a.no < 4990 || [5000, 5020, 5400, 5420, 6540, 6560, 7320, 7770].includes(a.no) ? 1 : posted;
      const v = Math.round(a.amt(S[k], mon, r, loan) * fixedScale);
      if (v) m.set(a.no, INCOME(a.no) ? -v : v); // som i Tripletex: inntekt kredit (minus), kostnad debet (pluss)
    }
    pl[k] = m;
  }
  const l = { months, S, Sfull, pl, today };
  cache.set(orgId, { at: Date.now(), l });
  return l;
}

/** Bevegelse på en resultatkonto fra og med `from` til og med `to` (dagene i en måned får like stor del) */
function plChange(l: Ledger, no: number, from: string, to: string) {
  let v = 0;
  for (const k of l.months) {
    const a = l.pl[k].get(no);
    if (!a) continue;
    const s = k + "-01", e = addD(nextMonth(k) + "-01", -1);
    const lo = from > s ? from : s, hi = to < e ? to : e;
    if (hi < lo) continue;
    v += (a * ((dms(hi) - dms(lo)) / 864e5 + 1)) / daysIn(k);
  }
  return v;
}
const plYtd = (l: Ledger, d: string) => PL.reduce((s, a) => s + plChange(l, a.no, d.slice(0, 4) + "-01-01", d), 0);
const monthOf = (l: Ledger, d: string) => { const k = d.slice(0, 7); return l.pl[k] ? k : l.months[l.months.length - 1]; };

/** Saldo på balansekontoene ved slutten av dag `d` (debet pluss). Banken er det som får balansen til å gå opp. */
function balanceAtDate(l: Ledger, d: string): Map<number, number> {
  const out = new Map<number, number>();
  if (d < OPENED) return out;
  const k = monthOf(l, d), mon = Number(k.slice(5)) - 1;
  const g = (no: number) => l.pl[k].get(no) ?? 0;
  const r = rng(Number(d.replace(/-/g, "")) + 11);
  const months = (dms(d) - dms(OPENED)) / (30.44 * 864e5);
  const lonn = g(5000), varer = g(4000) + g(4010) + g(4020);
  // Tidligere års resultat er overført til annen egenkapital
  let prior = 0;
  for (let y = Number(OPENED.slice(0, 4)); y < Number(d.slice(0, 4)); y++) prior += plYtd(l, `${y}-12-31`);
  out.set(1200, 900000 - 7500 * months);
  out.set(1460, 98000 + r() * 16000);
  out.set(1500, 18000 + r() * 22000);
  out.set(1700, 85000);
  out.set(1950, lonn * 0.32);
  out.set(2000, -30000);
  out.set(2050, -450000 + prior);
  out.set(2240, -loanAt(d));
  out.set(2400, -varer * (0.35 + r() * 0.2));
  out.set(2600, -lonn * 0.32);
  out.set(2700, -(-(g(3000) + g(3010) + g(3020))) * 0.25 * (mon % 2 === 0 ? 1 : 1.9) - (-g(3100)) * 0.15);
  out.set(2710, varer * 0.18 * (mon % 2 === 0 ? 1 : 1.9));
  out.set(2770, -g(5400) * (mon % 2 === 0 ? 1 : 1.9));
  out.set(2940, -lonn * 0.12 * (((mon + 6) % 12) + 1));
  out.set(2990, -25000);
  const others = [...out.values()].reduce((s, v) => s + v, 0);
  out.set(1920, -others - plYtd(l, d));
  for (const [no, v] of out) out.set(no, Math.round(v));
  return out;
}

const ALL: Acc[] = [...BAL, ...PL].sort((a, b) => a.no - b.no);
const VAT = [
  { id: 1, number: "1", name: "Fradrag inngående avgift, høy sats", percentage: 25 },
  { id: 11, number: "11", name: "Fradrag inngående avgift, middels sats", percentage: 15 },
  { id: 3, number: "3", name: "Utgående avgift, høy sats", percentage: 25 },
  { id: 31, number: "31", name: "Utgående avgift, middels sats", percentage: 15 },
  { id: 0, number: "0", name: "Ingen avgiftsbehandling", percentage: 0 },
];

export class DemoTripletexError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Svarer som Tripletex-API-et for demokunden */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function demoTripletex(orgId: number, method: string, path: string): Promise<any> {
  const m = method.toUpperCase();
  const [p, qs] = path.split("?");
  const q = new URLSearchParams(qs ?? "");
  if (m !== "GET") throw new DemoTripletexError("Demokunden er koblet til et simulert regnskap. Ingenting sendes til Tripletex.");
  if (p === "/balanceSheet") {
    const l = await ledger(orgId);
    const from = q.get("dateFrom") ?? `${l.today.slice(0, 4)}-01-01`;
    // dateTo og accountNumberTo er «til og med ikke» i Tripletex. Tall finnes til og med i går.
    let to = addD(q.get("dateTo") ?? addD(l.today, 1), -1);
    const yesterday = addD(l.today, -1);
    if (to > yesterday) to = yesterday;
    const aFrom = Number(q.get("accountNumberFrom") ?? 0), aTo = Number(q.get("accountNumberTo") ?? 10000);
    const balOut = balanceAtDate(l, to), balIn = balanceAtDate(l, addD(from, -1));
    const values = ALL.filter((a) => a.no >= aFrom && a.no < aTo).map((a) => {
      if (a.no < 3000) {
        const o = balOut.get(a.no) ?? 0, i = balIn.get(a.no) ?? 0;
        return { account: { number: a.no, name: a.name }, balanceIn: i, balanceChange: o - i, balanceOut: o };
      }
      const c = Math.round(plChange(l, a.no, from, to) * 100) / 100;
      return { account: { number: a.no, name: a.name }, balanceIn: 0, balanceChange: c, balanceOut: c };
    }).filter((v) => v.balanceChange || v.balanceOut);
    return { fullResultSize: values.length, from: 0, count: values.length, values };
  }
  if (p === "/ledger/account") return { values: ALL.map((a) => ({ id: a.no, number: a.no, name: a.name, isInactive: false, vatType: a.vat != null ? VAT.find((v) => v.id === a.vat) ?? null : null })) };
  if (p === "/ledger/vatType") return { values: VAT };
  if (p === "/department") return { values: [{ id: 1, name: "Restaurant" }] };
  if (p === "/token/session/>whoAmI") return { value: { company: { id: 0 }, employee: { id: 0 } } };
  // Lønnsslipper, leverandørfakturaer, bilagsmottak, ansatte o.l.: ingen i det simulerte regnskapet
  if (/^\/(salary|supplierInvoice|ledger\/voucher|employee)/.test(p) && !/\/\d+/.test(p)) return { fullResultSize: 0, from: 0, count: 0, values: [] };
  throw new DemoTripletexError("Finnes ikke i det simulerte regnskapet for demokunden.", 404);
}

/** Budsjett per måned for et år ut fra den simulerte hovedboken (samme poster som P/L-budsjettet) */
export async function demoBudget(orgId: number, year: number, salesGrowth: number, costGrowth: number) {
  const l = await ledger(orgId);
  const base = String(year - 1);
  const keys = ["salg", "annen_inntekt", "varekost", "lonn", "lokaler", "other_opex", "avskrivning", "netto_finans"] as const;
  const lines = Object.fromEntries(keys.map((k) => [k, Array(12).fill(0)])) as Record<(typeof keys)[number], number[]>;
  for (let i = 0; i < 12; i++) {
    const k = `${base}-${String(i + 1).padStart(2, "0")}`;
    const S = l.Sfull[k] ?? l.Sfull[l.months[l.months.length - 1]];
    const r = rng(year * 100 + i);
    const g = (no: number) => { const a = PL.find((x) => x.no === no)!; return a.amt(S, i, r, loanAt(`${year}-${String(i + 1).padStart(2, "0")}-01`)); };
    const sum = (a: number, b: number) => PL.filter((x) => x.no >= a && x.no <= b).reduce((s, x) => s + g(x.no), 0);
    const h = (v: number) => Math.round(v / 100) * 100;
    lines.salg[i] = h(sum(3000, 3399) * salesGrowth);
    lines.annen_inntekt[i] = 0;
    lines.varekost[i] = h(sum(4000, 4989) * salesGrowth * 0.99);
    lines.lonn[i] = h(sum(5000, 5999) * salesGrowth * costGrowth);
    lines.lokaler[i] = h(sum(6300, 6399) * costGrowth);
    lines.other_opex[i] = h((sum(6100, 6299) + sum(6400, 7999)) * costGrowth);
    lines.avskrivning[i] = h(g(6010));
    lines.netto_finans[i] = h(g(8040) - g(8150));
  }
  return lines;
}
