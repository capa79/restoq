import { apiUser, json } from "@/lib/api-auth";
import { catalogLookup, catalogSearch } from "@/lib/catalog";

/** GET /api/catalog?code=… | ?q=… – felles EAN-database (for appen i nettleseren). Se /api/scan/catalog. */
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const code = sp.get("code");
  if (code) return json({ entry: await catalogLookup(code) });
  const q = sp.get("q") ?? "";
  return json({ results: q.trim().length >= 2 ? await catalogSearch(q) : [] });
}
