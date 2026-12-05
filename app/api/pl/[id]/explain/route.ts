import { ID_RE, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";
import { explainStatement } from "@/lib/pl/explain";
import { correctionsForClaude, keepOnRegenerate } from "@/lib/pl/edits";
import { aiContext, getPl, plUser, putPl, withReportYoY } from "@/lib/pl/store";

export const maxDuration = 600;
const DAILY_LIMIT = 15;
const ACTION = "forklarte resultatregnskap";

// Lag forklaringen på nytt (etter endrede grupper, eller hvis den feilet første gang)
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = $2 AND created_at > now() - interval '24 hours'", [u.org_id, ACTION])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} nye forklaringer per døgn er nådd.` }, 429);
  const lang = await getUiLang();
  try {
    doc.explanation = await withJob(u.org_id, `Forklaring av resultatregnskap (${doc.statement.lines.length} linjer)`, null, async () => explainStatement(doc.statement, doc.calc, await aiContext(u.org_id!, doc), lang, correctionsForClaude(doc.explanation, doc.edits)));
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Forklaringen feilet." }, 502);
  }
  // Rettelser av faste nøkler og egne tillegg følger med; rettelser av nummererte AI-punkter gjelder ikke den nye teksten
  doc.edits = keepOnRegenerate(doc.edits);
  doc.explainedAt = new Date().toISOString(); doc.stale = false; doc.explanationLang = lang;
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, ACTION, doc.name, u.org_id);
  return json(await withReportYoY(u.org_id!, id, doc));
}
