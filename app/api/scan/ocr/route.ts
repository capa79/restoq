import { audit, db } from "@/lib/db";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { scanAuth, sjson } from "@/lib/scan/auth";
import { readLabel, suggestedExpiry } from "@/lib/scan/ocr";
import { osloToday } from "@/lib/stock";

const DAILY_LIMIT = 300; // bilder per kunde per døgn
const MAX = 8 * 1024 * 1024;

/**
 * POST /api/scan/ocr – les datoer og merking fra et bilde av varen (best før, siste forbruksdag, lot, EAN under strekkoden).
 * Body: bildet som multipart/form-data (felt «image») eller JSON { imageBase64 }. JPEG, PNG eller WebP, maks 8 MB.
 * Svar: { dates: [{ date, kind, text, confidence }], suggestedExpiry, lot, gtin, … }. Brukeren bekrefter datoen i appen.
 */
export async function POST(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  if (!invoiceReaderEnabled()) return sjson({ error: "unavailable", message: "Lesing av datoer er ikke satt opp. Skriv inn datoen." }, 503);
  let img: Buffer | null = null;
  const ct = req.headers.get("content-type") ?? "";
  try {
    if (ct.includes("multipart/form-data")) {
      const f = (await req.formData()).get("image");
      if (f && typeof f === "object" && "arrayBuffer" in f) img = Buffer.from(await f.arrayBuffer());
    } else {
      const b = await req.json().catch(() => null);
      if (b?.imageBase64) img = Buffer.from(String(b.imageBase64).replace(/^data:[^,]*,/, ""), "base64");
    }
  } catch { img = null; }
  if (!img || img.length < 100) return sjson({ error: "invalid", message: "Bildet mangler." }, 422);
  if (img.length > MAX) return sjson({ error: "too_large", message: "Bildet er større enn 8 MB." }, 413);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'leste etikett med Claude' AND created_at > now() - interval '24 hours'", [u.orgId])).rows[0].n);
  if (used >= DAILY_LIMIT) return sjson({ error: "limit", message: `Grensen på ${DAILY_LIMIT} bilder per døgn er nådd. Skriv inn datoen.` }, 429);
  const today = osloToday();
  try {
    const r = await readLabel(img, today);
    await audit(u.label, "leste etikett med Claude", `${r.dates.length} datoer`, u.orgId);
    return sjson({ ...r, suggestedExpiry: suggestedExpiry(r, today) });
  } catch (e) {
    if (e instanceof AiCreditError) return sjson({ error: "credit", message: "Lesing av datoer virker ikke akkurat nå. Skriv inn datoen." }, 402);
    return sjson({ error: "failed", message: e instanceof Error ? e.message : "Kunne ikke lese bildet." }, 502);
  }
}
