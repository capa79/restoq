// Budsjett for neste år (P/L-modulen): tolv måneder per hovedpost, lagt inn av administrator eller foreslått av Claude
// ut fra regnskapet som er lest inn (sesong, nivå og kostnadsandeler). Lagres som docs «plbudget»/<år>.
import { db } from "../db";
import { callTool, langLine } from "./claude";
import { listPl } from "./store";

export const BUDGET_COL = "plbudget";
/** Hovedpostene i budsjettet (samme som i P/L-oppstillingen). Kostnader er positive tall; netto finans er inntekter − kostnader. */
export const BUDGET_LINES = [
  { key: "salg", label: "Salgsinntekter", inc: true },
  { key: "annen_inntekt", label: "Andre driftsinntekter", inc: true },
  { key: "varekost", label: "Varekostnad", inc: false },
  { key: "lonn", label: "Lønnskostnader", inc: false },
  { key: "lokaler", label: "Lokaler", inc: false },
  { key: "other_opex", label: "Andre driftskostnader", inc: false },
  { key: "avskrivning", label: "Av- og nedskrivninger", inc: false },
  { key: "netto_finans", label: "Netto finansposter", inc: true },
] as const;
export type BudgetKey = (typeof BUDGET_LINES)[number]["key"];
export type Budget = {
  year: number;
  lines: Record<BudgetKey, number[]>;
  source: "manuell" | "ai";
  assumptions?: string[];
  comment?: string;
  input?: { growth?: number | null; costGrowth?: number | null; notes?: string };
  updatedAt: string;
  updatedBy: string;
};

const KEYS = BUDGET_LINES.map((l) => l.key);
const zeros = () => Array.from({ length: 12 }, () => 0);
export const emptyLines = () => Object.fromEntries(KEYS.map((k) => [k, zeros()])) as Record<BudgetKey, number[]>;

/** Rydder et budsjett fra klienten eller Claude: 12 hele kroner per post */
export function cleanLines(x: unknown): Record<BudgetKey, number[]> {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return Object.fromEntries(KEYS.map((k) => {
    const arr = Array.isArray(o[k]) ? (o[k] as unknown[]) : [];
    return [k, Array.from({ length: 12 }, (_, i) => { const n = Number(arr[i]); return Number.isFinite(n) ? Math.round(Math.max(-1e10, Math.min(1e10, n))) : 0; })];
  })) as Record<BudgetKey, number[]>;
}

export async function getBudget(orgId: number, year: number): Promise<Budget | null> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, BUDGET_COL, String(year)])).rows[0];
  return r ? (r.data as Budget) : null;
}
export async function putBudget(orgId: number, b: Budget, userId: number) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [orgId, BUDGET_COL, String(b.year), JSON.stringify(b), userId]
  );
}
export async function deleteBudget(orgId: number, year: number) {
  await (await db()).query("DELETE FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, BUDGET_COL, String(year)]);
}

/** Faktiske tall per måned («ÅÅÅÅ-MM») fra regnskapene som er lest inn; nyeste regnskap vinner ved overlapp */
export async function monthlyActuals(orgId: number): Promise<Record<string, Partial<Record<BudgetKey, number>>>> {
  const items = await listPl(orgId);
  const out: Record<string, Partial<Record<BudgetKey, number>>> = {};
  for (const it of [...items].reverse()) {
    const rep = it.report;
    rep.cols.forEach((c, i) => {
      if (c.kind !== "actual" || !/^\d{4}-\d{2}$/.test(c.key)) return;
      const m: Partial<Record<BudgetKey, number>> = {};
      for (const k of KEYS) {
        const row = rep.rows.find((r) => r.key === k && ["subtotal", "total", "result", "final"].includes(r.kind));
        const v = row?.values[i];
        if (v != null) m[k] = Math.round(v);
      }
      if (m.salg != null) out[c.key] = m;
    });
  }
  return out;
}

const SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "object",
      properties: Object.fromEntries(KEYS.map((k) => [k, { type: "array", items: { type: "number" } }])),
      required: KEYS, additionalProperties: false,
    },
    assumptions: { type: "array", items: { type: "string" } },
    comment: { type: "string" },
  },
  required: ["lines", "assumptions", "comment"], additionalProperties: false,
};

/** Claude lager et forslag til budsjett for året ut fra månedstallene og brukerens forutsetninger */
export async function proposeBudget(orgId: number, year: number, input: Budget["input"], lang: string) {
  const actuals = await monthlyActuals(orgId);
  if (!Object.keys(actuals).length) throw new Error("Les inn et resultatregnskap med månedstall først, så Claude har noe å bygge på.");
  const system = [
    `Du er økonomisjef for en norsk restaurant/bar og lager et budsjett per måned for ${year}.`,
    "Bygg på regnskapstallene per måned (kroner eks. mva). Kostnader er positive tall; netto_finans er finansinntekter minus finanskostnader (oftest negativ).",
    "Bruk sesongmønsteret i historikken. Mangler en måned eller ser den ufullstendig ut (f.eks. nesten ingen lønnskostnad eller salg i en måned med drift, typisk siste måned før regnskapet er ferdig ført), skal den ikke brukes som nivå – bruk andre måneder og si det i forutsetningene.",
    "Følg brukerens forutsetninger om vekst, prisøkning og hendelser når de er oppgitt. Er vekst ikke oppgitt, bruk et nøkternt anslag og forklar det.",
    "Lønnskostnadene skal inkludere feriepenger, arbeidsgiveravgift og pensjon slik historikken gjør. Ikke finn på nye kostnadsposter.",
    "Lever nøyaktig 12 tall (januar–desember) per post, avrundet til hele hundrelapper, og 3–8 korte forutsetninger. comment er én–to setninger om hovedtrekkene (salg, resultat).",
    langLine(lang),
  ].join("\n");
  const user = { history: actuals, budgetYear: year, userAssumptions: { salesGrowthPct: input?.growth ?? null, costInflationPct: input?.costGrowth ?? null, notes: input?.notes || "" } };
  const out = await callTool<{ lines: Record<string, number[]>; assumptions: string[]; comment: string }>({
    system, content: [{ type: "text", text: JSON.stringify(user) }], tool: "save_budget", schema: SCHEMA, maxTokens: 6000, timeoutMs: 180_000, what: "Budsjettforslaget",
  });
  return { lines: cleanLines(out.lines), assumptions: (out.assumptions ?? []).map((s) => String(s).slice(0, 300)).slice(0, 10), comment: String(out.comment ?? "").slice(0, 600) };
}

/* ───── Oppstillingen av budsjettet (samme disposisjon som P/L) – brukes av utskrift, Excel og CSV ───── */
/** change: endring mot fjoråret i % (for prosentlinjer: prosentpoeng), regnet på de samme månedene som har faktiske tall i fjor.
 *  cost: true når en økning er dårlig (kostnader og kostnadsandeler). */
export type BudgetRow = { kind: "section" | "sub" | "tot" | "res" | "fin" | "pct"; label: string; key?: BudgetKey; values: (number | null)[]; total: number | null; lastYear: number | null; change?: number | null; cost?: boolean };
export const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"];

/** Faktiske tall budsjettet sammenlignes med: inneværende år mot årets faktiske tall, senere år mot siste faktiske år (i år) */
export function compareYear(year: number) { return Math.min(year, +new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date()).slice(0, 4)); }

export function budgetRows(L: Record<BudgetKey, number[]>, actuals: Record<string, Partial<Record<BudgetKey, number>>>, year: number, cmpYear = compareYear(year)): { rows: BudgetRow[]; lastYearMonths: number; changeMonths: number[]; cmpYear: number; vsActual: boolean } {
  const vs = cmpYear === year;
  const sum = (a: number[]) => a.reduce((t, x) => t + (x || 0), 0);
  const zip = (f: (i: number) => number) => Array.from({ length: 12 }, (_, i) => f(i));
  const brutto = zip((i) => L.salg[i] - L.varekost[i]);
  const opex = zip((i) => L.lonn[i] + L.lokaler[i] + L.other_opex[i]);
  const ebitda = zip((i) => brutto[i] + L.annen_inntekt[i] - opex[i]);
  const ebit = zip((i) => ebitda[i] - L.avskrivning[i]);
  const res = zip((i) => ebit[i] + L.netto_finans[i]);
  // Fjorårets faktiske tall (måneder som finnes)
  const lyAll = Array.from({ length: 12 }, (_, i) => actuals[`${cmpYear}-${String(i + 1).padStart(2, "0")}`]);
  const lyMonths = lyAll.filter(Boolean) as Partial<Record<BudgetKey, number>>[];
  // Endring regnes på de samme månedene som har faktiske tall i fjor (f.eks. jan–nov), så sammenligningen blir rettferdig
  const idx = lyAll.map((a, i) => (a ? i : -1)).filter((i) => i >= 0);
  const same = (vals: number[]) => idx.reduce((t, i) => t + (vals[i] || 0), 0);
  // Samme år: avvik faktisk mot budsjett; senere år: budsjett mot siste faktiske år
  const chg = (vals: number[], lyv: number | null) => { if (lyv == null || !idx.length) return null; const b = same(vals); if (vs) return b ? Math.round(((lyv - b) / Math.abs(b)) * 1000) / 10 : null; return lyv ? Math.round(((b - lyv) / Math.abs(lyv)) * 1000) / 10 : null; };
  const ly = (f: (a: Partial<Record<BudgetKey, number>>) => number) => (lyMonths.length ? lyMonths.reduce((t, a) => t + f(a), 0) : null);
  const g = (a: Partial<Record<BudgetKey, number>>, k: BudgetKey) => a[k] ?? 0;
  const lyBr = ly((a) => g(a, "salg") - g(a, "varekost"));
  const lyOp = ly((a) => g(a, "lonn") + g(a, "lokaler") + g(a, "other_opex"));
  const lyEb = ly((a) => g(a, "salg") - g(a, "varekost") + g(a, "annen_inntekt") - g(a, "lonn") - g(a, "lokaler") - g(a, "other_opex"));
  const lyEt = lyEb == null ? null : lyEb - (ly((a) => g(a, "avskrivning")) ?? 0);
  const lyRes = lyEt == null ? null : lyEt + (ly((a) => g(a, "netto_finans")) ?? 0);
  const salgT = sum(L.salg), lySalg = ly((a) => g(a, "salg"));
  const pctOf = (v: number | null, s: number | null) => (v == null || !s ? null : Math.round((v / s) * 1000) / 10);
  const pctRow = (label: string, vals: number[], tot: number, lyv: number | null, cost = false): BudgetRow => {
    const a = pctOf(same(vals), same(L.salg)), b = pctOf(lyv, lySalg);
    return { kind: "pct", label, values: vals.map((v, i) => pctOf(v, L.salg[i])), total: pctOf(tot, salgT), lastYear: b, change: a == null || b == null || !idx.length ? null : Math.round((vs ? b - a : a - b) * 10) / 10, cost };
  };
  const COST = new Set<BudgetKey>(["varekost", "lonn", "lokaler", "other_opex", "avskrivning"]);
  const input = (key: BudgetKey, label: string): BudgetRow => { const lyv = ly((a) => g(a, key)); return { kind: "sub", label, key, values: L[key], total: sum(L[key]), lastYear: lyv, change: chg(L[key], lyv), cost: COST.has(key) }; };
  const calc = (kind: BudgetRow["kind"], label: string, vals: number[], lyv: number | null, cost = false): BudgetRow => ({ kind, label, values: vals, total: sum(vals), lastYear: lyv, change: chg(vals, lyv), cost });
  const sec = (label: string): BudgetRow => ({ kind: "section", label, values: [], total: null, lastYear: null });
  const rows: BudgetRow[] = [
    sec("Driftsinntekter"), input("salg", "Salgsinntekter"),
    sec("Varekostnad"), input("varekost", "Varekostnad"), pctRow("Varekostnad i % av salg", L.varekost, sum(L.varekost), ly((a) => g(a, "varekost")), true),
    calc("res", "Bruttofortjeneste", brutto, lyBr), pctRow("Bruttomargin", brutto, sum(brutto), lyBr),
    sec("Andre driftsinntekter"), input("annen_inntekt", "Andre driftsinntekter"),
    sec("Lønnskostnader"), input("lonn", "Lønnskostnader"), pctRow("Lønnskostnader i % av salg", L.lonn, sum(L.lonn), ly((a) => g(a, "lonn")), true),
    sec("Lokaler"), input("lokaler", "Lokaler"), pctRow("Lokaler i % av salg", L.lokaler, sum(L.lokaler), ly((a) => g(a, "lokaler")), true),
    sec("Andre driftskostnader"), input("other_opex", "Andre driftskostnader"), pctRow("Andre driftskostnader i % av salg", L.other_opex, sum(L.other_opex), ly((a) => g(a, "other_opex")), true),
    calc("tot", "Sum driftskostnader (lønn, lokaler og andre)", opex, lyOp, true),
    calc("res", "Resultat før avskrivninger (EBITDA)", ebitda, lyEb), pctRow("EBITDA-margin", ebitda, sum(ebitda), lyEb),
    sec("Av- og nedskrivninger"), input("avskrivning", "Av- og nedskrivninger"),
    calc("res", "Driftsresultat (EBIT)", ebit, lyEt), pctRow("EBIT-margin", ebit, sum(ebit), lyEt),
    sec("Finansposter"), input("netto_finans", "Netto finansposter (inntekter − kostnader)"),
    calc("fin", "Resultat før skatt", res, lyRes), pctRow("Resultatmargin før skatt", res, sum(res), lyRes),
  ];
  return { rows, lastYearMonths: lyMonths.length, changeMonths: idx, cmpYear, vsActual: vs };
}
