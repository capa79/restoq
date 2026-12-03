// Varelager i P/L-analysen. Varelagerets verdi ved slutten av hver periode hentes fra en lagerliste (Excel/CSV),
// fra en varetelling i Restoq eller skrives inn. Med verdien ved start og slutt av perioden kan varekostnaden
// korrigeres for endringen i varelageret:
//   varekostnad korrigert = innkjøp i perioden + varelager ved start − varelager ved slutt
// «Innkjøp» er varekostnadskontoene uten bokført beholdningsendring (f.eks. 4090/4990 «Beholdningsendring»),
// så tallet blir det samme som i regnskapet når regnskapsføreren har ført riktig beholdningsendring.
import type { Line, Period, Statement } from "./compute";
import { readSheets, sheetFormatProblem } from "../sheets";

export type StockEntry = {
  value: number;
  mat: number | null;
  drikke: number | null;
  /** Datoen varelageret gjelder (normalt siste dag i perioden) */
  date: string | null;
  source: "fil" | "restoq" | "manuell";
  fileName?: string;
  countId?: string;
  lines?: number;
  note?: string;
  by: string;
  at: string;
};
/** periods: varelager ved slutten av perioden (nøkkel = periodens key). opening: varelager ved start av første periode. */
export type Stock = { opening: StockEntry | null; periods: Record<string, StockEntry> };

/** Kontoer for bokført beholdningsendring (varelagerendring) i varekostnaden */
export function isStockChangeLine(l: Pick<Line, "account" | "name" | "group">) {
  if (l.group !== "varekost") return false;
  const n = l.name.toLowerCase();
  return /beholdningsendring|endring (i )?(vare)?beholdning|(vare)?lagerendring|endring (i )?(vare)?lager|inventory change|change in inventory/.test(n) || l.account === "4090" || l.account === "4990";
}

export type StockCol = {
  closing: number | null; opening: number | null;
  /** Varelagerendring som kostnad: start − slutt (positiv når lageret har gått ned) */
  change: number | null;
  booked: number;
  purchases: number;
  adjusted: number | null;
  days: number | null;
};

const daysIn = (p: Pick<Period, "from" | "to">) => (p.from && p.to ? Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1 : null);

/** Varelager og korrigert varekostnad per periode (samme rekkefølge som st.periods). */
export function stockByPeriod(st: Statement, stock: Stock | undefined | null): StockCol[] {
  const P = st.periods;
  return P.map((p, i) => {
    const booked = st.lines.filter(isStockChangeLine).reduce((s, l) => s + (l.amounts[i] ?? 0), 0);
    const total = st.lines.filter((l) => l.group === "varekost").reduce((s, l) => s + (l.amounts[i] ?? 0), 0);
    const purchases = total - booked;
    const closing = stock?.periods?.[p.key]?.value ?? null;
    // Varelager ved start: slutten av forrige periode av samme type, eller inngående varelager for den første
    let opening: number | null = null;
    const prev = P.slice(0, i).map((q, j) => ({ q, j })).filter(({ q }) => q.kind === p.kind).pop();
    if (prev) opening = stock?.periods?.[prev.q.key]?.value ?? null;
    else if (p.kind === "actual") opening = stock?.opening?.value ?? null;
    const change = closing != null && opening != null ? opening - closing : null;
    const adjusted = change != null ? purchases + change : null;
    const d = daysIn(p);
    const base = adjusted ?? total;
    const days = closing != null && d && base > 0 ? Math.round((closing / (base / d)) * 10) / 10 : null;
    return { closing, opening, change, booked, purchases, adjusted, days };
  });
}

/** Samme tall for en sum av flere perioder (sumkolonnen): start = start i første, slutt = slutt i siste */
export function stockForRange(cols: StockCol[], idx: number[], st: Statement): StockCol {
  const first = cols[idx[0]], last = cols[idx[idx.length - 1]];
  const booked = idx.reduce((s, i) => s + cols[i].booked, 0);
  const purchases = idx.reduce((s, i) => s + cols[i].purchases, 0);
  const change = first.opening != null && last.closing != null ? first.opening - last.closing : null;
  const adjusted = change != null ? purchases + change : null;
  const d = idx.reduce((s, i) => s + (daysIn(st.periods[i]) ?? 0), 0);
  const base = adjusted ?? purchases + booked;
  const days = last.closing != null && d && base > 0 ? Math.round((last.closing / (base / d)) * 10) / 10 : null;
  return { closing: last.closing, opening: first.opening, change, booked, purchases, adjusted, days };
}

// ---------- Lese lagerliste fra fil ----------

export type StockMapping = { header: number; name: number | null; qty: number | null; price: number | null; value: number | null; cat: number | null };
export type StockSheet = { name: string; rows: string[][]; guess: StockMapping };

const KEYS: Record<keyof Omit<StockMapping, "header">, RegExp> = {
  name: /^(vare(navn)?|navn|produkt(navn)?|artikkel|beskrivelse|item|product|name|description)$/i,
  qty: /^(antall|beholdning|talt( antall)?|lager(beholdning)?|qty|quantity|mengde|stk|on hand|count(ed)?)$/i,
  price: /^(pris|kostpris|innpris|innkjøpspris|enhetspris|pris eks\.? mva|price|unit (price|cost)|cost)$/i,
  value: /^(verdi|lagerverdi|sum|beløp|total|totalt|value|amount|faktisk verdi|verdi eks\.? mva)$/i,
  cat: /^(kategori|hovedkategori|gruppe|varegruppe|category|group|type|lager)$/i,
};
const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[:*]/g, "").replace(/\s+/g, " ").trim();

export function guessMapping(rows: string[][]): StockMapping {
  let best: StockMapping = { header: -1, name: null, qty: null, price: null, value: null, cat: null };
  let bestHits = 0;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const m: StockMapping = { header: r, name: null, qty: null, price: null, value: null, cat: null };
    let hits = 0;
    rows[r].forEach((cell, c) => {
      const t = norm(String(cell ?? ""));
      for (const k of Object.keys(KEYS) as (keyof typeof KEYS)[]) if (m[k] == null && KEYS[k].test(t)) { m[k] = c; hits++; break; }
    });
    // «Faktisk verdi» foretrekkes framfor «Teoretisk verdi» i lister fra Restoq
    rows[r].forEach((cell, c) => { if (/^faktisk verdi$/i.test(norm(String(cell ?? "")))) m.value = c; if (/^talt antall$/i.test(norm(String(cell ?? "")))) m.qty = c; });
    if (hits > bestHits) { bestHits = hits; best = m; }
  }
  return best;
}

/** «1 234,50», «kr 1.234,50», «1,234.50», «-12» → tall */
export function parseNum(s: unknown): number | null {
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  let t = String(s ?? "").trim().replace(/\s|kr|nok| /gi, "");
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-") || t.startsWith("−");
  t = t.replace(/[()−-]/g, "");
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{1,2}$/.test(t)) t = t.replace(/,/g, "");
  else t = t.replace(/[.,](?=\d{3}(\D|$))/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const DRINK = /drikke|øl|vin|brennevin|sprit|cider|alkohol|mineralvann|brus|kaffe|te\b|juice|beverage|bar|drinks?/i;
const FOOD = /mat|food|kjøkken|råvare|tørrvare|frys|kjøl|grønt|kjøtt|fisk|meieri|bakst|brød/i;

export function stockFromRows(rows: string[][], m: StockMapping) {
  let value = 0, mat = 0, drikke = 0, lines = 0, split = 0;
  for (const r of rows.slice(m.header + 1)) {
    if (!r || !r.some((x) => String(x ?? "").trim())) continue;
    const name = m.name != null ? String(r[m.name] ?? "").trim() : "";
    if (/^(sum|totalt?|total)\b/i.test(name) || /^eksempel:/i.test(name)) continue; // sumlinjer og eksempelrader
    let v: number | null = null;
    if (m.value != null) v = parseNum(r[m.value]);
    if (v == null && m.qty != null && m.price != null) { const q = parseNum(r[m.qty]), p = parseNum(r[m.price]); v = q != null && p != null ? q * p : null; }
    if (v == null || v === 0) continue;
    value += v; lines++;
    const cat = m.cat != null ? String(r[m.cat] ?? "") : "";
    if (cat) { split++; if (DRINK.test(cat)) drikke += v; else if (FOOD.test(cat)) mat += v; }
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { value: r2(value), mat: split ? r2(mat) : null, drikke: split ? r2(drikke) : null, lines };
}

function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/).slice(0, 5).join("\n");
  const delim = [";", "\t", ","].map((d) => ({ d, n: (first.match(new RegExp(d === "\t" ? "\t" : `\\${d}`, "g")) ?? []).length })).sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

/** Leser en lagerliste (Excel/ODS/CSV) og gjetter kolonnene */
export async function readStockFile(buf: Buffer, name: string): Promise<StockSheet[]> {
  let sheets: { name: string; rows: string[][] }[];
  if (buf.subarray(0, 2).toString("latin1") === "PK" || buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    const prob = sheetFormatProblem(buf);
    if (prob) throw new Error(prob);
    sheets = await readSheets(buf, undefined, 5000);
  } else {
    const utf = buf.toString("utf8");
    const text = (utf.match(/�/g)?.length ?? 0) > 3 ? buf.toString("latin1") : utf.replace(/^﻿/, "");
    if (/[\x00-\x08\x0e-\x1f]/.test(text.slice(0, 2000))) throw new Error("Bare Excel (.xlsx, .ods) og CSV kan leses her.");
    sheets = [{ name, rows: parseCsv(text).slice(0, 5000) }];
  }
  const out = sheets.filter((s) => s.rows.length).slice(0, 10).map((s) => ({ name: s.name, rows: s.rows.map((r) => r.slice(0, 40).map((x) => String(x ?? "").slice(0, 120))), guess: guessMapping(s.rows) }));
  if (!out.length) throw new Error("Fant ingen rader med innhold i filen.");
  return out;
}
