import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { explainRun } from "@/lib/hr/agent";
import { getRun, getSettings, hrUser, listEmployees, putRun, usedToday } from "@/lib/hr/store";
import { todayOslo, withFreshRegister } from "@/lib/hr/check";
import { withJob } from "@/lib/runtime";

const DAILY_LIMIT = 10;
export const maxDuration = 150;

/** Personal-agenten: prioritert handlingsplan og utkast ut fra en kontroll ({runId}) */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["kontroll"]);
  if (u instanceof Response) return u;
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = (await req.json().catch(() => ({}))) as { runId?: string };
  const id = typeof b.runId === "string" && /^r[a-z0-9]{6,40}$/.test(b.runId) ? b.runId : "";
  const stored = id ? await getRun(u.org_id!, id) : null;
  if (!stored) return json({ error: "Fant ikke kontrollen. Kjør den på nytt." }, 404);
  // Planen lages ut fra registerfunnene slik de er i dag (samme som brukeren ser), og de lagres i kontrollen
  const s0 = await getSettings(u.org_id!);
  const fresh = withFreshRegister(stored, await listEmployees(u.org_id!), s0, todayOslo())!;
  const run = { ...stored, findings: fresh.findings };
  if (!run.findings.length) return json({ error: "Ingen funn å følge opp." }, 400);
  if ((await usedToday(u.org_id!, "kjørte personalagenten")) >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} kjøringer per døgn er nådd.` }, 429);
  try {
    const lang = await getUiLang();
    const s = await getSettings(u.org_id!);
    const r = await withJob(u.org_id, "Personal-agenten", null, () => explainRun(run, s, lang));
    run.ai = { ...r, at: new Date().toISOString(), lang };
    await putRun(u.org_id!, run, u.id);
    await audit(u.email, "kjørte personalagenten", `${r.actions.length} tiltak`, u.org_id);
    return json({ run });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Agenten feilet." }, 502);
  }
}
