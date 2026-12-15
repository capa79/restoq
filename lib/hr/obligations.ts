// Arbeidsgiverens plikter og frister ut fra ansattregisteret (ingen AI):
// oppfølging av sykmeldte, skriftlig arbeidsavtale, prøvetid, midlertidig ansettelse, medarbeidersamtale (intern rutine)
// og virksomhetens plikter (verneombud, HMS-opplæring, yrkesskadeforsikring, tjenestepensjon).
import { addDays, ageAt } from "./rules";
import type { Employee, Finding, HrSettings } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (iso: string) => { const [y, m, d] = iso.split("-"); return `${Number(d)}.${Number(m)}.${y}`; };
const ok = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
};

export function checkObligations(emps: Employee[], s: HrSettings, today: string): Finding[] {
  const out: Finding[] = [];
  const lead = Math.max(1, Math.min(60, s.leadDays || 14));
  const push = (f: Omit<Finding, "id">, key: string) => out.push({ id: `${f.rule}|${f.emp}|${key}`, ...f, src: "register" });
  /** Frist: brudd når den er passert, frist når den nærmer seg (innen varseltiden), ellers ingenting */
  const deadline = (due: string) => (today > due ? "brudd" : days(today, due) <= lead ? "frist" : null);
  const active = emps.filter((e) => e.status !== "sluttet");

  for (const e of active) {
    const base = { emp: e.id, name: e.name };

    // ── Oppfølging av sykmeldte (aml. § 4-6)
    for (const l of e.sick ?? []) {
      if (!ok(l.from)) continue;
      const end = ok(l.to) ? l.to : null;
      const lastDay = end ?? today;
      const ongoing = !end || end >= today;
      const lasted = days(l.from, lastDay) + 1; // antall fraværsdager så langt
      const k = l.id;
      // Oppfølgingsplan senest når arbeidstaker har vært helt eller delvis borte i fire uker
      const planDue = addDays(l.from, 28);
      if (!l.planAt && !l.planNotNeeded && (lasted >= 28 || ongoing)) {
        const sev = deadline(planDue);
        if (sev && (lasted >= 28 || days(today, planDue) <= lead)) push({ ...base, kind: "sykefravaer", severity: sev, rule: "aml. § 4-6 (3)", date: l.from, due: planDue,
          title: sev === "brudd" ? "Oppfølgingsplan mangler" : `Oppfølgingsplan senest ${fmt(planDue)}`,
          detail: `Fravær fra ${fmt(l.from)}${end ? ` til ${fmt(end)}` : " (pågår)"}${l.grade < 100 ? `, ${l.grade} % sykmeldt` : ""}. Oppfølgingsplanen skal utarbeides i samarbeid med arbeidstakeren senest når arbeidstakeren har vært helt eller delvis borte i fire uker, med mindre det er åpenbart unødvendig. Arbeidsgiver må kunne dokumentere oppfølgingen (aml. § 4-6 (5)).` }, k + "plan");
      }
      if (l.planAt && !l.planSentAt && l.kind === "sykmelding") push({ ...base, kind: "sykefravaer", severity: today > planDue ? "brudd" : "frist", rule: "aml. § 4-6 (3)", date: l.from, due: planDue,
        title: "Oppfølgingsplanen er ikke sendt til sykmelder",
        detail: `Planen ble utarbeidet ${fmt(l.planAt)}. Den skal sendes til sykmelder så snart den er utarbeidet, og senest etter fire uker.` }, k + "send");
      // Dialogmøte 1 senest innen sju uker når arbeidstaker er helt borte
      const d1Due = addDays(l.from, 49);
      if (l.grade >= 100 && !l.dialog1At && !l.dialog1NotNeeded && (lasted >= 49 || ongoing)) {
        const sev = deadline(d1Due);
        if (sev && (lasted >= 49 || days(today, d1Due) <= lead)) push({ ...base, kind: "sykefravaer", severity: sev, rule: "aml. § 4-6 (4)", date: l.from, due: d1Due,
          title: sev === "brudd" ? "Dialogmøte 1 er ikke holdt" : `Innkall til dialogmøte 1 senest ${fmt(d1Due)}`,
          detail: `Arbeidstakeren har vært helt borte siden ${fmt(l.from)}. Arbeidsgiver skal innkalle til dialogmøte om oppfølgingsplanen senest innen sju uker, med mindre det er åpenbart unødvendig. Sykmelder skal delta hvis arbeidstaker ønsker det eller partene er enige om det.` }, k + "d1");
      } else if (l.grade < 100 && ongoing && lasted >= 42 && !l.dialog1At) push({ ...base, kind: "sykefravaer", severity: "info", rule: "aml. § 4-6 (4)", date: l.from, due: null,
        title: "Gradert sykmeldt: vurder dialogmøte",
        detail: `For gradert sykmeldte (${l.grade} %) holdes dialogmøte når arbeidsgiver, arbeidstaker eller sykmelder mener det er hensiktsmessig.` }, k + "d1g");
      // Dialogmøte 2 (NAV innkaller innen 26 uker); oppdatert plan til NAV senest én uke før
      const d2 = addDays(l.from, 26 * 7);
      if (ongoing && !l.dialog2At && !l.planNavAt && days(today, d2) <= lead + 7 && lasted >= 120) push({ ...base, kind: "sykefravaer", severity: "frist", rule: "aml. § 4-6 (3)", date: l.from, due: addDays(d2, -7),
        title: "Dialogmøte 2 med NAV nærmer seg",
        detail: `NAV skal holde dialogmøte 2 senest når fraværet har vart i 26 uker (${fmt(d2)}). Arbeidsgiver skal sende oppdatert oppfølgingsplan til NAV senest én uke før dialogmøter NAV kaller inn til, og har møteplikt.` }, k + "d2");
      // Arbeidsgiverperioden er 16 kalenderdager (folketrygdloven § 8-19)
      if (lasted > 16 && ongoing && lasted <= 30) push({ ...base, kind: "sykefravaer", severity: "info", rule: "ftrl. § 8-19", date: l.from, due: null,
        title: "Fraværet er lengre enn arbeidsgiverperioden",
        detail: "Arbeidsgiver betaler sykepenger de første 16 kalenderdagene. Deretter betaler NAV – husk inntektsmelding til NAV hvis den ikke er sendt." }, k + "agp");
    }

    // ── Skriftlig arbeidsavtale (aml. § 14-5). Varsles ikke når brukeren har markert at avtalen finnes et annet sted,
    //    eller har bedt om påminnelse senere (contract.remindAt).
    const snoozed = !!e.contract?.remindAt && e.contract.remindAt > today;
    if (ok(e.startDate) && !e.contract?.signedAt && !e.contract?.elsewhere && !snoozed) {
      const due = addDays(e.startDate, 7);
      // Arbeidsforhold under én måned: avtalen skal foreligge «snarest mulig», ingen fast sjudagersfrist
      const short = ok(e.endDate) && days(e.startDate, e.endDate) < 31;
      const sev = deadline(due);
      const severity = sev === "brudd" ? (short ? "varsel" : "brudd") : sev ?? "varsel";
      if (sev || today >= e.startDate) push({ ...base, kind: "kontrakt", severity, rule: "aml. § 14-5", date: e.startDate, due: short ? null : due,
        title: severity === "brudd" ? "Signert arbeidsavtale mangler" : short ? "Skriftlig arbeidsavtale snarest mulig" : `Skriftlig arbeidsavtale senest ${fmt(due)}`,
        detail: `Startdato ${fmt(e.startDate)}. Skriftlig arbeidsavtale skal foreligge snarest mulig, og i arbeidsforhold som varer mer enn én måned senest sju dager etter at arbeidsforholdet begynte.${e.contract?.generatedAt ? ` Avtale laget i Restoq ${fmt(e.contract.generatedAt.slice(0, 10))} – registrer signeringsdatoen når den er signert.` : " Bruk kontraktsautomaten."}` }, "avtale");
    } else if (e.contract?.signedAt && e.contract.signedAt < "2024-07-01") push({ ...base, kind: "kontrakt", severity: "info", rule: "aml. § 14-6", date: e.contract.signedAt, due: null,
      title: "Arbeidsavtale fra før 1. juli 2024",
      detail: "Kravene til innholdet i arbeidsavtalen ble utvidet 1. juli 2024. For arbeidsforhold som fantes da, skal avtalen suppleres med de nye opplysningene hvis arbeidstakeren ber om det." }, "avtale2024");

    // ── Prøvetid (aml. § 15-6)
    const pm = Number(e.probationMonths) || 0;
    if (pm > 0 && ok(e.startDate)) {
      const end = addMonths(e.startDate, pm);
      if (e.employment === "fast" && pm > 6) push({ ...base, kind: "provetid", severity: "brudd", rule: "aml. § 15-6 (3)", date: e.startDate, due: null,
        title: `Prøvetid på ${pm} måneder`, detail: "Prøvetid kan avtales for en periode på inntil seks måneder." }, "lengde");
      if (e.employment === "midlertidig" && ok(e.endDate) && days(e.startDate, end) > days(e.startDate, e.endDate) / 2) push({ ...base, kind: "provetid", severity: "brudd", rule: "aml. § 15-6 (3)", date: e.startDate, due: null,
        title: "Prøvetiden er over halvparten av ansettelsen", detail: `Ved midlertidig ansettelse kan prøvetiden ikke overstige halvparten av ansettelsesforholdets varighet (${fmt(e.startDate)}–${fmt(e.endDate)}).` }, "halv");
      if (today <= end && days(today, end) <= lead) push({ ...base, kind: "provetid", severity: "frist", rule: "aml. § 15-6", date: e.startDate, due: end,
        title: `Prøvetiden går ut ${fmt(end)}`,
        detail: `Gjør en vurdering før prøvetiden er over. Oppsigelse etter reglene for prøvetid må gis innen utløpet. Prøvetiden kan bare forlenges ved fravær hvis det står i avtalen og arbeidstakeren får skriftlig beskjed før prøvetiden går ut (aml. § 15-6 (4)).${e.probationExtend ? "" : " Avtalen har ikke registrert adgang til forlengelse."}` }, "slutt");
    }

    // ── Midlertidig ansettelse (aml. § 14-9)
    if (e.employment === "midlertidig") {
      if (!e.tempGround) push({ ...base, kind: "midlertidig", severity: "brudd", rule: "aml. § 14-9 (2)", date: e.startDate ?? null, due: null,
        title: "Grunnlag for midlertidig ansettelse mangler",
        detail: "Hovedregelen er fast ansettelse. Midlertidig ansettelse krever et grunnlag i loven (for eksempel arbeid av midlertidig karakter eller vikariat), og grunnlaget skal stå i arbeidsavtalen (aml. § 14-6 (1) e)." }, "grunnlag");
      if (!ok(e.endDate)) push({ ...base, kind: "midlertidig", severity: "varsel", rule: "aml. § 14-6 (1) e", date: e.startDate ?? null, due: null,
        title: "Forventet varighet mangler", detail: "Arbeidsavtalen for midlertidig ansatte skal opplyse om forventet varighet." }, "varighet");
      if (ok(e.startDate) && ok(e.endDate) && e.endDate >= today) {
        if (days(e.startDate, e.endDate) > 365) {
          const notice = addMonths(e.endDate, -1);
          const sev = deadline(notice);
          if (sev) push({ ...base, kind: "midlertidig", severity: sev, rule: "aml. § 14-9", date: e.endDate, due: notice,
            title: sev === "brudd" ? "Varsel om fratreden skulle vært gitt" : `Gi skriftlig varsel om fratreden senest ${fmt(notice)}`,
            detail: `Arbeidstaker som har vært midlertidig ansatt i mer enn ett år, har krav på skriftlig varsel om fratreden senest én måned før (sluttdato ${fmt(e.endDate)}).` }, "varsel");
        }
      }
      if (ok(e.startDate)) {
        const limitY = e.tempGround === "b" ? 4 : 3;
        const limit = addMonths(e.startDate, 12 * limitY);
        if (e.tempGround === "a" || e.tempGround === "b") {
          if (today > limit) push({ ...base, kind: "midlertidig", severity: "brudd", rule: "aml. § 14-9 (7)", date: e.startDate, due: limit,
            title: `Midlertidig ansatt i mer enn ${limitY} år`,
            detail: `Den som har vært sammenhengende midlertidig ansatt i mer enn ${limitY} år ${e.tempGround === "b" ? "som vikar" : "etter § 14-9 (2) a"}, skal anses som fast ansatt (tre år ved kombinasjon av a og b).` }, "treaar");
          else if (days(today, limit) <= 90) push({ ...base, kind: "midlertidig", severity: "varsel", rule: "aml. § 14-9 (7)", date: e.startDate, due: limit,
            title: `${limitY}-årsgrensen for midlertidig ansettelse nås ${fmt(limit)}`,
            detail: "Etter grensen skal arbeidstakeren anses som fast ansatt." }, "treaar");
        }
      }
    }

    // ── Medarbeidersamtale – intern rutine, ikke lovpålagt
    const am = Number(s.appraisalMonths) || 0;
    if (am > 0 && ok(e.startDate) && e.startDate <= today) {
      const last = [...(e.appraisals ?? [])].map((a) => a.date).filter(ok).sort().pop();
      const due = addMonths(last ?? e.startDate, am);
      if (today > due || days(today, due) <= lead) push({ ...base, kind: "medarbeidersamtale", severity: today > due ? "varsel" : "frist", rule: "Intern rutine (ikke lovpålagt)", date: last ?? e.startDate, due,
        title: today > due ? "Medarbeidersamtale er forfalt" : `Medarbeidersamtale innen ${fmt(due)}`,
        detail: `${last ? `Siste samtale ${fmt(last)}` : "Ingen samtale registrert"}. Rutinen er samtale hver ${am}. måned. Medarbeidersamtaler er ikke lovpålagt, men er et godt verktøy for medvirkning og tilrettelegging (aml. §§ 4-2 og 4-3).` }, "samtale");
    }

    // ── Under 18 år
    if (ok(e.birthDate) && ageAt(e.birthDate, today) < 18) push({ ...base, kind: "ungdom", severity: "info", rule: "aml. kap. 11", date: today, due: null,
      title: `Under 18 år (${ageAt(e.birthDate, today)} år)`,
      detail: "Egne regler for arbeidstid, nattarbeid og arbeidsfri gjelder til arbeidstakeren fyller 18. Arbeidsgiver skal vurdere risikoen ungdom utsettes for (forskrift om organisering, ledelse og medvirkning)." }, "u18");

    // ── Mangler i registeret som trengs for kontrollen
    if (!ok(e.startDate)) push({ ...base, kind: "kontrakt", severity: "info", rule: "Register", date: null, due: null,
      title: "Startdato mangler", detail: "Uten startdato kan ikke Restoq følge opp arbeidsavtale, prøvetid og medarbeidersamtale." }, "start");
  }

  // ── Virksomhetens plikter
  const n = active.length;
  const org = s.org ?? {};
  if (!org.safetyRep) push({ emp: null, name: "", kind: "virksomhet", severity: n >= 10 ? "brudd" : "info", rule: "aml. § 6-1", date: null, due: null,
    title: n >= 10 ? "Verneombud er ikke registrert" : "Verneombud eller annen ordning",
    detail: n >= 10 ? `Virksomheten har ${n} aktive ansatte i registeret. Det skal velges verneombud.` : "Det skal velges verneombud. Virksomheter med færre enn 10 arbeidstakere kan skriftlig avtale en annen ordning. Registrer hva dere har valgt under Innstillinger." }, "verneombud");
  if (!org.hmsCourseAt) push({ emp: null, name: "", kind: "virksomhet", severity: "varsel", rule: "aml. § 3-5", date: null, due: null,
    title: "HMS-opplæring for daglig leder er ikke registrert", detail: "Arbeidsgiver (daglig leder) skal gjennomgå opplæring i helse-, miljø- og sikkerhetsarbeid." }, "hms");
  if (!org.injuryInsurance) push({ emp: null, name: "", kind: "virksomhet", severity: "varsel", rule: "Yrkesskadeforsikringsloven § 3", date: null, due: null,
    title: "Yrkesskadeforsikring er ikke registrert", detail: "Alle arbeidsgivere skal ha yrkesskadeforsikring for arbeidstakerne. Registrer selskapet under Innstillinger (brukes også i arbeidsavtalen)." }, "yrkesskade");
  if (!org.pensionScheme) push({ emp: null, name: "", kind: "virksomhet", severity: "varsel", rule: "Lov om obligatorisk tjenestepensjon", date: null, due: null,
    title: "Tjenestepensjon er ikke registrert", detail: "Kontroller om virksomheten har plikt til obligatorisk tjenestepensjon (OTP), og registrer ordningen under Innstillinger (brukes også i arbeidsavtalen)." }, "otp");
  return out;
}
