import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";
import { codesOf, loadCatalog, resolveItem, type ScanItem } from "@/lib/scan/items";
import { inTx, numIn, r3, validDate } from "@/lib/scan/tx";
import { osloToday } from "@/lib/stock";

type OLine = { id: string; qty: number; recv?: number | null; price?: number; exp?: string; lot?: string; extra?: boolean };
type Order = { sup: string; status: string; orderDate?: string; deliveryDate?: string; lines: OLine[]; total?: number; partial?: number; [k: string]: unknown };
const TEMP_MAX = { kjol: 4, frys: -18 };
const r2 = (n: number) => Math.round(n * 100) / 100;
const total = (ls: OLine[]) => r2(ls.reduce((a, l) => a + Number(l.qty || 0) * Number(l.price || 0), 0));

/** GET /api/scan/receive – åpne bestillinger (status «bestilt») med varelinjer og strekkoder, til varemottak. */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const cat = await loadCatalog(u.orgId);
  const byId = new Map(cat.items.map((i) => [i.id, i]));
  const { rows } = await (await db()).query("SELECT id, data FROM docs WHERE org_id = $1 AND col = 'orders' AND data->>'status' = 'bestilt' ORDER BY data->>'deliveryDate'", [u.orgId]);
  return sjson({
    orders: rows.map((r) => {
      const o = r.data as Order;
      return {
        id: r.id, supplier: o.sup, supplierName: cat.sups[o.sup]?.name || o.sup, orderDate: o.orderDate ?? null, deliveryDate: o.deliveryDate ?? null,
        lines: (o.lines || []).map((l) => { const it = byId.get(l.id); return { itemId: l.id, name: it?.name ?? l.id, itemNo: it?.no ?? "", unit: it?.unit || "stk", storage: it?.stor || null, ordered: Number(l.qty) || 0, codes: it ? codesOf(it) : [] }; }),
      };
    }),
  });
}

type InLine = { item: ScanItem; qty: number; exp?: string; lot?: string };

/**
 * POST /api/scan/receive – registrer varemottak.
 * Body: { opId, orderId?, date?, lines: [{ itemId | code, qty, expiry?, lot? }], partial?, unscanned?: "ordered" | "zero",
 *         temp?: { kjol?, frys? }, note?, slipFileId? }
 *  - Med orderId: mottak mot bestillingen. Bestilte varer som ikke er med i lines, regnes som mottatt slik de ble bestilt
 *    (som i Restoq), eller som ikke mottatt med unscanned: "zero". Varer som ikke var bestilt, legges til.
 *    partial: true = dellevering; resten blir stående som åpen bestilling.
 *  - Uten orderId: mottak uten bestilling, ett mottak per leverandør.
 *  - Utløpsdato og lot kan også komme fra GS1-strekkoden (code).
 */
export async function POST(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return sjson({ error: "bad_request", message: "Body må være JSON." }, 400);
  return onceOp(u.orgId, b.opId, async () => {
    const today = osloToday();
    const date = b.date ? String(b.date) : today;
    if (!validDate(date) || date > today) return { status: 422, body: { error: "invalid", message: "Leveringsdatoen må være i dag eller tidligere." } };
    if (!Array.isArray(b.lines) || b.lines.length > 500) return { status: 422, body: { error: "invalid", message: "lines må være en liste (høyst 500)." } };
    const cat = await loadCatalog(u.orgId);
    const errs: string[] = [];
    const got = new Map<string, InLine>();
    b.lines.forEach((l: Record<string, unknown>, i: number) => {
      const code = l?.code ? parseCode(String(l.code)) : null;
      const ref = resolveItem(cat.items, { itemId: l?.itemId, code: code?.gtin ?? l?.code });
      if ("error" in ref) return void errs.push(`linje ${i + 1}: ${ref.error}`);
      const qty = numIn(l.qty);
      if (qty == null || qty < 0) return void errs.push(`linje ${i + 1}: antall må være 0 eller mer`);
      const exp = l.expiry ? String(l.expiry) : code?.expiry ?? "";
      if (exp && !validDate(exp)) return void errs.push(`linje ${i + 1}: utløpsdato må være ÅÅÅÅ-MM-DD`);
      const lot = String(l.lot ?? code?.lot ?? "").slice(0, 40);
      const prev = got.get(ref.item.id);
      got.set(ref.item.id, { item: ref.item, qty: r3((prev?.qty ?? 0) + qty), exp: [exp, prev?.exp].filter(Boolean).sort()[0] || undefined, lot: lot || prev?.lot });
    });
    if (errs.length) return { status: 422, body: { error: "invalid", message: errs.slice(0, 10).join("; ") } };

    // Temperatur, merknad og bilde av pakkseddelen (som i Restoq)
    const extra: Record<string, unknown> = {};
    const k = numIn(b.temp?.kjol), f = numIn(b.temp?.frys);
    if (k != null || f != null) extra.temp = { ...(k != null ? { kjol: k } : {}), ...(f != null ? { frys: f } : {}) };
    if ((k != null && k > TEMP_MAX.kjol) || (f != null && f > TEMP_MAX.frys)) extra.tempWarn = true;
    const note = String(b.note ?? "").trim().slice(0, 500);
    if (note) extra.rcvNote = note;
    if (b.slipFileId) {
      const fr = (await (await db()).query("SELECT id, name FROM files WHERE org_id = $1 AND id = $2", [u.orgId, String(b.slipFileId)])).rows[0];
      if (!fr) return { status: 422, body: { error: "invalid", message: "Fant ikke bildet av pakkseddelen. Last det opp på nytt." } };
      extra.slipFile = { id: fr.id, name: fr.name };
    }
    const stamp = { receivedTs: Date.now(), receivedBy: u.name, via: "skanner" };

    if (b.orderId) {
      const orderId = String(b.orderId);
      const res = await inTx(async (c) => {
        const row = (await c.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'orders' AND id = $2 FOR UPDATE", [u.orgId, orderId])).rows[0];
        if (!row) return { status: 404, body: { error: "not_found", message: "Fant ikke bestillingen." } };
        const o = row.data as Order;
        if (o.status !== "bestilt") return { status: 409, body: { error: "conflict", message: o.status === "mottatt" ? "Bestillingen er allerede registrert som mottatt." : "Bestillingen er kansellert." } };
        const wrong = [...got.values()].filter((g) => g.item.sup !== o.sup);
        if (wrong.length) return { status: 422, body: { error: "wrong_supplier", message: `${wrong.map((g) => g.item.name).join(", ")} er ikke fra ${cat.sups[o.sup]?.name || o.sup}. Registrer ${wrong.length === 1 ? "den" : "dem"} som mottak uten bestilling.`, items: wrong.map((g) => g.item.id) } };
        const zero = b.unscanned === "zero";
        const lines: OLine[] = (o.lines || []).map((l) => {
          const g = got.get(l.id);
          const out: OLine = { ...l, recv: g ? g.qty : zero ? 0 : Number(l.qty) || 0 };
          delete out.exp; delete out.lot;
          if (g?.exp) out.exp = g.exp;
          if (g?.lot) out.lot = g.lot;
          return out;
        });
        for (const [id, g] of got) if (!lines.some((l) => l.id === id)) lines.push({ id, qty: 0, recv: g.qty, price: Number(g.item.price) || 0, extra: true, ...(g.exp ? { exp: g.exp } : {}), ...(g.lot ? { lot: g.lot } : {}) });
        const part = b.partial === true && lines.some((l) => Number(l.recv) < Number(l.qty) - 1e-6);
        if (part) {
          const rec = lines.filter((l) => Number(l.recv) > 0).map((l) => ({ ...l, qty: Number(l.recv) }));
          const rest = lines.filter((l) => !l.extra && Number(l.qty) - Number(l.recv) > 1e-6).map((l) => { const { recv: _r, exp: _e, lot: _l, ...x } = l; return { ...x, qty: r2(Number(l.qty) - Number(l.recv)) }; });
          if (!rec.length) return { status: 422, body: { error: "invalid", message: "Ingen varer er registrert som mottatt." } };
          const newId_ = newId();
          await c.query("INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'orders', $2, $3, $4, now())", [u.orgId, newId_, JSON.stringify({ ...o, ...extra, ...stamp, lines: rec, status: "mottatt", deliveryDate: date, partOf: orderId, total: total(rec) }), u.id]);
          await c.query("UPDATE docs SET data = $3, updated_by = $4, updated_at = now() WHERE org_id = $1 AND col = 'orders' AND id = $2", [u.orgId, orderId, JSON.stringify({ ...o, lines: rest, total: total(rest), partial: (o.partial || 0) + 1 }), u.id]);
          return { status: 201, body: { receipts: [{ id: newId_, supplier: o.sup, lines: rec.length, partial: true }], remainingLines: rest.length, tempWarn: !!extra.tempWarn, sup: o.sup } };
        }
        const done = { ...o, ...extra, ...stamp, lines, status: "mottatt", deliveryDate: date };
        await c.query("UPDATE docs SET data = $3, updated_by = $4, updated_at = now() WHERE org_id = $1 AND col = 'orders' AND id = $2", [u.orgId, orderId, JSON.stringify(done), u.id]);
        const dev = lines.filter((l) => Math.abs(Number(l.recv) - Number(l.qty)) > 1e-6).length;
        return { status: 200, body: { receipts: [{ id: orderId, supplier: o.sup, lines: lines.length, partial: false }], deviations: dev, tempWarn: !!extra.tempWarn, sup: o.sup } };
      });
      if (res.status < 300) await audit(u.label, "registrerte varemottak", `${cat.sups[String(res.body.sup)]?.name ?? res.body.sup}${res.body.remainingLines ? " (dellevering)" : ""}`, u.orgId);
      delete (res.body as Record<string, unknown>).sup;
      return res;
    }

    // Mottak uten bestilling: ett mottak per leverandør
    const list = [...got.values()].filter((g) => g.qty > 0);
    if (!list.length) return { status: 422, body: { error: "invalid", message: "Skann minst én vare med antall." } };
    const bySup = new Map<string, InLine[]>();
    for (const g of list) bySup.set(g.item.sup, [...(bySup.get(g.item.sup) || []), g]);
    const receipts: { id: string; supplier: string; lines: number; partial: boolean }[] = [];
    await inTx(async (c) => {
      for (const [sup, gs] of bySup) {
        const lines: OLine[] = gs.map((g) => ({ id: g.item.id, qty: g.qty, recv: g.qty, price: Number(g.item.price) || 0, ...(g.exp ? { exp: g.exp } : {}), ...(g.lot ? { lot: g.lot } : {}) }));
        const id = newId();
        await c.query("INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'orders', $2, $3, $4, now())", [u.orgId, id, JSON.stringify({ sup, orderDate: date, deliveryDate: date, status: "mottatt", noOrder: true, lines, total: total(lines), ts: Date.now(), ...extra, ...stamp }), u.id]);
        receipts.push({ id, supplier: sup, lines: lines.length, partial: false });
      }
    });
    await audit(u.label, "registrerte mottak uten bestilling", receipts.map((r) => `${cat.sups[r.supplier]?.name ?? r.supplier}: ${r.lines} varer`).join(", "), u.orgId);
    return { status: 201, body: { receipts, tempWarn: !!extra.tempWarn } };
  });
}
