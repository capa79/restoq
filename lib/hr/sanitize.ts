// Kontroll av data fra skjemaene i Personal før lagring.
import { encrypt } from "../crypto";
import { newId } from "./store";
import type { Employee, HrSettings, SickLeave } from "./types";
import { DEFAULT_SETTINGS } from "./store";

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+$/g, "").slice(0, max) : "");
const line = (v: unknown, max = 200) => str(v, max).replace(/\s+/g, " ").trim();
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
const numb = (v: unknown, min: number, max: number) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) && String(v ?? "").trim() !== "" ? Math.min(max, Math.max(min, n)) : undefined; };
const ID = /^[a-z0-9]{4,40}$/;

function sick(v: unknown): SickLeave[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 60).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const from = date(o.from);
    if (!from) return null;
    const to = date(o.to);
    return {
      id: typeof o.id === "string" && ID.test(o.id) ? o.id : newId("s"),
      from, to: to && to >= from ? to : null,
      grade: numb(o.grade, 1, 100) ?? 100,
      kind: o.kind === "egenmelding" ? "egenmelding" : "sykmelding",
      planAt: date(o.planAt) || null, planSentAt: date(o.planSentAt) || null, dialog1At: date(o.dialog1At) || null,
      dialog2At: date(o.dialog2At) || null, planNavAt: date(o.planNavAt) || null,
      planNotNeeded: o.planNotNeeded === true, dialog1NotNeeded: o.dialog1NotNeeded === true,
      note: line(o.note, 300),
    } as SickLeave;
  }).filter((x): x is SickLeave => !!x).sort((a, b) => b.from.localeCompare(a.from));
}

/** Arbeidsavtale-status fra ansattkortet. «elsewhere» = avtalen finnes utenfor Restoq; «remindAt» = påminn senere. */
function contractState(c: Record<string, unknown> | undefined, prev: Employee | null | undefined, by: string) {
  const p = prev?.contract ?? {};
  const signedAt = date(c?.signedAt) || null;
  const wantElse = c ? c.elsewhere === true || (typeof c.elsewhere === "object" && c.elsewhere !== null) : !!p.elsewhere;
  const note = c && typeof c.elsewhereNote === "string" ? line(c.elsewhereNote, 120) : p.elsewhere?.note ?? "";
  const elsewhere = wantElse ? { at: p.elsewhere?.at ?? new Date().toISOString(), by: p.elsewhere?.by ?? by, note } : null;
  const remindAt = signedAt || elsewhere ? null : c && "remindAt" in c ? date(c.remindAt) || null : p.remindAt ?? null;
  return { generatedAt: p.generatedAt ?? null, signedAt, lang: p.lang, elsewhere, remindAt };
}

export function sanitizeEmployee(input: unknown, prev: Employee | null, by: string): Employee | string {
  const o = (input ?? {}) as Record<string, unknown>;
  const link = (o.tripletexLink ?? {}) as Record<string, unknown>;
  const name = line(o.name, 120);
  if (!name) return "Navn må fylles inn.";
  const email = line(o.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Ugyldig e-postadresse.";
  const employment = o.employment === "midlertidig" ? "midlertidig" : "fast";
  const ag = (o.agreements ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const e: Employee = {
    id: prev?.id ?? newId("e"),
    name, email, phone: line(o.phone, 40), address: line(o.address, 200), birthDate: date(o.birthDate),
    status: o.status === "sluttet" ? "sluttet" : "aktiv",
    position: line(o.position, 120), description: str(o.description, 1500).trim(), department: line(o.department, 80),
    workplace: line(o.workplace, 200), manager: line(o.manager, 120),
    startDate: date(o.startDate), endDate: date(o.endDate),
    employment, tempGround: employment === "midlertidig" && ["a", "b", "c"].includes(String(o.tempGround)) ? (o.tempGround as "a" | "b" | "c") : "",
    tempReason: employment === "midlertidig" ? line(o.tempReason, 300) : "",
    percent: numb(o.percent, 1, 100), hoursWeek: numb(o.hoursWeek, 0.5, 60), workPattern: str(o.workPattern, 1000).trim(),
    payType: o.payType === "maaned" ? "maaned" : "time", pay: numb(o.pay, 0, 10_000_000), supplements: str(o.supplements, 600).trim(), payday: line(o.payday, 80),
    probationMonths: numb(o.probationMonths, 0, 12) ?? 0, probationExtend: o.probationExtend === true, variableHours: o.variableHours === true, noticeMonths: numb(o.noticeMonths, 0, 12) ?? 1,
    vacation: str(o.vacation, 400).trim(), holidayPayPct: numb(o.holidayPayPct, 0, 20) ?? 10.2,
    pension: line(o.pension, 160), insurance: line(o.insurance, 160), tariff: line(o.tariff, 200), training: str(o.training, 600).trim(), breaks: str(o.breaks, 800).trim(),
    agreements: {
      sunday: ag.sunday === true, averaging: ag.averaging === true,
      // Søndagsavtalen gjelder fra signert dato; tom dato = tidligere signert (gjelder hele perioden)
      sundayFrom: ag.sunday === true ? ("sundayFrom" in ag ? date(ag.sundayFrom) || null : prev?.agreements?.sundayFrom ?? null) : null,
      sundayDraftAt: prev?.agreements?.sundayDraftAt ?? null,
    },
    plandayId: numb(o.plandayId, 1, 1e12) ?? null,
    // Settes bare av synkroniseringen (lib/hr/sync.ts), ikke fra skjemaet
    // Kobling til Tripletex settes av serveren ved oppdatering, eller når opplysninger er hentet derfra (tripletexLink) og den ansatte ikke er koblet fra før
    tripletexId: prev?.tripletexId ?? numb(link.id, 1, 1e12) ?? null, tripletexEmploymentId: prev?.tripletexId ? prev?.tripletexEmploymentId ?? null : numb(link.employmentId, 1, 1e12) ?? prev?.tripletexEmploymentId ?? null, sync: prev?.sync,
    occupationCode: line(o.occupationCode, 12).replace(/[^\d]/g, ""),
    ...bankAccount(o, prev),
    minimizedAt: prev?.minimizedAt ?? null,
    signings: prev?.signings ?? [], // settes bare av serveren (lib/hr/signing.ts)
    documents: prev?.documents ?? [], // settes bare av serveren (lagring/opplasting av avtaler)
    contract: contractState(o.contract as Record<string, unknown> | undefined, prev, by),
    appraisals: Array.isArray(o.appraisals) ? (o.appraisals as Record<string, unknown>[]).slice(0, 50).map((a) => ({ id: typeof a?.id === "string" && ID.test(a.id) ? a.id : newId("m"), date: date(a?.date), note: line(a?.note, 300) })).filter((a) => a.date).sort((a, b) => b.date.localeCompare(a.date)) : prev?.appraisals ?? [],
    sick: "sick" in o ? sick(o.sick) : prev?.sick ?? [],
    createdAt: prev?.createdAt ?? now, updatedAt: now, updatedBy: by,
  };
  if (e.endDate && e.startDate && e.endDate < e.startDate) return "Sluttdato kan ikke være før startdato.";
  return e;
}

export function sanitizeSettings(input: unknown, prev: HrSettings): HrSettings {
  const o = (input ?? {}) as Record<string, unknown>;
  const em = (o.employer ?? {}) as Record<string, unknown>;
  const org = (o.org ?? {}) as Record<string, unknown>;
  const ct = (o.contract ?? {}) as Record<string, unknown>;
  const rt = (o.retention ?? {}) as Record<string, unknown>;
  const tariffBound = o.tariffBound === true;
  return {
    ...DEFAULT_SETTINGS, ...prev,
    employer: { name: line(em.name, 160), orgnr: line(em.orgnr, 20).replace(/[^\d ]/g, ""), address: line(em.address, 200), workplace: line(em.workplace, 200), signer: line(em.signer, 120) },
    tariffBound, tariffName: line(o.tariffName, 200),
    // Kortere hvile og utvidede overtidsrammer forutsetter tariffavtale (avtale med tillitsvalgte)
    dailyRest: tariffBound ? numb(o.dailyRest, 8, 11) ?? 11 : 11,
    weeklyRest: tariffBound ? numb(o.weeklyRest, 28, 35) ?? 35 : 35,
    overtime: tariffBound && o.overtime === "tillitsvalgt" ? "tillitsvalgt" : "lov",
    appraisalMonths: numb(o.appraisalMonths, 0, 36) ?? 12,
    leadDays: numb(o.leadDays, 1, 60) ?? 14,
    weeklyMail: o.weeklyMail !== false,
    syncDefaults: prev.syncDefaults,
    contract: {
      payDay: numb(ct.payDay, 1, 31) ?? 10, mealPerShift: numb(ct.mealPerShift, 0, 1000) ?? null, staffDiscount: ct.staffDiscount === true,
      trainingSystems: line(ct.trainingSystems, 160), shiftNoticeDays: numb(ct.shiftNoticeDays, 0, 60) ?? 14, openBuffer: numb(ct.openBuffer, 0, 6) ?? 2,
      fullTime: numb(ct.fullTime, 20, 40) ?? 37.5, tempNoticeDays: numb(ct.tempNoticeDays, 0, 90) ?? 14,
    },
    retention: {
      endedMonths: numb(rt.endedMonths, 0, 120) ?? 6, docsMonths: numb(rt.docsMonths, 0, 120) ?? 36,
      sickMonths: numb(rt.sickMonths, 1, 60) ?? 12, auto: rt.auto === true, lastRun: prev.retention?.lastRun,
    },
    org: { safetyRep: line(org.safetyRep, 160), safetyRepAt: date(org.safetyRepAt), hmsCourseAt: date(org.hmsCourseAt), injuryInsurance: line(org.injuryInsurance, 160), pensionScheme: line(org.pensionScheme, 160) },
  };
}

/** Kontonummer (11 siffer, modulus 11) lagres kryptert. Klienten sender `bankAccount` for å sette nytt nummer og
 *  `bankAccountClear: true` for å fjerne det; ellers beholdes det lagrede. Ugyldig nummer avvises. */
export function kontoOk(v: string) {
  const d = v.replace(/\D/g, "");
  if (d.length !== 11) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let k = 11 - (w.reduce((a, x, i) => a + x * Number(d[i]), 0) % 11);
  if (k === 11) k = 0;
  return k !== 10 && k === Number(d[10]);
}
function bankAccount(o: Record<string, unknown>, prev: { bankAccountEnc?: string | null; bankAccountLast4?: string | null } | null | undefined) {
  if (o.bankAccountClear === true) return { bankAccountEnc: null, bankAccountLast4: null };
  const raw = typeof o.bankAccount === "string" ? o.bankAccount.replace(/\D/g, "") : "";
  if (raw) {
    if (!kontoOk(raw)) throw new Error("Kontonummeret er ikke gyldig (11 siffer, kontrollsiffer stemmer ikke).");
    return { bankAccountEnc: encrypt(raw), bankAccountLast4: raw.slice(-4) };
  }
  return { bankAccountEnc: prev?.bankAccountEnc ?? null, bankAccountLast4: prev?.bankAccountLast4 ?? null };
}
