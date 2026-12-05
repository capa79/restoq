import { db } from "@/lib/db";
import { json } from "@/lib/api-auth";
import { syncTripletexInbox } from "@/lib/ttx-inbox";
import { syncPlanday } from "@/lib/planday";
import { syncEasytable } from "@/lib/easytable";
import { logError } from "@/lib/error-log";
import { katriaOrgs, syncKatria } from "@/lib/katria";

// Planlagt henting for alle kunder (Render Cron Job eller annen planlegger):
//   GET /api/cron med «Authorization: Bearer <CRON_SECRET>»
// Henter fakturaer fra bilagsmottaket i Tripletex, omsetning fra Planday og bookinger fra Easytable.
// ?bare=easytable henter bare bookinger (kjøres hver time).
export const maxDuration = 300;
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16 || req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "Ikke tilgang." }, 401);
  const only = new URL(req.url).searchParams.get("bare");
  // Katria (kassasystemet) via innlogging i hvelvet: bare når det bes om (?bare=katria, hver time)
  if (only === "katria") {
    const res: Record<string, unknown>[] = [];
    for (const org of await katriaOrgs()) {
      try { res.push({ org, katria: (await syncKatria(org)).days.map((d) => ({ date: d.date, net: d.net })) }); }
      catch (e) { const msg = e instanceof Error ? e.message : String(e); res.push({ org, error: msg }); await logError({ source: "server", message: `cron katria: ${msg}`, path: "/api/cron", orgId: org }).catch(() => {}); }
    }
    return json({ ok: true, ran: res.length, results: res });
  }
  const p = await db();
  const rows = (await p.query("SELECT i.org_id, i.provider, i.info FROM integrations i JOIN orgs o ON o.id = i.org_id WHERE i.provider IN ('tripletex','planday','easytable') AND o.archived_at IS NULL AND (i.provider <> 'easytable' OR o.modules->>'easytable' = 'true')")).rows as { org_id: number; provider: string; info: { inboxAuto?: boolean } }[];
  const out: Record<string, unknown>[] = [];
  for (const r of rows.filter((x) => !only || x.provider === only)) {
    try {
      if (r.provider === "tripletex" && r.info?.inboxAuto !== false) out.push({ org: r.org_id, tripletex: await syncTripletexInbox(r.org_id, { id: null, label: "Restoq (automatisk)" }) });
      if (r.provider === "planday") out.push({ org: r.org_id, planday: await syncPlanday(r.org_id, null) });
      if (r.provider === "easytable") out.push({ org: r.org_id, easytable: await syncEasytable(r.org_id) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.push({ org: r.org_id, provider: r.provider, error: msg });
      await logError({ source: "server", message: `cron ${r.provider}: ${msg}`, path: "/api/cron", orgId: r.org_id }).catch(() => {});
    }
  }
  return json({ ok: true, ran: out.length, results: out });
}
