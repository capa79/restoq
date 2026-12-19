import { parseCode } from "@/lib/scan/gs1";
import { findByCode, itemView, loadCatalog } from "@/lib/scan/items";
import { scanAuth, sjson } from "@/lib/scan/auth";
import { catalogLookup } from "@/lib/catalog";
import { computeStock, loadStockData } from "@/lib/stock";

/**
 * GET /api/scan/lookup?code=… – hva en skannet kode er: tolket strekkode (GTIN, best før, lot osv. fra GS1-koder)
 * og varen den er koblet til, med beregnet beholdning. Ukjent kode gir item: null, så appen kan tilby «Koble til vare»,
 * og catalog: forslag fra den felles EAN-databasen (navn, størrelse, lagertype, kategori) hvis et annet sted har koden.
 */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const raw = new URL(req.url).searchParams.get("code") ?? "";
  if (!raw.trim()) return sjson({ error: "invalid", message: "code mangler." }, 422);
  const parsed = parseCode(raw);
  const cat = await loadCatalog(u.orgId);
  const lookupKey = parsed.gtin14 ?? raw;
  const hits = findByCode(cat.items, lookupKey);
  let stock: Record<string, unknown> | null = null;
  if (hits.length === 1) {
    const row = computeStock(await loadStockData(u.orgId)).items.find((r) => r.itemId === hits[0].id);
    if (row) stock = { onHand: row.onHand, unit: row.unit, expiry: row.expiry, daysToExpiry: row.daysToExpiry, status: row.status, openOrders: row.openOrders };
  }
  // Felles EAN-database: forslag til navn og kategori når strekkoden ikke er koblet hos dette stedet
  const catalog = !hits.length && parsed.gtin14 ? await catalogLookup(parsed.gtin14).catch(() => null) : null;
  return sjson({
    parsed,
    catalog,
    item: hits.length === 1 ? itemView(hits[0], cat.sups, true) : null,
    matches: hits.length > 1 ? hits.map((h) => itemView(h, cat.sups, true)) : [],
    stock,
    warning: parsed.kind === "ean" && !parsed.checkOk ? "Kontrollsifferet stemmer ikke. Skann koden på nytt." : null,
  });
}
