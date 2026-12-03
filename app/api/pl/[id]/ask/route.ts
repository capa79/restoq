import { ID_RE, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { askStatement } from "@/lib/pl/explain";
import { getPl, plUser, putPl, restoqContext, withReport } from "@/lib/pl/store";

export const maxDuration = 300;
const DAILY_LIMIT = 40;
const ACTION = "spurte om resultatregnskap";

// «Spør om tallene»: fritt spørsmål om regnskapet. Svarene lagres på regnskapet (siste 20).
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = await req.json().catch(() => null);
  const q = String(b?.question ?? "").trim().slice(0, 1000);
  if (q.length < 3) return json({ error: "Skriv et spørsmål." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = $2 AND created_at > now() - interval '24 hours'", [u.org_id, ACTION])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} spørsmål per døgn er nådd.` }, 429);
  let a: string;
  try {
    a = await askStatement(doc.statement, doc.calc, await restoqContext(u.org_id!, doc.statement), q, doc.qa ?? [], await getUiLang());
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Fikk ikke svar." }, 502);
  }
  doc.qa = [...(doc.qa ?? []), { q, a, at: new Date().toISOString(), by: u.email }].slice(-20);
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, ACTION, q.slice(0, 120), u.org_id);
  return json(withReport(id, doc));
}
