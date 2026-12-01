import { apiUser, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { aiSupplierMatch, type SmItem, type SmLine, type SmSupplier } from "@/lib/ai-supplier-match";
import { AiCreditError } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 30; // kall per kunde per døgn (hvert kall tar inntil 150 varer)
const s = (v: unknown, n = 120) => String(v ?? "").slice(0, n);

// Koble varer uten leverandør: Claude foreslår leverandør ut fra fakturalinjer og leverandørenes varer. Ingenting lagres her.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = await req.json().catch(() => null);
  if (!b || !Array.isArray(b.items) || !Array.isArray(b.suppliers)) return json({ error: "Ugyldig forespørsel." }, 400);
  const items: SmItem[] = (b.items as Record<string, unknown>[]).slice(0, 150).map((i) => ({ id: s(i.id, 80), no: s(i.no, 40), name: s(i.name), unit: s(i.unit, 20), cat: s(i.cat, 60) })).filter((i) => i.id && i.name);
  if (!items.length) return json({ matches: [] });
  const suppliers: SmSupplier[] = (b.suppliers as Record<string, unknown>[]).slice(0, 80).map((x) => ({ code: s(x.code, 20), name: s(x.name, 80), known: Array.isArray(x.known) ? (x.known as unknown[]).slice(0, 40).map((k) => s(k, 80)) : [] })).filter((x) => x.code);
  if (!suppliers.length) return json({ error: "Legg til minst én leverandør først." }, 400);
  const lines: SmLine[] = (Array.isArray(b.lines) ? (b.lines as Record<string, unknown>[]) : []).slice(0, 2500).map((l) => ({ i: Number(l.i) || 0, sup: s(l.sup, 20), no: s(l.no, 40), text: s(l.text), price: l.price == null || l.price === "" || !isFinite(Number(l.price)) ? null : Math.round(Number(l.price) * 100) / 100, unit: s(l.unit, 20), date: s(l.date, 10) }));
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'brukte AI til leverandørkobling' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} AI-forslag per døgn er nådd.` }, 429);
  try {
    const out = await withJob(u.org_id, `AI-leverandørkobling (${items.length} varer, ${lines.length} fakturalinjer)`, null, () => aiSupplierMatch({ items, suppliers, lines }));
    await audit(u.email, "brukte AI til leverandørkobling", `${items.length} varer, ${out.matches.filter((m) => m.sup).length} med forslag`, u.org_id);
    return json(out);
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "AI-hjelpen feilet." }, 502);
  }
}
