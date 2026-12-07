import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { runCheck } from "@/lib/hr/check";
import { hrUser } from "@/lib/hr/store";
import { withJob } from "@/lib/runtime";

export const maxDuration = 120;

/** Kjører kontrollen ({weeksBack, weeksAhead}). Ingen AI – regnes ut i lib/hr/rules.ts og obligations.ts. */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["kontroll"]);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as { weeksBack?: number; weeksAhead?: number };
  const weeksBack = Math.round(Number(b.weeksBack) || 4), weeksAhead = Math.round(Number(b.weeksAhead ?? 2));
  try {
    const run = await withJob(u.org_id, "Personalkontroll", null, () => runCheck(u.org_id!, { weeksBack, weeksAhead, by: u.email, userId: u.id }));
    await audit(u.email, "kjørte personalkontroll", `${run.findings.length} funn (${run.from}–${run.to})`, u.org_id);
    return json({ run });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kontrollen feilet." }, 502);
  }
}
