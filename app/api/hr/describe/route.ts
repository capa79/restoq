import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { describeJob } from "@/lib/hr/agent";
import { hrUser, usedToday } from "@/lib/hr/store";

const DAILY_LIMIT = 40;

/** Forslag til beskrivelse av arbeidet i arbeidsavtalen ({position, place, lang}) */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = (await req.json().catch(() => ({}))) as { position?: string; place?: string; lang?: string };
  const position = String(b.position ?? "").trim().slice(0, 120);
  if (!position) return json({ error: "Fyll inn stilling først." }, 400);
  if ((await usedToday(u.org_id!, "foreslo stillingsbeskrivelse")) >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} forslag per døgn er nådd.` }, 429);
  try {
    const text = await describeJob(position, String(b.place ?? "").slice(0, 160), b.lang === "en" ? "en" : "nb");
    await audit(u.email, "foreslo stillingsbeskrivelse", position, u.org_id);
    return json({ text });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Fikk ikke forslag." }, 502);
  }
}
