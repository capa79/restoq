import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";
import { loadCatalog, resolveItem } from "@/lib/scan/items";
import { numIn, r3, validDate } from "@/lib/scan/tx";
import { osloToday, reasonInfo, reasonOf, WASTE_REASONS } from "@/lib/stock";

/**
 * POST /api/scan/waste – registrer avskrivning (trekkes fra lageret).
 * Body: { opId, itemId | code, qty, reason, comment?, date? }. Årsakene står i GET /api/scan/me (wasteReasons).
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
    const qty = numIn(b.qty);
    if (qty == null || qty <= 0) return { status: 422, body: { error: "invalid", message: "Antall må være større enn 0." } };
    const today = osloToday();
    const date = b.date ? String(b.date) : today;
    if (!validDate(date) || date > today) return { status: 422, body: { error: "invalid", message: "Datoen må være i dag eller tidligere." } };
    const reason = reasonOf(b.reason);
    if (!WASTE_REASONS.some((r) => r.k === reason)) return { status: 422, body: { error: "invalid", message: `Ukjent årsak «${String(b.reason ?? "")}».` } };
    const it = ref.item;
    const w = { date, itemId: it.id, qty: r3(qty), reason, type: reasonInfo(reason).t, comment: String(b.comment ?? "").slice(0, 500), value: Math.round(qty * (Number(it.price) || 0) * 100) / 100, by: u.name, ts: Date.now(), via: "skanner" };
    const id = newId();
    await (await db()).query("INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'waste', $2, $3, $4, now())", [u.orgId, id, JSON.stringify(w), u.id]);
    await audit(u.label, "registrerte avskrivning", `${w.qty} ${it.unit || "stk"} ${it.name} (${reason})`, u.orgId);
    return { status: 201, body: { id, item: { id: it.id, name: it.name, unit: it.unit || "stk" }, qty: w.qty, reason, type: w.type, value: w.value, date } };
  });
}
