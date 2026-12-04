// Nøkkeltall som på Proff (lønnsomhet, likviditet, soliditet) – regnet ut fra Tripletex:
// resultatet hittil i år og hele fjoråret (kontoklasse 3–8) og balansen (klasse 1–2) ved periodens start og slutt.
// Vurderingene (Meget god … Ikke tilfredsstillende) følger vanlige tommelfingerregler for norske foretak.
import { ttx } from "../tripletex";
import { db } from "../db";
import { GROUP_BY_ID, groupForAccount } from "./groups";
import { balanceAt } from "./balance";

type PlSum = { driftsinntekter: number; salg: number; ebitda: number; ebit: number; finansinntekt: number; finanskostnad: number; resultatForSkatt: number };
type BalSum = { eiendeler: number; omlop: number; kortsiktig: number; egenkapital: number; gjeld: number };
export type KeyFigures = {
  periods: { key: string; label: string; from: string; to: string; months: number }[];
  values: Record<string, (number | null)[]>;
  ratings: Record<"likviditet" | "lonnsomhet" | "soliditet", (string | null)[]>;
  pl: PlSum[]; balance: BalSum[]; balanceStart: (BalSum | null)[];
  fetchedAt: string;
};

const dayAfter = (d: string) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

/** Kontoene bak et periodesum (til feilsøking for administrator) */
export async function plAccounts(orgId: number, from: string, to: string) {
  const q = new URLSearchParams({ dateFrom: from, dateTo: dayAfter(to), accountNumberFrom: "3000", accountNumberTo: "9000", count: "3000", fields: "account(number,name),balanceChange" });
  const j = await ttx(orgId, "GET", `/balanceSheet?${q}`);
  return ((j?.values ?? []) as { account?: { number?: number; name?: string }; balanceChange?: number }[])
    .filter((r) => r.balanceChange).map((r) => ({ no: r.account?.number, name: r.account?.name, change: Math.round(r.balanceChange!), group: groupForAccount(String(r.account?.number ?? "")) }));
}

async function plSum(orgId: number, from: string, to: string): Promise<PlSum> {
  const q = new URLSearchParams({ dateFrom: from, dateTo: dayAfter(to), accountNumberFrom: "3000", accountNumberTo: "9000", count: "3000", fields: "account(number),balanceChange" });
  const j = await ttx(orgId, "GET", `/balanceSheet?${q}`);
  const s = { inc: 0, salg: 0, drift: 0, avskr: 0, fi: 0, fk: 0 };
  for (const r of (j?.values ?? []) as { account?: { number?: number }; balanceChange?: number }[]) {
    const g = groupForAccount(String(r.account?.number ?? ""));
    if (!g || !r.balanceChange) continue;
    const G = GROUP_BY_ID[g];
    const v = G.kind === "inc" ? -r.balanceChange : r.balanceChange; // inntekter med pluss, kostnader med pluss
    if (G.section === "drift_inntekt") { s.inc += v; if (g === "salg") s.salg += v; }
    else if (G.section === "avskrivning") s.avskr += v;
    else if (G.section === "finans") { if (G.kind === "inc") s.fi += v; else s.fk += v; }
    else if (G.section !== "skatt") s.drift += v;
  }
  const ebitda = s.inc - s.drift, ebit = ebitda - s.avskr;
  return { driftsinntekter: s.inc, salg: s.salg, ebitda, ebit, finansinntekt: s.fi, finanskostnad: s.fk, resultatForSkatt: ebit + s.fi - s.fk };
}

async function balSum(orgId: number, date: string): Promise<BalSum | null> {
  const m = await balanceAt(orgId, date);
  if (!m.size) return null;
  let eiendeler = 0, omlop = 0, kortsiktig = 0, ekKonto = 0, gjeld = 0, all = 0;
  for (const [no, x] of m) {
    all += x.out;
    if (no < 2000) { eiendeler += x.out; if (no >= 1400) omlop += x.out; }
    else if (no < 2100) ekKonto += -x.out;
    else { gjeld += -x.out; if (no >= 2400) kortsiktig += -x.out; }
  }
  // Resultat som ikke er overført ennå hører til egenkapitalen (se balance.ts)
  return { eiendeler, omlop, kortsiktig, egenkapital: ekKonto + all, gjeld };
}

const rate = (v: number | null, steps: [number, number, number, number]) =>
  v == null || !Number.isFinite(v) ? null : v >= steps[0] ? "Meget god" : v >= steps[1] ? "God" : v >= steps[2] ? "Tilfredsstillende" : v >= steps[3] ? "Svak" : "Ikke tilfredsstillende";

export async function keyFigures(orgId: number, today: string): Promise<KeyFigures> {
  const y = Number(today.slice(0, 4));
  const prevEnd = `${y - 1}-12-31`, prevStart = `${y - 1}-01-01`, prev2End = `${y - 2}-12-31`;
  const [plPrev, plCur] = [await plSum(orgId, prevStart, prevEnd), await plSum(orgId, `${y}-01-01`, today)];
  const b2 = await balSum(orgId, prev2End), b1 = await balSum(orgId, prevEnd), b0 = await balSum(orgId, today);
  const avg = (a: number | undefined, b: number | undefined) => (a == null ? b ?? null : b == null ? a : (a + b) / 2);
  const pct = (a: number | null, b: number | null) => (a == null || b == null || !b ? null : Math.round((a / b) * 1000) / 10);
  const r1 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
  const per = [
    { pl: plPrev, end: b1, start: b2 },
    { pl: plCur, end: b0, start: b1 },
  ];
  const v = (f: (p: (typeof per)[number]) => number | null) => per.map(f);
  const months = Number(today.slice(5, 7)) - (Number(today.slice(8, 10)) < 15 ? 1 : 0) || 1;
  const values: KeyFigures["values"] = {
    totalrentabilitet: v((p) => pct(p.pl.ebit + p.pl.finansinntekt, avg(p.start?.eiendeler, p.end?.eiendeler))),
    driftsmargin: v((p) => pct(p.pl.ebit, p.pl.driftsinntekter)),
    ekRentabilitet: v((p) => pct(p.pl.resultatForSkatt, avg(p.start?.egenkapital, p.end?.egenkapital))),
    likviditetsgrad1: v((p) => (p.end && p.end.kortsiktig ? r1(Math.round((p.end.omlop / p.end.kortsiktig) * 100) / 100) : null)),
    egenkapitalandel: v((p) => pct(p.end?.egenkapital ?? null, p.end?.eiendeler ?? null)),
    gjeldsgrad: v((p) => (p.end && p.end.egenkapital ? r1(p.end.gjeld / p.end.egenkapital) : null)),
    ebitda: v((p) => Math.round(p.pl.ebitda)),
    driftsinntekter: v((p) => Math.round(p.pl.driftsinntekter)),
    resultatForSkatt: v((p) => Math.round(p.pl.resultatForSkatt)),
  };
  // Lønnsomhet: totalrentabilitet. Likviditet: likviditetsgrad 1. Soliditet: egenkapitalandel.
  const ratings = {
    lonnsomhet: values.totalrentabilitet.map((x) => rate(x, [15, 10, 6, 1])),
    likviditet: values.likviditetsgrad1.map((x) => rate(x, [2, 1.5, 1, 0.5])),
    soliditet: values.egenkapitalandel.map((x) => rate(x, [40, 18, 10, 3])),
  };
  return {
    periods: [
      { key: String(y - 1), label: String(y - 1), from: prevStart, to: prevEnd, months: 12 },
      { key: `${y}-ytd`, label: `Hittil ${y}`, from: `${y}-01-01`, to: today, months },
    ],
    values, ratings, pl: [plPrev, plCur], balance: [b1, b0].map((b) => b ?? { eiendeler: 0, omlop: 0, kortsiktig: 0, egenkapital: 0, gjeld: 0 }), balanceStart: [b2, b1],
    fetchedAt: new Date().toISOString(),
  };
}

/** Bufret i 6 timer per kunde (docs «plkey»/«siste»), så Oversikt ikke kaller Tripletex hver gang */
export async function cachedKeyFigures(orgId: number, today: string, fresh = false): Promise<KeyFigures> {
  const p = await db();
  if (!fresh) {
    const r = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'plkey' AND id = 'siste'", [orgId])).rows[0];
    const d = r?.data as KeyFigures | undefined;
    if (d && d.balanceStart && d.periods?.[1]?.to === today && Date.now() - Date.parse(d.fetchedAt) < 6 * 3600_000) return d;
  }
  const d = await keyFigures(orgId, today);
  await p.query(
    `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'plkey', 'siste', $2, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, JSON.stringify(d)]);
  return d;
}
