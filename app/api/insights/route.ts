import { apiUser, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { aiInsights } from "@/lib/ai-insights";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 10; // AI-analyser per kunde per døgn
const KEEP = 20; // eldre analyser slettes
const ID = /^n[a-z0-9]{4,20}$/;
const KEY = /^[A-Za-z0-9_.:-]{1,80}$/;

// Restoq-innsikt. Analysene inneholder omsetningstall og lagres derfor i col «insights», som ikke sendes med /api/data
// (der alle ansatte får dataene). Tilgang: administrator og dem med P/L-tilgang (se permissionDenied i lib/api-auth).

/** Siste analyse (med tilbakemeldinger) */
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const p = await db();
  const r = (await p.query("SELECT id, data FROM docs WHERE org_id = $1 AND col = 'insights' ORDER BY updated_at DESC LIMIT 1", [u.org_id])).rows[0];
  return json({ latest: r ? { id: r.id, ...r.data } : null, ai: invoiceReaderEnabled() });
}

/** Ny analyse ({data}) eller tilbakemelding på en innsikt ({feedback: {id, key, vote}}) */
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const raw = await req.text();
  if (raw.length > 300_000) return json({ error: "For mye data til én analyse." }, 413);
  let body: { data?: { signals?: { key?: string }[] }; feedback?: { id?: string; key?: string; vote?: number } };
  try { body = JSON.parse(raw); } catch { return json({ error: "Ugyldig forespørsel." }, 400); }
  const p = await db();

  if (body.feedback) {
    const { id, key, vote } = body.feedback;
    if (!id || !ID.test(id) || !key || !KEY.test(key) || ![1, -1, 0].includes(Number(vote))) return json({ error: "Ugyldig tilbakemelding." }, 400);
    const path = ["feedback", key];
    const val = Number(vote) === 0 ? null : { vote: Number(vote), by: u.email, at: new Date().toISOString() };
    const q = val
      ? await p.query("UPDATE docs SET data = jsonb_set(jsonb_set(data, '{feedback}', COALESCE(data->'feedback', '{}'::jsonb)), $3::text[], $4::jsonb) WHERE org_id = $1 AND col = 'insights' AND id = $2", [u.org_id, id, path, JSON.stringify(val)])
      : await p.query("UPDATE docs SET data = data #- $3::text[] WHERE org_id = $1 AND col = 'insights' AND id = $2", [u.org_id, id, path]);
    if (!q.rowCount) return json({ error: "Fant ikke analysen." }, 404);
    await audit(u.email, "ga tilbakemelding på innsikt", `${key}: ${vote}`, u.org_id);
    return json({ ok: true });
  }

  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const data = body.data;
  const signals = Array.isArray(data?.signals) ? data!.signals! : [];
  if (!signals.length) return json({ error: "Ingen avvik å forklare." }, 400);
  if (signals.length > 12 || signals.some((s) => !s || typeof s.key !== "string" || !KEY.test(s.key))) return json({ error: "Ugyldige avvik." }, 400);
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'kjørte innsiktsanalyse' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} analyser per døgn er nådd.` }, 429);
  try {
    const lang = await getUiLang();
    const result = await withJob(u.org_id, `Innsiktsanalyse (${signals.length} avvik)`, raw.length, () => aiInsights(data, lang));
    // Bare innsikter for avvik som faktisk ble sendt
    const keys = new Set(signals.map((s) => s.key));
    result.insights = result.insights.filter((x) => keys.has(x.key));
    const id = "n" + Date.now().toString(36);
    const doc = { at: new Date().toISOString(), by: u.email, lang, signals, result, feedback: {} };
    await p.query("INSERT INTO docs (org_id, col, id, data, updated_by) VALUES ($1, 'insights', $2, $3, $4)", [u.org_id, id, JSON.stringify(doc), u.id]);
    await p.query("DELETE FROM docs WHERE org_id = $1 AND col = 'insights' AND id NOT IN (SELECT id FROM docs WHERE org_id = $1 AND col = 'insights' ORDER BY updated_at DESC LIMIT $2)", [u.org_id, KEEP]);
    await audit(u.email, "kjørte innsiktsanalyse", `${result.insights.length} innsikter`, u.org_id);
    return json({ latest: { id, ...doc } });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Analysen feilet." }, 502);
  }
}
