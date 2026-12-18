import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";
import { loadCatalog, resolveItem } from "@/lib/scan/items";
import { inTx, numIn, r3, validDate } from "@/lib/scan/tx";
import { osloToday } from "@/lib/stock";

type Line = { q?: number | string | null; exp?: string; sc?: number; by?: string };
type Count = { date: string; status: string; lines?: Record<string, Line>; ts?: number; runStart?: number; elapsedMs?: number; startedBy?: string };

const openCount = async (orgId: number) =>
  (await (await db()).query("SELECT id, data FROM docs WHERE org_id = $1 AND col = 'counts' AND data->>'status' IN ('pågår', 'pause') ORDER BY updated_at DESC LIMIT 1", [orgId])).rows[0] as { id: string; data: Count } | undefined;

const summary = (id: string, c: Count) => ({
  id, date: c.date, status: c.status,
  countedItems: Object.values(c.lines || {}).filter((l) => l && l.q != null && l.q !== "").length,
});

/** GET /api/scan/count?itemId= – påbegynt varetelling (eller null), og hva som er talt av varen. */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const o = await openCount(u.orgId);
  const itemId = new URL(req.url).searchParams.get("itemId");
  const l = o && itemId ? o.data.lines?.[itemId] : null;
  return sjson({ count: o ? summary(o.id, o.data) : null, line: l && l.q != null && l.q !== "" ? { qty: Number(l.q), expiry: l.exp ?? null, by: l.by ?? null } : null });
}

/**
 * POST /api/scan/count – registrer talt antall i den påbegynte varetellingen.
 * Body: { opId, itemId | code, qty, mode?: "add" | "set", expiry?, start?, date? }
 *  - mode «add» (standard) legger til det talte (flere kolli av samme vare), «set» erstatter.
 *  - expiry: tidligste utløpsdato (ved «add» beholdes den tidligste).
 *  - Finnes ingen påbegynt telling, svares 409; start: true starter en ny (dato i dag eller date).
 * Tellingen fullføres og signeres i Restoq (Varer → Varetelling) som før.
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
    if (qty == null || qty < 0 || qty > 1e6) return { status: 422, body: { error: "invalid", message: "Antall må være et tall fra 0 og opp." } };
    const mode = b.mode === "set" ? "set" : "add";
    const exp = b.expiry ? String(b.expiry) : code?.expiry ?? "";
    if (exp && !validDate(exp)) return { status: 422, body: { error: "invalid", message: "Utløpsdato må være ÅÅÅÅ-MM-DD." } };
    const today = osloToday();
    const res = await inTx(async (c) => {
      let row = (await c.query("SELECT id, data FROM docs WHERE org_id = $1 AND col = 'counts' AND data->>'status' IN ('pågår', 'pause') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE", [u.orgId])).rows[0] as { id: string; data: Count } | undefined;
      let started = false;
      if (!row) {
        if (b.start !== true) return null;
        const date = b.date ? String(b.date) : today;
        if (!validDate(date) || date > today) return { bad: "Tellingsdatoen må være i dag eller tidligere." };
        row = { id: newId(), data: { date, status: "pågår", lines: {}, ts: Date.now(), runStart: Date.now(), elapsedMs: 0, startedBy: u.name } };
        await c.query("INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'counts', $2, $3, $4, now())", [u.orgId, row.id, JSON.stringify(row.data), u.id]);
        started = true;
      }
      const L = { ...(row.data.lines || {}) };
      const prev = L[ref.item.id] || {};
      const had = prev.q != null && prev.q !== "" ? Number(prev.q) : 0;
      const q = r3(mode === "add" ? had + qty : qty);
      const newExp = exp ? (mode === "add" && prev.exp && prev.exp < exp ? prev.exp : exp) : prev.exp;
      L[ref.item.id] = { ...prev, q, ...(newExp ? { exp: newExp } : {}), sc: Date.now(), by: u.name };
      const data = { ...row.data, lines: L };
      await c.query("UPDATE docs SET data = $3, updated_by = $4, updated_at = now() WHERE org_id = $1 AND col = 'counts' AND id = $2", [u.orgId, row.id, JSON.stringify(data), u.id]);
      return { id: row.id, data, started, q, exp: newExp ?? null, had };
    });
    if (!res) {
      return { status: 409, body: { error: "no_open_count", message: "Ingen varetelling er påbegynt. Vil du starte en ny telling?" } };
    }
    if ("bad" in res) return { status: 422, body: { error: "invalid", message: res.bad } };
    if (res.started) await audit(u.label, "startet varetelling", `${res.data.date} (skanner)`, u.orgId);
    return { status: 200, body: { count: summary(res.id, res.data), started: res.started, item: { id: ref.item.id, name: ref.item.name, unit: ref.item.unit || "stk" }, qty: res.q, previousQty: res.had, expiry: res.exp } };
  });
}
