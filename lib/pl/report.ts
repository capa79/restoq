// Oppstillingen av resultatregnskapet slik den vises i appen og i Excel-eksporten.
// Linjene følger P/L-malen (Total sales → COGS → Gross profit → Personnel → Premises → Other opex → Total opex →
// EBITDA → Depreciation → EBIT → Net financial items → Earnings before taxes, med nøkkeltall i % av salg).
// Disposisjonen følger About Contrasts sin P/L: måneder som kolonner, sum hittil i år til slutt, seksjoner med kontoene
// under hver sum, prosentlinjer under resultatene og en egen nøkkeltalltabell.
// Alt regnes ut fra linjene i regnskapet (compute.ts) – ingen AI.
import { computeStatement, type Line, type PeriodCalc, type Statement } from "./compute";
import { GROUPS, type GroupId } from "./groups";
import { stockByPeriod, stockForRange, type Stock, type StockCol } from "./stock";

export type ReportCol = { key: string; label: string; kind: "actual" | "budget" | "total" | "ytd"; pi: number | null };
export type RowKind = "section" | "account" | "subtotal" | "total" | "result" | "final" | "pct" | "share";
export type ReportRow = {
  kind: RowKind;
  label: string;
  /** Nøkkel for detaljvisningen (gruppe, sum, nøkkeltall eller avledet sum) */
  key?: string;
  /** Seksjonen raden hører til – kontolinjer kan skjules per seksjon */
  section?: string;
  account?: string | null;
  lineId?: string;
  values: (number | null)[];
  /** Verdiene er prosent (0–100), ikke kroner */
  pct?: boolean;
  /** Verdiene er dager (lagerdager), ikke kroner */
  unit?: "days";
};
export type Report = { cols: ReportCol[]; rows: ReportRow[]; kpis: ReportRow[]; hasYtd: boolean; dineInSplit: boolean; hasStock: boolean };

/** Grupper som utgjør «Andre driftskostnader» i malen: alt i klasse 6–7 unntatt lokaler og av- og nedskrivninger */
export const OTHER_OPEX: GroupId[] = GROUPS.filter((g) => g.section === "annen_drift" && g.id !== "lokaler").map((g) => g.id);

type ColData = { c: PeriodCalc; amt: (l: Line) => number | null };

const sumNull = (vals: (number | null)[]) => (vals.some((v) => v != null) ? vals.reduce<number>((s, v) => s + (v ?? 0), 0) : null);
const pctOf = (a: number | null, b: number | null) => (a == null || b == null || !(b > 0) ? null : Math.round((a / b) * 1000) / 10);

/** Servering (25 % mva) mot take away (15 % mva), ut fra kontonavnene på salgskontoene. */
function vatClass(name: string): "dine" | "take" | null {
  const n = name.toLowerCase();
  if (/take ?away|takeaway|ta med/.test(n) || /(^|\D)15\s*%/.test(n) || /middels sats/.test(n)) return "take";
  if (/(^|\D)25\s*%/.test(n) || /høy sats|servering/.test(n)) return "dine";
  return null;
}

export function buildReport(st: Statement, calc = computeStatement(st), stock?: Stock | null): Report {
  // Kolonner: alle perioder med tall, og sum hittil (YTD) når det er flere regnskapsperioder og dokumentet ikke har egen sumkolonne
  const cols: ReportCol[] = st.periods.map((p, i) => ({ key: p.key, label: p.label, kind: p.kind === "prior" ? "actual" : p.kind, pi: i } as ReportCol)).filter((c) => !calc.periods[c.pi!].empty);
  const actual = cols.filter((c) => c.kind === "actual");
  const hasYtd = actual.length >= 2 && !cols.some((c) => c.kind === "total");
  const data: ColData[] = cols.map((col) => ({ c: calc.periods[col.pi!], amt: (l: Line) => l.amounts[col.pi!] }));
  if (hasYtd) {
    const idx = actual.map((c) => c.pi!);
    const sumLine = (l: Line) => sumNull(idx.map((i) => l.amounts[i]));
    const ytdSt: Statement = { ...st, periods: [{ key: "ytd", label: "Sum", from: st.periods[idx[0]].from, to: st.periods[idx[idx.length - 1]].to, kind: "total" }], lines: st.lines.map((l) => ({ ...l, amounts: [sumLine(l)] })), printed: [] };
    const first = st.periods[idx[0]].label, last = st.periods[idx[idx.length - 1]].label;
    cols.push({ key: "ytd", label: `Sum ${rangeLabel(first, last)}`, kind: "ytd", pi: null });
    data.push({ c: computeStatement(ytdSt).periods[0], amt: sumLine });
  }
  const v = (f: (d: ColData) => number | null) => data.map(f);
  // Varelager per kolonne (stock.ts)
  const sc = stockByPeriod(st, stock);
  const stockCols: StockCol[] = cols.map((c) => (c.pi != null ? sc[c.pi] : stockForRange(sc, actual.map((a) => a.pi!), st)));
  const hasStock = !!stock && (!!stock.opening || Object.keys(stock.periods ?? {}).length > 0);
  const g = (id: GroupId) => v((d) => d.c.groups[id]);
  const salg = g("salg");
  const otherOpex = v((d) => OTHER_OPEX.reduce((s, id) => s + d.c.groups[id], 0));
  const opex = v((d) => d.c.groups.lonn + d.c.groups.lokaler + OTHER_OPEX.reduce((s, id) => s + d.c.groups[id], 0));
  const pctRow = (label: string, key: string, num: (number | null)[]): ReportRow => ({ kind: "pct", label, key, values: num.map((x, i) => pctOf(x, salg[i])), pct: true });
  const has = (ids: GroupId[]) => st.lines.some((l) => ids.includes(l.group) && l.amounts.some((x) => x));
  const accounts = (ids: GroupId[], section: string): ReportRow[] =>
    st.lines.filter((l) => ids.includes(l.group) && data.some((d) => d.amt(l)))
      .sort((a, b) => (a.account ?? "9999").localeCompare(b.account ?? "9999", "nb", { numeric: true }))
      .map((l) => ({ kind: "account", label: l.name, account: l.account, lineId: l.id, section, key: l.group, values: data.map((d) => d.amt(l)) }));

  const rows: ReportRow[] = [];
  // Driftsinntekter
  rows.push({ kind: "section", label: "Driftsinntekter", section: "inntekt", values: [] });
  rows.push(...accounts(["salg"], "inntekt"));
  rows.push({ kind: "subtotal", label: "Sum salgsinntekter (netto)", key: "salg", values: salg });
  // Servering og take away (andel av salget), når salgskontoene er delt etter mva-sats
  const split = data.map((d) => {
    let dine = 0, take = 0;
    for (const l of st.lines) if (l.group === "salg") { const a = d.amt(l) ?? 0; const k = vatClass(l.name); if (k === "dine") dine += a; else if (k === "take") take += a; }
    return { dine, take };
  });
  const dineInSplit = split.every((s, i) => !(salg[i]! > 0) || (s.dine + s.take) >= salg[i]! * 0.8) && split.some((s) => s.take > 0 && s.dine > 0);
  if (dineInSplit) {
    rows.push({ kind: "share", label: "Servering (25 % mva), andel av salget", key: "salg", values: split.map((s) => pctOf(s.dine, s.dine + s.take)), pct: true });
    rows.push({ kind: "share", label: "Take away (15 % mva), andel av salget", key: "salg", values: split.map((s) => pctOf(s.take, s.dine + s.take)), pct: true });
  }
  // Varekostnad og bruttofortjeneste
  rows.push({ kind: "section", label: "Varekostnad", section: "varekost", values: [] });
  rows.push(...accounts(["varekost"], "varekost"));
  rows.push({ kind: "subtotal", label: "Sum varekostnad", key: "varekost", values: g("varekost") });
  rows.push(pctRow("Varekostnad i % av salg", "varekost_pst", g("varekost")));
  if (hasStock) {
    // Varelager: varekostnaden korrigert for endringen i varelageret (start − slutt)
    rows.push({ kind: "section", label: "Varelager", section: "lager", values: [] });
    rows.push({ kind: "subtotal", label: "Varelager ved periodeslutt", values: stockCols.map((s) => s.closing) });
    rows.push({ kind: "account", label: "Varelager ved periodestart", account: null, values: stockCols.map((s) => s.opening) });
    rows.push({ kind: "account", label: "Innkjøp (varekostnad uten bokført beholdningsendring)", account: null, values: stockCols.map((s) => s.purchases) });
    rows.push({ kind: "account", label: "Endring i varelager (start − slutt)", account: null, values: stockCols.map((s) => s.change) });
    if (stockCols.some((s) => s.booked)) rows.push({ kind: "account", label: "Bokført beholdningsendring i regnskapet", account: null, values: stockCols.map((s) => s.booked) });
    rows.push({ kind: "subtotal", label: "Varekostnad korrigert for varelager", values: stockCols.map((s) => s.adjusted) });
    rows.push({ kind: "pct", label: "Korrigert varekostnad i % av salg", values: stockCols.map((s, i) => pctOf(s.adjusted, salg[i])), pct: true });
    rows.push({ kind: "pct", label: "Lagerdager (varelager ÷ varekostnad per dag)", values: stockCols.map((s) => s.days), unit: "days" });
  }
  const brutto = v((d) => d.c.totals.bruttofortjeneste);
  rows.push({ kind: "result", label: "Bruttofortjeneste", key: "bruttofortjeneste", values: brutto });
  rows.push(pctRow("Bruttomargin", "bruttofortjeneste", brutto));
  // Andre driftsinntekter (tilskudd, leie, engangsposter) holdes utenfor salget og bruttofortjenesten, som i P/L-malen
  if (has(["annen_inntekt"])) {
    rows.push({ kind: "section", label: "Andre driftsinntekter", section: "annen", values: [] });
    rows.push(...accounts(["annen_inntekt"], "annen"));
    rows.push({ kind: "subtotal", label: "Sum andre driftsinntekter", key: "annen_inntekt", values: g("annen_inntekt") });
  }
  // Driftskostnader
  rows.push({ kind: "section", label: "Lønnskostnader", section: "lonn", values: [] });
  rows.push(...accounts(["lonn"], "lonn"));
  rows.push({ kind: "subtotal", label: "Sum lønnskostnader", key: "lonn", values: g("lonn") });
  rows.push(pctRow("Lønnskostnader i % av salg", "lonn_pst", g("lonn")));
  rows.push({ kind: "section", label: "Lokaler", section: "lokaler", values: [] });
  rows.push(...accounts(["lokaler"], "lokaler"));
  rows.push({ kind: "subtotal", label: "Sum lokaler", key: "lokaler", values: g("lokaler") });
  rows.push(pctRow("Lokaler i % av salg", "lokaler_pst", g("lokaler")));
  rows.push({ kind: "section", label: "Andre driftskostnader", section: "andre", values: [] });
  rows.push(...accounts(OTHER_OPEX, "andre"));
  rows.push({ kind: "subtotal", label: "Sum andre driftskostnader", key: "other_opex", values: otherOpex });
  rows.push(pctRow("Andre driftskostnader i % av salg", "other_opex", otherOpex));
  rows.push({ kind: "total", label: "Sum driftskostnader (lønn, lokaler og andre)", key: "opex", values: opex });
  // EBITDA → EBIT → resultat før skatt
  const ebitda = v((d) => d.c.totals.ebitda);
  rows.push({ kind: "result", label: "Resultat før avskrivninger (EBITDA)", key: "ebitda", values: ebitda });
  rows.push(pctRow("EBITDA-margin", "ebitda_pst", ebitda));
  if (has(["avskrivning"])) {
    rows.push({ kind: "section", label: "Av- og nedskrivninger", section: "avskr", values: [] });
    rows.push(...accounts(["avskrivning"], "avskr"));
    rows.push({ kind: "subtotal", label: "Sum av- og nedskrivninger", key: "avskrivning", values: g("avskrivning") });
  }
  const ebit = v((d) => d.c.totals.driftsresultat);
  rows.push({ kind: "result", label: "Driftsresultat (EBIT)", key: "driftsresultat", values: ebit });
  rows.push(pctRow("EBIT-margin", "drift_pst", ebit));
  if (has(["finansinntekt", "finanskostnad"])) {
    rows.push({ kind: "section", label: "Finansposter", section: "finans", values: [] });
    rows.push(...accounts(["finansinntekt", "finanskostnad"], "finans"));
    rows.push({ kind: "subtotal", label: "Netto finansposter (inntekter − kostnader)", key: "netto_finans", values: v((d) => d.c.totals.netto_finans) });
  }
  const ebt = v((d) => d.c.totals.resultat_for_skatt);
  rows.push({ kind: has(["skatt"]) ? "result" : "final", label: "Resultat før skatt", key: "resultat_for_skatt", values: ebt });
  rows.push(pctRow("Resultatmargin før skatt", "resultat_for_skatt", ebt));
  if (has(["skatt"])) {
    rows.push(...accounts(["skatt"], "skatt").map((r) => ({ ...r, section: undefined })));
    rows.push({ kind: "final", label: "Resultat etter skatt", key: "resultat", values: v((d) => d.c.totals.resultat) });
  }

  // Nøkkeltall (som KPI-tabellen i About Contrasts sin P/L og KPI-delen i malen)
  const growth = salg.map((x, i) => {
    const col = cols[i]; if (col.kind !== "actual") return null;
    const prevIdx = cols.slice(0, i).map((c, j) => ({ c, j })).filter(({ c }) => c.kind === "actual").pop()?.j;
    return prevIdx == null || x == null || !(salg[prevIdx]! > 0) ? null : Math.round(((x - salg[prevIdx]!) / salg[prevIdx]!) * 1000) / 10;
  });
  const kpis: ReportRow[] = [
    { kind: "subtotal", label: "Salgsinntekter (kr)", key: "salg", values: salg },
    { kind: "pct", label: "Salgsvekst mot forrige periode", key: "salg", values: growth, pct: true },
    pctRow("Bruttomargin", "bruttofortjeneste", brutto),
    pctRow("Varekostnad", "varekost_pst", g("varekost")),
    pctRow("Lønnskostnader", "lonn_pst", g("lonn")),
    pctRow("Prime cost (varekost + lønn)", "prime_pst", v((d) => d.c.groups.varekost + d.c.groups.lonn)),
    pctRow("Lokaler", "lokaler_pst", g("lokaler")),
    pctRow("Andre driftskostnader", "other_opex", otherOpex),
    pctRow("EBITDA-margin", "ebitda_pst", ebitda),
    { kind: "subtotal", label: "Driftsresultat, EBIT (kr)", key: "driftsresultat", values: ebit },
    pctRow("EBIT-margin", "drift_pst", ebit),
    { kind: "subtotal", label: "Resultat før skatt (kr)", key: "resultat_for_skatt", values: ebt },
    // Varelager legges til slutt, så rekkefølgen over er den samme med og uten varelager
    ...(hasStock ? [
      { kind: "pct", label: "Varekostnad korrigert for varelager", values: stockCols.map((s, i) => pctOf(s.adjusted, salg[i])), pct: true },
      { kind: "pct", label: "Lagerdager", values: stockCols.map((s) => s.days), unit: "days" },
      { kind: "subtotal", label: "Varelager ved periodeslutt (kr)", values: stockCols.map((s) => s.closing) },
    ] as ReportRow[] : []),
  ];
  return { cols, rows, kpis, hasYtd, dineInSplit, hasStock };
}

const MONTH = /^(januar|februar|mars|april|mai|juni|juli|august|september|oktober|november|desember|january|february|march|may|june|july|october|december)\s+(\d{4})$/i;
const SHORT: Record<string, string> = { januar: "jan", january: "jan", februar: "feb", february: "feb", mars: "mar", march: "mar", april: "apr", mai: "mai", may: "mai", juni: "jun", june: "jun", juli: "jul", july: "jul", august: "aug", september: "sep", oktober: "okt", october: "okt", november: "nov", desember: "des", december: "des" };
/** «Januar 2026» → «jan 2026», ellers uendret */
/** Salg per måned (YYYY-MM) fra en oppstilling */
export function monthlySales(rep: Report): Record<string, number> {
  const row = rep.rows.find((r) => r.key === "salg" && r.kind === "subtotal");
  const out: Record<string, number> = {};
  if (row) rep.cols.forEach((c, i) => { const v = row.values[i]; if (c.kind === "actual" && /^\d{4}-\d{2}$/.test(c.key) && v != null) out[c.key] = v; });
  return out;
}
/** Bytter salgsveksten til «mot samme måned i fjor» når fjorårets månedstall finnes (fra alle innleste regnskap) */
export function applyYoY(rep: Report, sales: Record<string, number>): Report {
  const i = rep.kpis.findIndex((r) => r.key === "salg" && r.kind === "pct");
  const row = rep.kpis.find((r) => r.key === "salg" && r.kind === "subtotal");
  if (i < 0 || !row) return rep;
  const prev = (k: string) => `${+k.slice(0, 4) - 1}${k.slice(4)}`;
  const pct = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || !(b > 0) ? null : Math.round(((a - b) / b) * 1000) / 10);
  const actualKeys = rep.cols.filter((c) => c.kind === "actual" && /^\d{4}-\d{2}$/.test(c.key)).map((c) => c.key);
  if (!actualKeys.some((k) => sales[prev(k)] != null)) return rep;
  const values = rep.cols.map((c, j) => {
    if (c.kind === "actual") return /^\d{4}-\d{2}$/.test(c.key) ? pct(row.values[j], sales[prev(c.key)]) : null;
    if (c.kind === "ytd") { const ly = actualKeys.map((k) => sales[prev(k)]); return ly.every((x) => x != null) ? pct(row.values[j], ly.reduce((a, b) => a! + b!, 0)) : null; }
    return null;
  });
  const kpis = [...rep.kpis]; kpis[i] = { ...kpis[i], label: "Salgsvekst mot samme måned i fjor", values };
  return { ...rep, kpis };
}

export function shortLabel(s: string) {
  const m = s.trim().match(MONTH);
  return m ? `${SHORT[m[1].toLowerCase()]} ${m[2]}` : s;
}

/** «Januar 2026», «Oktober 2026» → «jan–okt 2026»; ulike år → «nov 2025–okt 2026» */
export function rangeLabel(first: string, last: string) {
  const a = shortLabel(first), b = shortLabel(last);
  const ya = a.match(/ (\d{4})$/)?.[1], yb = b.match(/ (\d{4})$/)?.[1];
  return ya && ya === yb ? `${a.replace(/ \d{4}$/, "")}–${b}` : `${a}–${b}`;
}

/** Perioden dokumentet dekker, til overskriften */
export function periodText(st: Statement) {
  const a = st.periods.filter((p) => p.kind === "actual");
  if (!a.length) return "";
  return a.length === 1 ? a[0].label : `${a[0].label} – ${a[a.length - 1].label}`;
}
