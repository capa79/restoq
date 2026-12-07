import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { askAgent } from "@/lib/hr/agent";
import { getSettings, hrUser, latestRun, usedToday } from "@/lib/hr/store";

const DAILY_LIMIT = 30;
export const maxDuration = 90;

/** Spør personalassistenten ({question}). Navn fra registeret sendes ikke. */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["kontroll"]);
  if (u instanceof Response) return u;
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = (await req.json().catch(() => ({}))) as { question?: string };
  const q = String(b.question ?? "").trim().slice(0, 1000);
  if (q.length < 4) return json({ error: "Skriv et spørsmål." }, 400);
  if ((await usedToday(u.org_id!, "spurte personalassistenten")) >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} spørsmål per døgn er nådd.` }, 429);
  try {
    const [s, run, lang] = await Promise.all([getSettings(u.org_id!), latestRun(u.org_id!), getUiLang()]);
    const answer = await askAgent(q, run, s, lang);
    // Spørsmålsteksten logges ikke (kan inneholde personopplysninger); bare at det ble spurt
    await audit(u.email, "spurte personalassistenten", "", u.org_id);
    return json({ answer, at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Fikk ikke svar." }, 502);
  }
}
