import { apiUser, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { aiStockImport, type AiItem, type AiRow } from "@/lib/ai-stock-import";
import { AiCreditError } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 40; // AI-hjelp ved import, per kunde per døgn
const s = (v: unknown, n = 120) => String(v ?? "").slice(0, n);

// Import av lagerbeholdning: Claude foreslår kolonner og kobler rader uten treff til varer. Ingenting lagres her.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = await req.json().catch(() => null);
  if (!b || !Array.isArray(b.sample) || !Array.isArray(b.items)) return json({ error: "Ugyldig forespørsel." }, 400);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'brukte AI ved import' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} AI-forslag per døgn er nådd.` }, 429);
  const sample = (b.sample as unknown[]).slice(0, 15).map((r) => (Array.isArray(r) ? r.slice(0, 40).map((c) => s(c, 80)) : []));
  const items: AiItem[] = (b.items as Record<string, unknown>[]).slice(0, 3000).map((i) => ({ id: s(i.id, 60), no: s(i.no, 40), name: s(i.name), sup: s(i.sup, 20), unit: s(i.unit, 20) }));
  const rows: AiRow[] = (Array.isArray(b.rows) ? (b.rows as Record<string, unknown>[]) : []).slice(0, 400).map((r) => ({ i: Number(r.i) || 0, no: s(r.no, 40), name: s(r.name), sup: s(r.sup, 60), qty: s(r.qty, 30), unit: s(r.unit, 20) }));
  try {
    const out = await withJob(u.org_id, `AI-import (${rows.length} rader, ${items.length} varer)`, null, () => aiStockImport({ head: [], sample, rows, items }));
    await audit(u.email, "brukte AI ved import", `${rows.length} rader, ${out.matches.filter((m) => m.itemId).length} koblet`, u.org_id);
    return json(out);
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "AI-hjelpen feilet." }, 502);
  }
}
