import { catalogLookup, catalogSearch } from "@/lib/catalog";
import { scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";

/**
 * GET /api/scan/catalog?code=… | ?q=… – felles EAN-database for alle Restoq-kunder.
 * code: produktopplysninger for strekkoden (navn, størrelse, enhet, lagertype, kategori), eller entry: null.
 * q: søk på navn. Pris, leverandør og hvem som har varen deles aldri.
 */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const code = sp.get("code");
  if (code) return sjson({ entry: await catalogLookup(parseCode(code).gtin14 ?? code) });
  const q = sp.get("q") ?? "";
  return sjson({ results: q.trim().length >= 2 ? await catalogSearch(q) : [] });
}
