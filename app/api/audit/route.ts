import { apiUser, canManage, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { aiSupplierAudit } from "@/lib/ai-supplier-audit";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 5; // revisjoner per kunde per døgn

// Revisjon av leverandører og priser: Claude analyserer kundens egne tall og foreslår tiltak.
// Rapporten lagres i docs (col «audits») så den kan åpnes igjen og tiltak kan krysses av.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan kjøre revisjonen." }, 403);
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const raw = await req.text();
  if (raw.length > 600_000) return json({ error: "For mye data til én revisjon." }, 413);
  let data: { suppliers?: unknown[]; items?: unknown[]; period?: { from?: string; to?: string } };
  try { data = JSON.parse(raw)?.data; } catch { return json({ error: "Ugyldig forespørsel." }, 400); }
  if (!data || !Array.isArray(data.suppliers) || !Array.isArray(data.items) || !data.suppliers.length) return json({ error: "Mangler leverandører eller varer." }, 400);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'kjørte leverandørrevisjon' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} revisjoner per døgn er nådd.` }, 429);
  try {
    const lang = await getUiLang(); // rapporten skrives på språket brukeren har valgt
    const report = await withJob(u.org_id, `Leverandørrevisjon (${data.suppliers.length} leverandører, ${data.items.length} varer)`, raw.length, () => aiSupplierAudit(data, lang));
    const id = "a" + Date.now().toString(36);
    const doc = { at: new Date().toISOString(), by: u.email, lang, period: data.period ?? null, counts: { suppliers: data.suppliers.length, items: data.items.length }, report, done: {} };
    await p.query("INSERT INTO docs (org_id, col, id, data, updated_by) VALUES ($1, 'audits', $2, $3, $4)", [u.org_id, id, JSON.stringify(doc), u.id]);
    await audit(u.email, "kjørte leverandørrevisjon", `${report.findings.length} funn`, u.org_id);
    return json({ id, ...doc });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Revisjonen feilet." }, 502);
  }
}
