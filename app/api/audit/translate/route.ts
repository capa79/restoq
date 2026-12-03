import { apiUser, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { translateAuditReport, type AuditReport } from "@/lib/ai-supplier-audit";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { getUiLang, isUiLang } from "@/lib/i18n";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 20; // oversettelser per kunde per døgn (hver revisjon oversettes bare én gang per språk)

// Oversetter en lagret revisjon til brukerens språk. Resultatet lagres i revisjonen (data.tr[språk]), så det gjøres bare én gang.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const b = await req.json().catch(() => null);
  const id = typeof b?.id === "string" ? b.id.slice(0, 40) : "";
  const lang = isUiLang(b?.lang) ? b.lang : await getUiLang();
  if (!id) return json({ error: "Ugyldig forespørsel." }, 400);
  const p = await db();
  const row = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'audits' AND id = $2", [u.org_id, id])).rows[0];
  if (!row) return json({ error: "Fant ikke revisjonen." }, 404);
  const doc = row.data as { lang?: string; report?: AuditReport; tr?: Record<string, AuditReport> };
  if (!doc.report) return json({ error: "Revisjonen mangler innhold." }, 400);
  if ((doc.lang || "nb") === lang) return json({ lang, report: doc.report });
  if (doc.tr?.[lang]) return json({ lang, report: doc.tr[lang] });
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'oversatte leverandørrevisjon' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} oversettelser per døgn er nådd.` }, 429);
  try {
    const report = await withJob(u.org_id, `Oversetter leverandørrevisjon (${lang})`, null, () => translateAuditReport(doc.report!, lang));
    // Bare oversettelsen legges til – avkryssinger som er lagret i mellomtiden beholdes
    await p.query(
      "UPDATE docs SET data = jsonb_set(data || jsonb_build_object('tr', COALESCE(data->'tr', '{}'::jsonb)), ARRAY['tr', $3::text], $4::jsonb), updated_at = now() WHERE org_id = $1 AND col = 'audits' AND id = $2",
      [u.org_id, id, lang, JSON.stringify(report)],
    );
    await audit(u.email, "oversatte leverandørrevisjon", `${id} → ${lang}`, u.org_id);
    return json({ lang, report });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Oversettelsen feilet." }, 502);
  }
}
