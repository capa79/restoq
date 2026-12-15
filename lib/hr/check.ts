// Kjører hele kontrollen: henter vaktene fra Planday, kobler dem til ansattregisteret, sjekker arbeidstiden og
// arbeidsgiverens plikter, og lagrer resultatet. Ingen AI her – agenten (agent.ts) forklarer og prioriterer etterpå.
import { db } from "../db";
import { dueFor } from "./retention";
import { plandayShifts, type StaffShift } from "../planday";
import { checkObligations } from "./obligations";
import type { HrSettings } from "./types";
import { addDays, checkWorkTime, dayMs, isoOfMs, type EmpShifts } from "./rules";
import { getSettings, listEmployees, newId, putRun } from "./store";
import type { Employee, Finding, HrRun } from "./types";

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const todayOslo = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());

/** Vakter for en lengre periode (Planday gir høyst 62 dager per kall) */
async function shiftsFor(orgId: number, from: string, to: string) {
  const out: StaffShift[] = [];
  for (let a = from; a <= to; a = addDays(a, 56)) {
    const b = addDays(a, 55) < to ? addDays(a, 55) : to;
    const r = await plandayShifts(orgId, a, b);
    out.push(...r.shifts);
  }
  return out;
}

export async function plandayConnected(orgId: number) {
  return !!(await (await db()).query("SELECT 1 FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId])).rows[0];
}

/** Ansatte i Planday (fra vaktene de siste ukene), til kobling og import */
export async function plandayPeople(orgId: number, weeks = 8) {
  const today = todayOslo();
  const shifts = await shiftsFor(orgId, addDays(today, -7 * weeks), addDays(today, 14));
  const m = new Map<number, { id: number; name: string; group: string; shifts: number }>();
  for (const s of shifts) {
    if (!s.employeeId) continue;
    const x = m.get(s.employeeId) ?? { id: s.employeeId, name: s.employee, group: s.group, shifts: 0 };
    x.shifts++;
    m.set(s.employeeId, x);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "nb"));
}

export async function runCheck(orgId: number, opts: { weeksBack: number; weeksAhead: number; by: string; userId: number | null }): Promise<HrRun> {
  const today = todayOslo();
  const settings = await getSettings(orgId);
  const emps = await listEmployees(orgId);
  const from = addDays(today, -7 * Math.max(1, Math.min(26, opts.weeksBack)));
  const to = addDays(today, 7 * Math.max(0, Math.min(6, opts.weeksAhead)));
  const dataFrom = addDays(from, -7); // en uke før som kontekst (søndag før, hviletid inn i perioden)
  const notes: string[] = [];
  let findings: Finding[] = [];
  const stats = { shifts: 0, employees: 0, hours: 0, unmatched: 0 };

  if (await plandayConnected(orgId)) {
    let shifts: StaffShift[] = [];
    try { shifts = await shiftsFor(orgId, dataFrom, to); }
    catch (e) { notes.push(`Vaktplanen kunne ikke hentes fra Planday: ${e instanceof Error ? e.message : String(e)}`); }
    // Koble Planday-ansatte til registeret: lagret kobling, ellers likt navn
    const byPd = new Map<number, Employee>();
    for (const e of emps) if (e.plandayId) byPd.set(Number(e.plandayId), e);
    const byName = new Map(emps.filter((e) => !e.plandayId).map((e) => [norm(e.name), e]));
    const groups = new Map<string, EmpShifts>();
    const unmatched = new Set<string>();
    for (const s of shifts) {
      if (!s.employeeId || !s.start || !s.minutes) continue;
      const reg = byPd.get(s.employeeId) ?? byName.get(norm(s.employee));
      const key = reg ? reg.id : `pd:${s.employeeId}`;
      if (!reg) unmatched.add(s.employee);
      const g = groups.get(key) ?? { key, name: reg?.name ?? s.employee, shifts: [], birthDate: reg?.birthDate, agreements: reg?.agreements, hoursWeek: reg?.hoursWeek, percent: reg?.percent };
      const start = Date.parse(`${s.date}T${s.start}:00Z`);
      if (!Number.isFinite(start)) continue;
      g.shifts.push({ id: s.id, date: s.date, start, end: start + s.minutes * 60_000, minutes: s.minutes });
      groups.set(key, g);
    }
    const list = [...groups.values()];
    stats.shifts = list.reduce((t, g) => t + g.shifts.filter((x) => x.date >= from).length, 0);
    stats.employees = list.length;
    stats.hours = Math.round(list.reduce((t, g) => t + g.shifts.filter((x) => x.date >= from && x.date <= to).reduce((a, x) => a + x.minutes, 0), 0) / 60);
    stats.unmatched = unmatched.size;
    findings.push(...checkWorkTime(list, { from, to, dataFrom, dataTo: to, today, settings }));

    // Deltidsansatte som jevnlig jobber mer enn avtalt (aml. § 14-4 a) – bare indikasjon ut fra perioden
    const weeksPast = Math.round((dayMs(today) - dayMs(from)) / (7 * 864e5));
    if (weeksPast >= 8) for (const g of list) {
      const reg = emps.find((e) => e.id === g.key);
      if (!reg || !reg.hoursWeek || (reg.percent ?? 100) >= 100) continue;
      const past = g.shifts.filter((x) => x.date >= from && x.date <= today);
      const perWeek = past.reduce((t, x) => t + x.minutes, 0) / 60 / weeksPast;
      if (perWeek > reg.hoursWeek * 1.1 && perWeek - reg.hoursWeek >= 2) findings.push({ id: `aml. § 14-4 a|${g.key}|snitt`, kind: "deltid", severity: "info", rule: "aml. § 14-4 a", emp: g.key, name: g.name, date: from,
        title: `Jobber i snitt ${perWeek.toLocaleString("nb-NO", { maximumFractionDigits: 1 })} t/uke mot avtalt ${reg.hoursWeek} t`,
        detail: `Deltidsansatte som de siste 12 månedene jevnlig har arbeidet utover avtalt arbeidstid, har rett til stilling tilsvarende faktisk arbeidstid, med mindre arbeidsgiver kan dokumentere at behovet for merarbeidet ikke lenger foreligger. Tallet bygger på planlagte vakter de siste ${weeksPast} ukene.` });
    }
    if (unmatched.size) findings.push({ id: "Register|org|planday", kind: "virksomhet", severity: "info", rule: "Register", emp: null, name: "", date: null,
      title: `${unmatched.size} ${unmatched.size === 1 ? "ansatt" : "ansatte"} i Planday mangler i registeret`,
      detail: `${[...unmatched].slice(0, 12).join(", ")}${unmatched.size > 12 ? " …" : ""}. Arbeidstiden er kontrollert, men uten fødselsdato og avtaler (søndag, gjennomsnittsberegning). Legg dem til under Ansatte («Hent fra Planday»).` });
  } else {
    notes.push("Planday er ikke koblet til, så arbeidstiden er ikke kontrollert. Koble til under Innstillinger → Planday.");
  }

  findings.push(...registerFindings(emps, settings, today));
  findings = sortFindings(findings);
  const run: HrRun = { id: newId("r"), at: new Date().toISOString(), by: opts.by, from, to, today, findings, stats, notes };
  await putRun(orgId, run, opts.userId);
  return run;
}

export { isoOfMs };

const RANK = { brudd: 0, frist: 1, varsel: 2, info: 3 } as const;
const sortFindings = (f: Finding[]) => f.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.due ?? a.date ?? "9").localeCompare(b.due ?? b.date ?? "9") || a.name.localeCompare(b.name, "nb"));

/** Funn som bare bygger på ansattregisteret og innstillingene (ikke vaktplanen): plikter og lagringstid */
export function registerFindings(emps: Employee[], settings: HrSettings, today: string): Finding[] {
  const out = checkObligations(emps, settings, today);
  // Lagringstid (GDPR art. 5 nr. 1 e): opplysninger som har passert fristene i innstillingene
  let mini = 0, docs = 0, sick = 0;
  for (const e of emps) { const d = dueFor(e, settings.retention, today); if (d.minimize) mini++; docs += d.docs.length; sick += d.sick.length; }
  const noEnd = emps.filter((e) => e.status === "sluttet" && !e.endDate && !e.minimizedAt).length;
  if (mini + docs + sick) out.push({ id: "GDPR|org|lagringstid", kind: "virksomhet", severity: "varsel", rule: "GDPR art. 5 nr. 1 e", emp: null, name: "", date: null, src: "register",
    title: "Personopplysninger har passert lagringstiden",
    detail: [mini && `${mini} tidligere ${mini === 1 ? "ansatt" : "ansatte"} (kontakt, lønn, kontonummer, fravær)`, docs && `${docs} ${docs === 1 ? "arbeidsavtale" : "arbeidsavtaler"}`, sick && `${sick} ${sick === 1 ? "avsluttet fraværsperiode" : "avsluttede fraværsperioder"}`].filter(Boolean).join(", ") + ". Slett under Kontroll → Innstillinger → Lagringstid, eller slå på automatisk sletting." });
  if (noEnd) out.push({ id: "GDPR|org|sluttdato", kind: "virksomhet", severity: "info", rule: "GDPR art. 5 nr. 1 e", emp: null, name: "", date: null, src: "register",
    title: `${noEnd} ${noEnd === 1 ? "tidligere ansatt mangler" : "tidligere ansatte mangler"} sluttdato`,
    detail: "Uten sluttdato kan Restoq ikke beregne når opplysningene skal slettes. Legg inn sluttdato i ansattkortet." });
  return out;
}

/** Kontroller fra før «src» fantes: registerfunn kjennes igjen på tema (vaktplanfunn er arbeidstid, deltid, ungdom fra vakter og Planday-kobling) */
const fromRegister = (f: Finding) => f.src === "register" || (f.src === undefined && (["sykefravaer", "kontrakt", "provetid", "midlertidig", "medarbeidersamtale"].includes(f.kind) || f.id.endsWith("|u18") || (f.kind === "virksomhet" && f.id !== "Register|org|planday")));

/** Siste kontroll med registerfunnene regnet ut på nytt i dag, så endringer i ansattkortet (signert avtale, oppfølging,
 *  «lagret et annet sted») vises med en gang. Vaktplanfunnene er fra da kontrollen ble kjørt.
 *  aiStale = funnene har endret seg siden handlingsplanen ble laget. */
export function withFreshRegister(run: HrRun | null, emps: Employee[], settings: HrSettings, today: string) {
  if (!run) return null;
  const old = run.findings.filter(fromRegister);
  const fresh = registerFindings(emps, settings, today);
  const key = (l: Finding[]) => l.map((f) => `${f.id}:${f.severity}`).sort().join("|");
  const changed = key(old) !== key(fresh);
  return { ...run, findings: sortFindings([...run.findings.filter((f) => !fromRegister(f)), ...fresh]), registerAt: today, aiStale: !!run.ai && changed };
}
