// Lagerberegning på serveren for API-et (GET /api/v1/stock).
// Samme logikk som compute() i public/restoq-app.js, så API-et og appen viser samme beholdning og samme forslag.
// Endres beregningen i appen, må den endres her også.
import { db } from "./db";

export const STORES = ["Kjøl", "Frys", "Tørr", "Romtemp."] as const;
export const FREQ_DEFAULT: Record<string, number> = { "Kjøl": 3.5, "Frys": 7, "Tørr": 14, "Romtemp.": 14 };

/** Årsaker til avskrivning (samme liste som i appen). t: kassert = svinn, uttak = mva-uttak (mval. § 8-3), utvikling = R&D. */
export const WASTE_REASONS: { k: string; t: "kassert" | "uttak" | "utvikling" }[] = [
  { k: "Brekkasje", t: "kassert" }, { k: "Utgått på dato", t: "kassert" }, { k: "Bedervet / feil oppbevaring", t: "kassert" },
  { k: "Feil i produksjon", t: "kassert" }, { k: "Overproduksjon", t: "kassert" }, { k: "Returnert av gjest", t: "kassert" },
  { k: "R&D (menytesting)", t: "utvikling" }, { k: "Personalmat", t: "uttak" }, { k: "Representasjon", t: "uttak" }, { k: "Annet", t: "kassert" },
];
const REASON_ALIAS: Record<string, string> = { Skadet: "Brekkasje" };
export const reasonOf = (r: unknown) => REASON_ALIAS[String(r ?? "")] || String(r || "Annet");
export const reasonInfo = (r: unknown) => WASTE_REASONS.find((x) => x.k === reasonOf(r)) || { k: reasonOf(r), t: "kassert" as const };

// ---- datoer (ÅÅÅÅ-MM-DD, norsk tid) ----
const DAY = 864e5;
const ms = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY);
export const addDays = (s: string, n: number) => new Date(ms(s) + n * DAY).toISOString().slice(0, 10);
export const osloToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const weekday = (s: string) => new Date(ms(s)).getUTCDay();

export const normNo = (s: unknown) => String(s || "").replace(/[^A-Za-z0-9]/g, "").replace(/^0+/, "").toUpperCase();
const storFix = (v: unknown): string => {
  if (!v || (STORES as readonly string[]).includes(String(v))) return String(v || "");
  const t = String(v).toLowerCase();
  if (/frozen|tiefk|mroź|mroz|congel|frys/.test(t)) return "Frys";
  if (/chill|kühl|kuhl|chłod|chlod|refrig|kjøl|kjol/.test(t)) return "Kjøl";
  if (/ambient|room|raum|pokoj|ambiente|romtemp/.test(t)) return "Romtemp.";
  if (/dry|trocken|such|seco|tørr|torr/.test(t)) return "Tørr";
  return String(v);
};

type Sup = { name?: string; interval?: number; lead?: number; safety?: number; wd?: number[]; placeholder?: boolean };
type Settings = { suppliers?: Record<string, Sup>; freq?: Record<string, number>; weeks?: { from: string; sales: number }[]; expectedSales?: number | null; planday?: { useForSales?: boolean; foodShare?: number } };
export type ItemCfg = { id: string; sup: string; no: string; name: string; unit?: string; price?: number; stor?: string; group?: string; cat?: string; pack?: number; shelf?: number | null; manual?: number | string | null; active?: boolean; h100?: number; removed?: boolean; custom?: boolean; gtin?: string };
type CountLine = { q?: number | string | null; exp?: string; p?: number; t?: number };
type Count = { id: string; date: string; status: string; lines?: Record<string, CountLine>; sales?: number | null; ts?: number; doneTs?: number; signed?: Record<string, unknown>; source?: unknown };
type OrderLine = { id: string; qty?: number; recv?: number | null; price?: number; exp?: string };
type Order = { id: string; sup: string; status: string; orderDate?: string; deliveryDate?: string; lines?: OrderLine[] };
type Waste = { id: string; date: string; itemId: string; qty: number; reason?: string; type?: string; value?: number; comment?: string; by?: string; ts?: number };
type Adjust = { itemId: string; date: string; qty: number; ts?: number };
/** Utløpsdato registrert med skanner-appen (col «expiry»). done = partiet er brukt opp eller kastet. */
type Expiry = { id: string; itemId: string; exp: string; date: string; done?: boolean };

export type StockData = { settings: Settings; items: ItemCfg[]; counts: Count[]; orders: Order[]; waste: Waste[]; adjust: Adjust[]; expiry: Expiry[]; planday: { days?: Record<string, { plan?: number }> } | null };

/** Varene slik appen viser dem: varer i config/items som ikke er fjernet. */
export function itemsOf(ov: Record<string, ItemCfg> | undefined): ItemCfg[] {
  return Object.values(ov || {}).filter((o) => o && o.custom && !o.removed).map((o) => ({ h100: 0, ...o, stor: o.stor ? storFix(o.stor) : o.stor }));
}

export async function loadStockData(orgId: number): Promise<StockData> {
  const p = await db();
  const { rows } = await p.query("SELECT col, id, data FROM docs WHERE org_id = $1 AND col IN ('config','counts','orders','waste','adjust','expiry')", [orgId]);
  const d: StockData = { settings: {}, items: [], counts: [], orders: [], waste: [], adjust: [], expiry: [], planday: null };
  for (const r of rows) {
    if (r.col === "config") {
      if (r.id === "settings") d.settings = r.data || {};
      else if (r.id === "items") d.items = itemsOf(r.data?.ov);
      else if (r.id === "planday") d.planday = r.data || null;
    } else if (r.col === "counts") d.counts.push({ ...r.data, id: r.id });
    else if (r.col === "orders") d.orders.push({ ...r.data, id: r.id, lines: Array.isArray(r.data?.lines) ? r.data.lines : [] });
    else if (r.col === "waste") d.waste.push({ ...r.data, id: r.id });
    else if (r.col === "adjust") d.adjust.push({ ...r.data, id: r.id });
    else if (r.col === "expiry") d.expiry.push({ ...r.data, id: r.id });
  }
  return d;
}

/** Forventet matsalg per uke: fast tall i innstillingene, ellers Planday-plan neste 7 dager, ellers snitt av de 4 siste ukene. */
function expectedSales(set: Settings, planday: StockData["planday"], today: string): { value: number; source: string } {
  if (set.expectedSales) return { value: Number(set.expectedSales), source: "innstillinger" };
  const pl = set.planday || {};
  if (pl.useForSales) {
    const days = planday?.days || {};
    let sum = 0, n = 0;
    for (let i = 0; i < 7; i++) { const x = days[addDays(today, i)]; if (x && x.plan != null) { sum += Number(x.plan); n++; } }
    if (n) return { value: Math.round((sum * ((pl.foodShare ?? 0) > 0 ? pl.foodShare! : 100)) / 100), source: "planday" };
  }
  const w = [...(set.weeks || [])].sort((a, b) => (a.from < b.from ? -1 : 1)).slice(-4);
  return w.length ? { value: w.reduce((s, x) => s + x.sales, 0) / w.length, source: "ukesalg" } : { value: 100000, source: "standard" };
}

function nextDelivery(sp: Sup, from: string): string {
  const lead = Math.ceil(sp.lead || 1); const wd = sp.wd && sp.wd.length ? sp.wd : null;
  let d = addDays(from, lead);
  if (!wd) return d;
  for (let i = 0; i < 21; i++) { if (wd.includes(weekday(d))) return d; d = addDays(d, 1); }
  return addDays(from, lead);
}

const r2 = (n: number | null | undefined) => (n == null || !isFinite(n) ? null : Math.round(n * 100) / 100);

export type StockRow = ReturnType<typeof computeStock>["items"][number];

/** Beholdning og bestillingsforslag per vare (samme formler som appen). */
export function computeStock(d: StockData, today = osloToday()) {
  const set = d.settings || {}; const sups = set.suppliers || {};
  const freq = { ...FREQ_DEFAULT, ...(set.freq || {}) };
  const sales = expectedSales(set, d.planday, today);
  const done = d.counts.filter((c) => c.status === "fullført").sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts || 0) - (a.ts || 0)));
  const cur = done[0] || null, prev = done[1] || null;
  const rcv: { id: string; date?: string; qty: number; exp?: string | null }[] = []; const open: Record<string, number> = {};
  d.orders.forEach((o) => (o.lines || []).forEach((l) => {
    if (o.status === "mottatt") rcv.push({ id: l.id, date: o.deliveryDate, qty: l.recv != null ? Number(l.recv) : Number(l.qty || 0), exp: l.exp || null });
    else if (o.status === "bestilt") open[l.id] = (open[l.id] || 0) + Number(l.qty || 0);
  }));
  // Bare bevegelser ETTER tellingsdatoen telles: det som kom inn på tellingsdagen, er med i de talte antallene.
  const sumIn = (arr: { id: string; date?: string; qty: number }[], id: string, after: string, upTo?: string) =>
    arr.reduce((s, x) => s + (x.id === id && x.date && x.date > after && (!upTo || x.date <= upTo) ? Number(x.qty) || 0 : 0), 0);
  const wasteArr = d.waste.map((w) => ({ id: w.itemId, date: w.date, qty: Number(w.qty) || 0 }));
  const lastAdj: Record<string, Adjust> = {};
  d.adjust.forEach((a) => { const o = lastAdj[a.itemId]; if (!o || a.date > o.date || (a.date === o.date && (a.ts || 0) > (o.ts || 0))) lastAdj[a.itemId] = a; });
  const isCounted = (l?: CountLine) => !!l && l.q != null && l.q !== "";

  const items = d.items.map((it) => {
    const sp: Sup = sups[it.sup] || { interval: 7, lead: 1, safety: 2 };
    const cl = cur?.lines ? cur.lines[it.id] : undefined;
    const counted = isCounted(cl);
    let countDate: string | null = counted ? cur!.date : null;
    let stockAtCount = counted ? Number(cl!.q) : 0;
    let basis: "telling" | "justering" | null = counted ? "telling" : null;
    let expiry = counted && cl!.exp ? cl!.exp : null;
    const adj = lastAdj[it.id];
    if (adj && (!counted || adj.date > cur!.date || (adj.date === cur!.date && (adj.ts || 0) > (cur!.ts || 0)))) { countDate = adj.date; stockAtCount = Number(adj.qty) || 0; basis = "justering"; }
    let actual100: number | null = null;
    const pl = prev?.lines?.[it.id];
    if (counted && prev && isCounted(pl) && (cur!.sales || 0) > 0) {
      const u = Math.max(0, Number(pl!.q) + sumIn(rcv, it.id, prev.date, cur!.date) - sumIn(wasteArr, it.id, prev.date, cur!.date) - Number(cl!.q));
      actual100 = u / (cur!.sales! / 1e5);
    }
    const manual = it.manual != null && it.manual !== "";
    const usageSource = manual ? "manuell" : (actual100 || 0) > 0 ? "telling" : "innkjøp";
    const usageWeek = manual ? Number(it.manual) : (((actual100 || 0) > 0 ? actual100 : it.h100 || 0)! * sales.value) / 1e5;
    const daysSince = countDate ? Math.max(0, daysBetween(countDate, today)) : 0;
    const wasteSince = countDate ? sumIn(wasteArr, it.id, countDate) : 0;
    const usedSince = countDate ? (usageWeek / 7) * daysSince : 0;
    const rcvSince = countDate ? sumIn(rcv, it.id, countDate) : 0;
    const stockNow = Math.max(0, stockAtCount - wasteSince - usedSince + rcvSince);
    const openQty = open[it.id] || 0;
    const avail = stockNow + openQty;
    const cover = usageWeek > 0 ? avail / (usageWeek / 7) : null;
    const runsOut = cover != null ? addDays(today, Math.floor(cover)) : null;
    // Utløpsdatoer fra varemottak og fra skanneren etter tellingen teller også (tidligste dato vinner), som i appen
    const later = [
      ...rcv.filter((x) => x.id === it.id && x.exp && (!countDate || (x.date && x.date >= countDate))).map((x) => x.exp as string),
      ...(d.expiry || []).filter((x) => x.itemId === it.id && !x.done && x.exp && (!countDate || x.date >= countDate)).map((x) => x.exp),
    ];
    if (later.length) expiry = [expiry, ...later].filter(Boolean).sort()[0] as string;
    const daysToExp = expiry ? daysBetween(today, expiry) : null;
    const f = Number(freq[it.stor || ""]) > 0 ? Number(freq[it.stor || ""]) : FREQ_DEFAULT[it.stor || ""] || 7;
    const cycle = Math.max(sp.interval || 0, f);
    const horizon0 = cycle + (sp.lead || 0) + (sp.safety || 0);
    const horizon = (it.shelf || 0) > 0 ? Math.min(Number(it.shelf), horizon0) : horizon0;
    const target = (usageWeek / 7) * horizon;
    const reorderPoint = (usageWeek / 7) * ((sp.interval || 0) + (sp.lead || 0) + (sp.safety || 0));
    const pack = (it.pack || 0) > 0 ? Number(it.pack) : 1;
    const due = !countDate || avail < reorderPoint;
    let sugg = it.active && due ? Math.ceil(Math.max(0, Math.max(target, reorderPoint) - avail) / pack - 1e-9) * pack : 0;
    sugg = Math.round(sugg * 100) / 100;
    const lead = sp.lead || 0, iv = sp.interval || 0, saf = sp.safety || 0;
    const status = !it.active ? "behov" : !countDate ? "tell" : (cover ?? Infinity) < lead + iv ? "bestill" : (cover ?? Infinity) < lead + iv + saf ? "snart" : "ok";
    const wasteRisk = daysToExp != null && cover != null && daysToExp < Math.min(cover, (stockNow / Math.max(usageWeek, 0.0001)) * 7);
    const price = Number(it.price) || 0;
    return {
      itemId: it.id, supplier: it.sup, itemNo: it.no, name: it.name, unit: it.unit || "stk",
      storageType: it.stor || null, category: it.group || null, subcategory: it.cat || null, ean: it.gtin || null,
      active: !!it.active, price: r2(price),
      onHand: r2(stockNow), value: r2(stockNow * price),
      basis: basis ? { type: basis, date: countDate, qty: r2(stockAtCount) } : null,
      sinceBasis: countDate ? { received: r2(rcvSince), waste: r2(wasteSince), estimatedUsage: r2(usedSince), days: daysSince } : null,
      openOrders: r2(openQty), available: r2(avail),
      usagePerWeek: r2(usageWeek), usageSource,
      coverDays: cover == null ? null : Math.floor(cover), runsOutDate: runsOut,
      expiry, daysToExpiry: daysToExp, wasteRisk,
      reorderPoint: r2(reorderPoint), targetStock: r2(target), packSize: pack,
      suggestedQty: sugg, suggestedValue: r2(sugg * price),
      nextDeliveryDate: sups[it.sup] ? nextDelivery(sp, today) : null,
      status,
    };
  });
  return {
    asOf: today,
    lastCount: cur ? { id: cur.id, date: cur.date } : null,
    expectedSalesPerWeek: { value: Math.round(sales.value), source: sales.source },
    items,
  };
}

/** Finn varen fra itemId, eller fra leverandørkode + varenummer (som appen: samme leverandør og varenummer uten skilletegn og ledende nuller). */
export function findItem(items: ItemCfg[], ref: { itemId?: unknown; supplier?: unknown; itemNo?: unknown }): ItemCfg | null {
  if (ref.itemId) return items.find((i) => i.id === String(ref.itemId)) || null;
  const sup = String(ref.supplier || "").toUpperCase(); const no = normNo(ref.itemNo);
  if (!sup || !no) return null;
  return items.find((i) => i.sup === sup && normNo(i.no) === no) || null;
}

/** Sammendrag av en telling (uten signaturbildet). */
export function countSummary(c: Count, withLines: boolean) {
  const lines = Object.entries(c.lines || {}).filter(([, l]) => l && l.q != null && l.q !== "");
  const s = (c.signed || {}) as { name?: string; role?: string; at?: string; actualValue?: number; theoValue?: number; diff?: number; counted?: number; items?: number };
  return {
    id: c.id, date: c.date, status: c.status, countedItems: lines.length,
    signed: c.status === "fullført" ? { name: s.name || null, role: s.role || null, at: s.at || (c.doneTs ? new Date(c.doneTs).toISOString() : null) } : null,
    actualValue: s.actualValue ?? null, theoreticalValue: s.theoValue ?? null, difference: s.diff ?? null,
    salesSincePrevious: c.sales ?? null,
    source: c.source && typeof c.source === "object" && (c.source as { api?: string }).api ? "api" : c.source === "kom-i-gang" ? "kom-i-gang" : c.source ? "fil" : "app",
    ...(withLines ? { lines: lines.map(([itemId, l]) => ({ itemId, qty: Number(l.q), expiry: l.exp || null, price: l.p ?? null, theoretical: l.t ?? null })) } : {}),
  };
}
