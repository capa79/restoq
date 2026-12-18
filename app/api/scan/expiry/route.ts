import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";
import { loadCatalog, resolveItem } from "@/lib/scan/items";
import { numIn, r3, validDate } from "@/lib/scan/tx";
import { daysBetween, osloToday } from "@/lib/stock";

export type ExpiryDoc = { itemId: string; exp: string; date: string; lot?: string; qty?: number; note?: string; by?: string; ts?: number; done?: boolean; doneTs?: number; doneBy?: string };

/**
 * GET /api/scan/expiry?itemId=&all=1 – registrerte utløpsdatoer som fortsatt gjelder (nyeste telling ikke tatt med),
 * tidligst først. Uten itemId: alle varer.
 */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const itemId = sp.get("itemId"), all = sp.get("all") === "1";
  const { rows } = await (await db()).query(
    "SELECT id, data FROM docs WHERE org_id = $1 AND col = 'expiry' AND ($2::text IS NULL OR data->>'itemId' = $2) AND ($3 OR COALESCE((data->>'done')::boolean, false) = false) ORDER BY data->>'exp' LIMIT 500",
    [u.orgId, itemId, all]
  );
  const cat = await loadCatalog(u.orgId);
  const byId = new Map(cat.items.map((i) => [i.id, i]));
  const today = osloToday();
  return sjson({
    expiries: rows.map((r) => {
      const e = r.data as ExpiryDoc; const it = byId.get(e.itemId);
      return { id: r.id, itemId: e.itemId, name: it?.name ?? e.itemId, unit: it?.unit || "stk", expiry: e.exp, daysLeft: daysBetween(today, e.exp), lot: e.lot ?? null, qty: e.qty ?? null, registered: e.date, by: e.by ?? null, done: !!e.done };
    }),
  });
}

/**
 * POST /api/scan/expiry – registrer best før / siste forbruksdag for en vare som står på lager.
 * Body: { opId, itemId | code, expiry?, lot?, qty?, note? }. Med en GS1-kode kan dato og lot komme fra koden.
 * Den tidligste registrerte datoen brukes i Restoq (svinnrisiko og «Bruk først») til neste varetelling.
 */
export async function POST(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return sjson({ error: "bad_request", message: "Body må være JSON." }, 400);
  return onceOp(u.orgId, b.opId, async () => {
    const cat = await loadCatalog(u.orgId);
    const code = b.code ? parseCode(String(b.code)) : null;
    const ref = resolveItem(cat.items, { itemId: b.itemId, code: code?.gtin ?? b.code });
    if ("error" in ref) return { status: 422, body: { error: "unknown_item", message: ref.error } };
    const exp = b.expiry ? String(b.expiry) : code?.expiry ?? "";
    if (!validDate(exp)) return { status: 422, body: { error: "invalid", message: "Utløpsdato mangler eller er ugyldig (ÅÅÅÅ-MM-DD)." } };
    const today = osloToday();
    const qty = numIn(b.qty);
    if (qty != null && qty < 0) return { status: 422, body: { error: "invalid", message: "Antall kan ikke være negativt." } };
    const e: ExpiryDoc = { itemId: ref.item.id, exp, date: today, by: u.name, ts: Date.now(), ...(String(b.lot ?? code?.lot ?? "").trim() ? { lot: String(b.lot ?? code?.lot).trim().slice(0, 40) } : {}), ...(qty != null ? { qty: r3(qty) } : {}), ...(String(b.note ?? "").trim() ? { note: String(b.note).trim().slice(0, 300) } : {}) };
    const id = newId();
    await (await db()).query("INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'expiry', $2, $3, $4, now())", [u.orgId, id, JSON.stringify(e), u.id]);
    await audit(u.label, "registrerte utløpsdato", `${ref.item.name}: ${exp}${e.lot ? ` (lot ${e.lot})` : ""}`, u.orgId);
    const days = daysBetween(today, exp);
    return { status: 201, body: { id, item: { id: ref.item.id, name: ref.item.name, unit: ref.item.unit || "stk" }, expiry: exp, daysLeft: days, lot: e.lot ?? null, qty: e.qty ?? null, warning: days < 0 ? "Datoen er passert. Vurder å avskrive varen." : days <= 2 ? "Går ut snart – bruk først." : null } };
  });
}
