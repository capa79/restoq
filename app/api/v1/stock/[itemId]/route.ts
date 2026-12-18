import { computeStock, loadStockData } from "@/lib/stock";
import { v1auth, v1json } from "@/lib/v1";

/** GET /api/v1/stock/{itemId} – beholdning og forslag for én vare. */
export async function GET(req: Request, ctx: { params: Promise<{ itemId: string }> }) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const id = decodeURIComponent((await ctx.params).itemId);
  const s = computeStock(await loadStockData(k.orgId));
  const item = s.items.find((i) => i.itemId === id);
  if (!item) return v1json({ error: "not_found", message: "Fant ikke varen." }, 404);
  return v1json({ asOf: s.asOf, lastCount: s.lastCount, ...item });
}
