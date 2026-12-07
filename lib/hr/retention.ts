// Lagringstid for personalregisteret (personvernforordningen art. 5 nr. 1 e – lagringsbegrensning).
// Arbeidsgiveren (kunden) bestemmer fristene under Personal → Kontroll → Innstillinger. Restoq foreslår slettingen
// i kontrollen, eller kjører den hver natt hvis «auto» er slått på.
//
// For tidligere ansatte beholdes bare navn, stilling og ansettelsesperiode (hvem som var ansatt når). Resten slettes:
// kontaktopplysninger, fødselsdato, lønn, kontonummer, fravær, samtaler og koblinger. Arbeidsavtalene slettes etter egen frist.
// Avsluttet sykefravær slettes også for aktive ansatte når fristen er ute.
import { encryptBuf, isEncryptedBuf } from "../crypto";
import { audit, db } from "../db";
import { deleteHrFiles } from "../files";
import { todayOslo } from "./check";
import { getSettings, listEmployees, putEmployee, putSettings } from "./store";
import type { Employee, HrSettings } from "./types";

const addMonths = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

/** Hva som skal slettes for én ansatt i dag (tomt = ingenting) */
export function dueFor(e: Employee, r: HrSettings["retention"], today: string) {
  const out = { minimize: false, docs: [] as string[], sick: [] as string[] };
  const ended = e.status === "sluttet" && e.endDate ? e.endDate : null;
  if (ended && !e.minimizedAt && addMonths(ended, r.endedMonths) <= today) out.minimize = true;
  if (ended && addMonths(ended, r.docsMonths) <= today) out.docs = (e.documents ?? []).map((d) => d.id);
  out.sick = (e.sick ?? []).filter((l) => l.to && addMonths(l.to, r.sickMonths) <= today).map((l) => l.id);
  return out;
}

/** Oversikt til kontrollen og innstillingene */
export async function retentionPreview(orgId: number) {
  const s = await getSettings(orgId);
  const today = todayOslo();
  const emps = await listEmployees(orgId);
  let minimize = 0, docs = 0, sick = 0;
  const noEnd = emps.filter((e) => e.status === "sluttet" && !e.endDate).length;
  for (const e of emps) { const d = dueFor(e, s.retention, today); if (d.minimize) minimize++; docs += d.docs.length; sick += d.sick.length; }
  return { minimize, docs, sick, noEnd, total: minimize + docs + sick, settings: s.retention };
}

/** Sletter det som har passert lagringstiden. by = e-post til den som utløste det, eller null for automatisk kjøring. */
export async function runRetention(orgId: number, by: { email: string | null; userId: number | null }) {
  const s = await getSettings(orgId);
  const today = todayOslo();
  const res = { minimized: 0, docs: 0, sick: 0 };
  for (const e of await listEmployees(orgId)) {
    const d = dueFor(e, s.retention, today);
    if (!d.minimize && !d.docs.length && !d.sick.length) continue;
    let next: Employee = { ...e };
    if (d.docs.length) {
      await deleteHrFiles(orgId, d.docs);
      next.documents = (next.documents ?? []).filter((x) => !d.docs.includes(x.id));
      next.contract = { ...(next.contract ?? {}), generatedAt: null };
      res.docs += d.docs.length;
    }
    if (d.sick.length) { next.sick = (next.sick ?? []).filter((l) => !d.sick.includes(l.id)); res.sick += d.sick.length; }
    if (d.minimize) {
      // Bare det som viser hvem som var ansatt i hvilket tidsrom, blir igjen
      next = {
        id: e.id, name: e.name, status: e.status, position: e.position, department: e.department, startDate: e.startDate, endDate: e.endDate,
        employment: e.employment, documents: next.documents, contract: next.contract,
        minimizedAt: today, createdAt: e.createdAt, updatedAt: new Date().toISOString(), updatedBy: by.email ?? "Restoq (lagringstid)",
      };
      res.minimized++;
    }
    await putEmployee(orgId, next, by.userId);
  }
  // Eldre personaldokumenter som ble lagret før krypteringen kom, krypteres nå
  const p = await db();
  const plain = (await p.query("SELECT id, data FROM files WHERE org_id = $1 AND id LIKE 'hr-%'", [orgId])).rows as { id: string; data: Buffer }[];
  for (const f of plain) if (!isEncryptedBuf(f.data)) await p.query("UPDATE files SET data = $3 WHERE org_id = $1 AND id = $2", [orgId, f.id, encryptBuf(f.data)]);
  s.retention = { ...s.retention, lastRun: today };
  await putSettings(orgId, s, by.userId);
  if (res.minimized || res.docs || res.sick) {
    await audit(by.email ?? "Restoq (automatisk)", "slettet personopplysninger etter lagringstiden",
      `${res.minimized} tidligere ansatte minimert, ${res.docs} avtaler og ${res.sick} fraværsperioder slettet`, orgId);
  }
  return res;
}

/** Nattlig kjøring for virksomheter som har slått på automatisk sletting */
export async function nightlyRetention() {
  const p = await db();
  const orgs = (await p.query("SELECT DISTINCT org_id FROM docs WHERE col = 'hr' AND id = 'settings' AND (data->'retention'->>'auto')::boolean IS TRUE")).rows as { org_id: number }[];
  const out: Record<string, unknown>[] = [];
  const today = todayOslo();
  for (const o of orgs) {
    if ((await getSettings(o.org_id)).retention.lastRun === today) continue; // én gang per døgn
    out.push({ org: o.org_id, retention: await runRetention(o.org_id, { email: null, userId: null }) });
  }
  return out;
}
