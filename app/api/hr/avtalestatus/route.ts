import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { todayOslo } from "@/lib/hr/check";
import { getEmployee, hrUser, putEmployee } from "@/lib/hr/store";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Arbeidsavtale som ikke er registrert i Restoq: «finnes et annet sted» (varsles ikke igjen), «påminn senere» (til en dato)
 *  eller «varsle igjen» (fjerner begge). Gjelder én eller flere ansatte. Endrer bare ansattkortet i Restoq. */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["kontroll", "ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as { ids?: unknown; action?: string; note?: unknown; until?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string" && /^[a-z0-9_-]{2,40}$/i.test(x)).slice(0, 500) : [];
  if (!ids.length) return json({ error: "Velg minst én ansatt." }, 400);
  const action = b.action === "elsewhere" || b.action === "remind" || b.action === "clear" ? b.action : null;
  if (!action) return json({ error: "Ugyldig valg." }, 400);
  const until = typeof b.until === "string" && DAY.test(b.until) ? b.until : "";
  if (action === "remind" && (!until || until <= todayOslo())) return json({ error: "Velg en dato fram i tid." }, 400);
  const note = typeof b.note === "string" ? b.note.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) : "";
  const now = new Date().toISOString();
  const out = [];
  for (const id of ids) {
    const e = await getEmployee(u.org_id!, id);
    if (!e) continue;
    const c = { ...(e.contract ?? {}) };
    if (action === "elsewhere") { c.elsewhere = { at: now, by: u.email, note }; c.remindAt = null; }
    else if (action === "remind") { c.remindAt = until; c.elsewhere = null; }
    else { c.elsewhere = null; c.remindAt = null; }
    const next = { ...e, contract: c, updatedAt: now, updatedBy: u.email };
    await putEmployee(u.org_id!, next, u.id);
    out.push(next);
  }
  const what = { elsewhere: "markerte arbeidsavtale som lagret et annet sted", remind: `utsatte påminnelse om arbeidsavtale til ${until}`, clear: "slo på varsel om manglende arbeidsavtale igjen" }[action];
  await audit(u.email, what, `${out.length} ansatte`, u.org_id);
  return json({ employees: out });
}
