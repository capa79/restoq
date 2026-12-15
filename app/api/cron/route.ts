import { db } from "@/lib/db";
import { json } from "@/lib/api-auth";
import { syncTripletexInbox } from "@/lib/ttx-inbox";
import { syncPlanday } from "@/lib/planday";
import { syncEasytable } from "@/lib/easytable";
import { logError } from "@/lib/error-log";
import { katriaOrgs, syncKatria } from "@/lib/katria";
import { syncWeather, weatherConfigured } from "@/lib/weather";
import { weeklyHrScan } from "@/lib/hr/weekly";
import { nightlyRetention } from "@/lib/hr/retention";
import { refreshAllOpen } from "@/lib/hr/signing";

// Planlagt henting for alle kunder (Render Cron Job eller annen planlegger):
//   GET /api/cron med «Authorization: Bearer <CRON_SECRET>»
// Henter fakturaer fra bilagsmottaket i Tripletex, omsetning fra Planday, bookinger fra Easytable og vær fra MET (Frost).
// ?bare=easytable henter bare bookinger (kjøres hver time). ?bare=personal kjører personalkontrollen med e-post med en gang.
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
  // Vær per dag fra MET (Frost) for alle aktive kunder med org.nr. – lagres for å forklare avvik og lage prognoser senere
  if ((!only || only === "weather") && weatherConfigured()) {
    const orgs = (await p.query("SELECT id FROM orgs WHERE archived_at IS NULL AND orgnr <> ''")).rows as { id: number }[];
    for (const o of orgs) {
      try { out.push({ org: o.id, weather: await syncWeather(o.id) }); }
      catch (e) { const msg = e instanceof Error ? e.message : String(e); out.push({ org: o.id, provider: "weather", error: msg }); await logError({ source: "server", message: `cron weather: ${msg}`, path: "/api/cron", orgId: o.id }).catch(() => {}); }
    }
  }
  // Signering med BankID: hent status for åpne signeringer (også i timekjøringen for kassen). Idura varsler i tillegg med webhook.
  if (!only || only === "personal" || only === "katria" || only === "bankid") {
    try { const n = await refreshAllOpen(); if (n) out.push({ provider: "bankid", updated: n }); }
    catch (e) { const msg = e instanceof Error ? e.message : String(e); out.push({ provider: "bankid", error: msg }); }
  }
  // Personal: ukentlig kontroll av arbeidstid og frister (mandager, første kjøring) med e-post til administratorene
  if (!only || only === "personal") {
    try { out.push(...(await nightlyRetention())); }
    catch (e) { const msg = e instanceof Error ? e.message : String(e); out.push({ provider: "lagringstid", error: msg }); await logError({ source: "server", message: `cron lagringstid: ${msg}`, path: "/api/cron" }).catch(() => {}); }
    try { out.push(...(await weeklyHrScan(only === "personal"))); }
    catch (e) { const msg = e instanceof Error ? e.message : String(e); out.push({ provider: "personal", error: msg }); await logError({ source: "server", message: `cron personal: ${msg}`, path: "/api/cron" }).catch(() => {}); }
  }
  return json({ ok: true, ran: out.length, results: out });
}
