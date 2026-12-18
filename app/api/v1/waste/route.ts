import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { DATE_RE, findItem, loadStockData, osloToday, reasonInfo, reasonOf, WASTE_REASONS } from "@/lib/stock";
import { v1auth, v1json } from "@/lib/v1";

type W = { date: string; itemId: string; qty: number; reason?: string; type?: string; comment?: string; value?: number; by?: string; ts?: number };
const out = (id: string, w: W) => ({ id, date: w.date, itemId: w.itemId, qty: w.qty, reason: reasonOf(w.reason), type: w.type || reasonInfo(w.reason).t, value: w.value ?? null, comment: w.comment || null, registeredBy: w.by || null, registeredAt: w.ts ? new Date(w.ts).toISOString() : null });

/** GET /api/v1/waste?from=&to=&itemId=&reason=&type= – avskrivninger, nyeste først (maks 1000). */
export async function GET(req: Request) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from"), to = sp.get("to"), itemId = sp.get("itemId"), reason = sp.get("reason"), type = sp.get("type");
  const { rows } = await (await db()).query(
    "SELECT id, data FROM docs WHERE org_id = $1 AND col = 'waste' AND ($2::text IS NULL OR data->>'date' >= $2) AND ($3::text IS NULL OR data->>'date' <= $3) AND ($4::text IS NULL OR data->>'itemId' = $4) ORDER BY data->>'date' DESC, updated_at DESC LIMIT 1000",
    [k.orgId, from && DATE_RE.test(from) ? from : null, to && DATE_RE.test(to) ? to : null, itemId]
  );
  const list = rows.map((r) => out(r.id, r.data)).filter((w) => (!reason || w.reason === reason) && (!type || w.type === type));
  const sum = (t: string) => Math.round(list.filter((w) => w.type === t).reduce((s, w) => s + (w.value || 0), 0) * 100) / 100;
  return v1json({ totals: { entries: list.length, kassert: sum("kassert"), uttak: sum("uttak"), utvikling: sum("utvikling") }, waste: list });
}

/**
 * POST /api/v1/waste – registrer avskrivning. Body: én registrering, eller { entries: [...] } (inntil 200, alt eller ingenting).
 * Felt: date?, itemId | supplier+itemNo, qty (> 0), reason, comment?. Verdien regnes ut fra varens innpris.
 */
export async function POST(req: Request) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return v1json({ error: "bad_request", message: "Body må være JSON." }, 400);
  const list: Record<string, unknown>[] = Array.isArray(b.entries) ? b.entries : [b];
  if (!list.length || list.length > 200) return v1json({ error: "invalid", message: "Send 1–200 registreringer." }, 422);
  const today = osloToday();
  const d = await loadStockData(k.orgId);
  const errs: string[] = []; const docs: { id: string; w: W }[] = [];
  list.forEach((e, i) => {
    const n = list.length > 1 ? `registrering ${i + 1}: ` : "";
    const it = e && typeof e === "object" ? findItem(d.items, e) : null;
    if (!it) return void errs.push(n + "ukjent vare (bruk itemId eller supplier + itemNo)");
    const qty = Number(e.qty);
    if (!isFinite(qty) || qty <= 0) return void errs.push(n + "qty må være større enn 0");
    const date = e.date ? String(e.date) : today;
    if (!DATE_RE.test(date) || isNaN(Date.parse(date)) || date > today) return void errs.push(n + "date må være ÅÅÅÅ-MM-DD og ikke fram i tid");
    const reason = reasonOf(e.reason);
    if (!WASTE_REASONS.some((r) => r.k === reason)) return void errs.push(n + `ukjent årsak «${String(e.reason)}»`);
    const w: W = { date, itemId: it.id, qty: Math.round(qty * 1000) / 1000, reason, type: reasonInfo(reason).t, comment: String(e.comment ?? "").slice(0, 500), value: Math.round(qty * (Number(it.price) || 0) * 100) / 100, by: k.label, ts: Date.now() };
    docs.push({ id: newId(), w });
  });
  if (errs.length) return v1json({ error: "invalid", message: errs.slice(0, 20).join("; ") }, 422);
  const c = await (await db()).connect();
  try {
    await c.query("BEGIN");
    for (const x of docs) await c.query("INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'waste', $2, $3, now())", [k.orgId, x.id, JSON.stringify(x.w)]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  await audit(k.label, "registrerte avskrivning", docs.map((x) => `${x.w.qty} × ${x.w.itemId} (${x.w.reason})`).join(", "), k.orgId);
  const res = docs.map((x) => out(x.id, x.w));
  return v1json(Array.isArray(b.entries) ? { waste: res } : res[0], 201);
}
