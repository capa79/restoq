import { computeStock, loadStockData } from "@/lib/stock";
import { v1auth, v1json } from "@/lib/v1";

/** GET /api/v1/stock – beregnet beholdning og bestillingsforslag per vare (samme tall som i appen).
 *  Filtre: supplier, storageType, status (bestill|snart|ok|tell|behov), active (true|false), q (søk i navn/varenr). */
export async function GET(req: Request) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const sp = new URL(req.url).searchParams;
  const s = computeStock(await loadStockData(k.orgId));
  const sup = sp.get("supplier")?.toUpperCase(), stor = sp.get("storageType"), status = sp.get("status"), active = sp.get("active"), q = sp.get("q")?.toLowerCase();
  const items = s.items.filter((i) =>
    (!sup || i.supplier === sup) && (!stor || i.storageType === stor) && (!status || i.status === status) &&
    (active == null || String(i.active) === active) && (!q || i.name.toLowerCase().includes(q) || String(i.itemNo).toLowerCase().includes(q)));
  const totals = { items: items.length, value: Math.round(items.reduce((t, i) => t + (i.value || 0), 0) * 100) / 100, toOrder: items.filter((i) => i.status === "bestill").length, suggestedValue: Math.round(items.reduce((t, i) => t + (i.suggestedValue || 0), 0) * 100) / 100 };
  return v1json({ asOf: s.asOf, lastCount: s.lastCount, expectedSalesPerWeek: s.expectedSalesPerWeek, totals, items });
}
