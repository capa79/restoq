// Ukentlig kjøring av personalkontrollen (fra /api/cron, mandager): to uker bakover og to uker fram.
// Administratorene får e-post med antall brudd og frister (uten navn og detaljer) – også for planlagte vakter som fortsatt kan endres.
import { db } from "../db";
import { appUrl, mailEnabled, sendMail } from "../mail";
import { runCheck, todayOslo } from "./check";
import { getSettings, putSettings } from "./store";

const fmt = (iso?: string | null) => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${Number(d)}.${Number(m)}.${y}`; };

export async function weeklyHrScan(force = false) {
  const today = todayOslo();
  if (!force && new Date(`${today}T12:00:00Z`).getUTCDay() !== 1) return [];
  const p = await db();
  const orgs = (await p.query(`SELECT o.id, o.name FROM orgs o WHERE o.archived_at IS NULL AND COALESCE(o.modules->>'hr', 'true') <> 'false'
     AND (EXISTS (SELECT 1 FROM docs d WHERE d.org_id = o.id AND d.col = 'hr' AND d.id LIKE 'emp:%') OR EXISTS (SELECT 1 FROM integrations i WHERE i.org_id = o.id AND i.provider = 'planday'))`)).rows as { id: number; name: string }[];
  const out: Record<string, unknown>[] = [];
  for (const o of orgs) {
    const s = await getSettings(o.id);
    if (!s.weeklyMail || (s.lastMail === today && !force)) continue;
    const run = await runCheck(o.id, { weeksBack: 2, weeksAhead: 2, by: "Restoq (automatisk)", userId: null });
    const hot = run.findings.filter((f) => f.severity === "brudd" || f.severity === "frist");
    let sent = 0;
    if (hot.length && mailEnabled()) {
      const owners = (await p.query("SELECT email FROM users WHERE org_id = $1 AND (role = 'owner' OR (role = 'staff' AND 'hr:kontroll' = ANY(modules)))", [o.id])).rows as { email: string }[];
      const brudd = hot.filter((f) => f.severity === "brudd").length, frister = hot.length - brudd;
      // Bare antall og lenke: navn og funn (f.eks. oppfølging av sykmeldte) sendes ikke på e-post (GDPR art. 5 nr. 1 c og f)
      const planned = hot.filter((f) => f.planned).length;
      const text = `Personalkontrollen for ${o.name} fant ${brudd} brudd og ${frister} frister (vakter ${fmt(run.from)}–${fmt(run.to)})${planned ? `, hvorav ${planned} i planlagte vakter som fortsatt kan endres` : ""}.\n\nAv personvernhensyn står ikke navn eller detaljer i e-posten. Logg inn og åpne Personal → Kontroll for funn og handlingsplan:\n${appUrl()}/app#staff\n\nKontrollen bygger på planlagte vakter fra Planday og registeret i Restoq. Du kan slå av e-posten under Personal → Kontroll → Innstillinger.`;
      for (const w of owners) if (await sendMail(w.email, `Personal: ${brudd} brudd og ${frister} frister – ${o.name}`, text)) sent++;
    }
    s.lastMail = today;
    await putSettings(o.id, s, null);
    out.push({ org: o.id, personal: { findings: run.findings.length, hot: hot.length, mailed: sent } });
  }
  return out;
}
