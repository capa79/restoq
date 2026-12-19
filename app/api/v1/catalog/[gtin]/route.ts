import { catalogLookup } from "@/lib/catalog";
import { v1auth, v1json } from "@/lib/v1";

/** GET /api/v1/catalog/{gtin} – produktopplysninger fra Restoqs felles EAN-database (navn, størrelse, enhet, lagertype, kategori). 404 hvis ukjent. */
export async function GET(req: Request, ctx: { params: Promise<{ gtin: string }> }) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const e = await catalogLookup((await ctx.params).gtin);
  return e ? v1json({ product: e }) : v1json({ error: "not_found", message: "Strekkoden finnes ikke i Restoqs EAN-database." }, 404);
}
