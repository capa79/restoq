import { audit, db } from "@/lib/db";
import { newId } from "@/lib/invoices";
import { countSummary, DATE_RE, findItem, loadStockData, osloToday } from "@/lib/stock";
import { v1auth, v1json } from "@/lib/v1";

/** GET /api/v1/counts?status=fullført&from=&to= – varetellinger, nyeste først (uten linjer). */
export async function GET(req: Request) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const sp = new URL(req.url).searchParams;
  const status = sp.get("status"), from = sp.get("from"), to = sp.get("to");
  const { rows } = await (await db()).query(
    "SELECT id, data FROM docs WHERE org_id = $1 AND col = 'counts' AND ($2::text IS NULL OR data->>'status' = $2) AND ($3::text IS NULL OR data->>'date' >= $3) AND ($4::text IS NULL OR data->>'date' <= $4) ORDER BY data->>'date' DESC, updated_at DESC LIMIT 200",
    [k.orgId, status, from && DATE_RE.test(from) ? from : null, to && DATE_RE.test(to) ? to : null]
  );
  return v1json({ counts: rows.map((r) => countSummary({ ...r.data, id: r.id }, false)) });
}

/**
 * POST /api/v1/counts – send inn talte antall. Tellingen lagres som «pågår» og må fullføres og signeres
 * av en ansvarlig i appen (Varer → Varetelling) før den påvirker beholdningen.
 * Body: { date, lines: [{ itemId | supplier+itemNo, qty, expiry? }], mergeIntoOpen?, overwrite? }
 */
export async function POST(req: Request) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return v1json({ error: "bad_request", message: "Body må være JSON." }, 400);
  const today = osloToday();
  const date = String(b.date || "");
  if (!DATE_RE.test(date) || isNaN(Date.parse(date))) return v1json({ error: "invalid", message: "date må være ÅÅÅÅ-MM-DD." }, 422);
  if (date > today) return v1json({ error: "invalid", message: "Tellingsdatoen kan ikke være fram i tid." }, 422);
  if (!Array.isArray(b.lines) || b.lines.length === 0) return v1json({ error: "invalid", message: "lines må ha minst én linje." }, 422);
  if (b.lines.length > 5000) return v1json({ error: "invalid", message: "Høyst 5000 linjer per kall." }, 422);

  const d = await loadStockData(k.orgId);
  const lines: Record<string, { q: number; exp?: string }> = {};
  const unknown: unknown[] = [], bad: string[] = [];
  b.lines.forEach((l: Record<string, unknown>, i: number) => {
    const it = l && typeof l === "object" ? findItem(d.items, l) : null;
    if (!it) { unknown.push(l?.itemId ?? `${l?.supplier ?? ""}/${l?.itemNo ?? ""}`); return; }
    const qty = Number(l.qty);
    if (!isFinite(qty) || qty < 0) { bad.push(`linje ${i + 1}: qty må være et tall ≥ 0`); return; }
    const exp = l.expiry ? String(l.expiry) : "";
    if (exp && !DATE_RE.test(exp)) { bad.push(`linje ${i + 1}: expiry må være ÅÅÅÅ-MM-DD`); return; }
    // Samme vare på flere linjer legges sammen; tidligste utløpsdato brukes (som importen i appen)
    const prev = lines[it.id];
    lines[it.id] = { q: Math.round(((prev?.q || 0) + qty) * 1000) / 1000, ...(exp || prev?.exp ? { exp: [exp, prev?.exp].filter(Boolean).sort()[0] as string } : {}) };
  });
  if (bad.length) return v1json({ error: "invalid", message: bad.slice(0, 20).join("; ") }, 422);
  if (unknown.length) return v1json({ error: "invalid", message: `Ukjente varer (${unknown.length}). Bruk itemId fra GET /api/v1/items eller leverandørkode + varenummer.`, unknownItems: unknown.slice(0, 50) }, 422);

  const open = d.counts.find((c) => c.status === "pågår" || c.status === "pause"); // en telling på pause regnes som påbegynt
  if (open && !b.mergeIntoOpen) {
    return v1json({ error: "conflict", message: "Det finnes allerede en påbegynt telling. Send mergeIntoOpen: true for å fylle inn i den, eller be stedet fullføre den først.", countId: open.id, date: open.date }, 409);
  }
  const p = await db();
  if (open) {
    const L = { ...(open.lines || {}) } as Record<string, { q?: unknown; exp?: string }>;
    let set = 0;
    for (const [id, l] of Object.entries(lines)) {
      if (!b.overwrite && L[id] && L[id].q != null && L[id].q !== "") continue;
      L[id] = { ...(L[id] || {}), q: l.q, ...(l.exp ? { exp: l.exp } : {}) }; set++;
    }
    const { id, ...rest } = open;
    await p.query("UPDATE docs SET data = $3, updated_at = now() WHERE org_id = $1 AND col = 'counts' AND id = $2", [k.orgId, id, JSON.stringify({ ...rest, status: "pågår", lines: L })]);
    await audit(k.label, "fylte inn varetelling", `${open.date}: ${set} varer`, k.orgId);
    return v1json({ id, date: open.date, status: "pågår", updatedItems: set, skippedItems: Object.keys(lines).length - set, message: "Tellingen må fullføres og signeres i appen (Varer → Varetelling)." }, 200);
  }
  const id = newId();
  await p.query("INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'counts', $2, $3, now())", [k.orgId, id, JSON.stringify({ date, status: "pågår", lines, ts: Date.now(), source: { api: k.label, at: new Date().toISOString() } })]);
  await audit(k.label, "startet varetelling", `${date}: ${Object.keys(lines).length} varer`, k.orgId);
  return v1json({ id, date, status: "pågår", countedItems: Object.keys(lines).length, message: "Tellingen må fullføres og signeres i appen (Varer → Varetelling)." }, 201);
}
