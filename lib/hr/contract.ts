// Kontraktsautomaten: lager skriftlig arbeidsavtale fra ansattregisteret og innstillingene (ingen AI i selve avtalen).
// Avtalen dekker minimumskravene i aml. § 14-6 første ledd (bokstav a–q, slik de lyder fra 1. juli 2024).
// Utdata: utskriftsside (HTML, lagres som PDF i nettleseren) og Word (.docx, bygget med jszip).
import JSZip from "jszip";
import type { Employee, HrSettings } from "./types";

export type Lang = "nb" | "en" | "both";
type Pair = [string, string]; // [norsk, engelsk]
type Block = { h: Pair } | { p: Pair } | { kv: [Pair, string][] } | { sign: true };

const ok = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const d = (iso?: string | null) => { if (!ok(iso)) return ""; const [y, m, dd] = iso.split("-"); return `${Number(dd)}.${Number(m)}.${y}`; };
const kr = (n?: number) => (n == null || !Number.isFinite(n) ? "" : `kr ${n.toLocaleString("nb-NO", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);
const num = (n?: number) => (n == null || !Number.isFinite(n) ? "" : n.toLocaleString("nb-NO", { maximumFractionDigits: 2 }));
const ageAt = (birth: string, iso: string) => { const [by, bm, bd] = birth.split("-").map(Number); const [y, m, dd] = iso.split("-").map(Number); return y - by - (m < bm || (m === bm && dd < bd) ? 1 : 0); };
const months = (n: number): Pair => [n === 1 ? "1 måned" : `${n} måneder`, n === 1 ? "1 month" : `${n} months`];
const addMonths = (iso: string, n: number) => { const [y, m, dd] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, dd)); return t.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

const GROUND: Record<string, Pair> = {
  a: ["aml. § 14-9 (2) bokstav a – arbeid av midlertidig karakter", "Working Environment Act section 14-9 (2) (a) – work of a temporary nature"],
  b: ["aml. § 14-9 (2) bokstav b – arbeid i stedet for en annen eller andre (vikariat)", "Working Environment Act section 14-9 (2) (b) – work as a substitute for another person or persons"],
  c: ["aml. § 14-9 (2) bokstav c – praksisarbeid", "Working Environment Act section 14-9 (2) (c) – trainee work"],
};

export const DEFAULT_BREAKS: Pair = [
  "Arbeidstaker skal ha pause etter arbeidsmiljøloven § 10-9: minst én pause når den daglige arbeidstiden er over 5,5 timer, og pausene skal til sammen være minst 30 minutter når den daglige arbeidstiden er minst 8 timer. Pausen regnes som arbeidstid når arbeidstaker ikke fritt kan forlate arbeidsplassen under pausen, eller det ikke finnes tilfredsstillende pauserom.",
  "The employee shall have breaks in accordance with section 10-9 of the Working Environment Act: at least one break when daily working hours exceed 5.5 hours, and breaks totalling at least 30 minutes when daily working hours are 8 hours or more. Breaks count as working time if the employee is not free to leave the workplace during the break, or if no satisfactory break room is available.",
];

/** Mangler som hindrer en gyldig avtale (errors) og ting som bør fylles inn (warnings) */
export function validate(e: Employee, s: HrSettings) {
  const errors: string[] = [], warnings: string[] = [];
  if (!e.name?.trim()) errors.push("Navn på arbeidstaker mangler.");
  if (!s.employer.name?.trim() || !s.employer.orgnr?.trim()) errors.push("Arbeidsgivers navn og org.nr. mangler (Innstillinger).");
  if (!s.employer.address?.trim()) warnings.push("Arbeidsgivers adresse mangler (Innstillinger).");
  if (!(e.workplace || s.employer.workplace || s.employer.address)) errors.push("Arbeidssted mangler.");
  if (!e.position?.trim()) errors.push("Stilling mangler.");
  if (!ok(e.startDate)) errors.push("Startdato mangler.");
  if (!(Number(e.hoursWeek) > 0)) errors.push("Avtalt arbeidstid per uke mangler.");
  if (!(Number(e.pay) > 0)) errors.push("Lønn mangler.");
  if (e.employment === "midlertidig") {
    if (!e.tempGround) errors.push("Grunnlag for midlertidig ansettelse må velges (aml. § 14-9 (2)).");
    if (!ok(e.endDate) && !e.tempReason?.trim()) errors.push("Forventet varighet (sluttdato eller beskrivelse) mangler for midlertidig ansettelse.");
  }
  const pm = Number(e.probationMonths) || 0;
  if (pm > 6) errors.push("Prøvetid kan være høyst 6 måneder (aml. § 15-6 (3)).");
  if (pm > 0 && e.employment === "midlertidig" && ok(e.startDate) && ok(e.endDate) && daysBetween(e.startDate, addMonths(e.startDate, pm)) > daysBetween(e.startDate, e.endDate) / 2)
    errors.push("Ved midlertidig ansettelse kan prøvetiden ikke være lengre enn halvparten av ansettelsen (aml. § 15-6 (3)).");
  if (Number(e.noticeMonths) && Number(e.noticeMonths) < 1) warnings.push("Kortere oppsigelsesfrist enn 1 måned krever tariffavtale eller særlige forhold (aml. § 15-3).");
  if (!e.description?.trim()) warnings.push("Beskrivelse av arbeidsoppgavene mangler – tittelen alene er nok etter loven, men en kort beskrivelse anbefales.");
  if (!(e.pension || s.org.pensionScheme)) warnings.push("Pensjonsordning (OTP) er ikke oppgitt (§ 14-6 (1) q).");
  if (!(e.insurance || s.org.injuryInsurance)) warnings.push("Yrkesskadeforsikring er ikke oppgitt (§ 14-6 (1) q).");
  if (!e.address?.trim()) warnings.push("Arbeidstakers adresse mangler.");
  return { errors, warnings };
}

export function contractBlocks(e: Employee, s: HrSettings): { title: Pair; blocks: Block[] } {
  const B: Block[] = [];
  const h = (nb: string, en: string) => B.push({ h: [nb, en] });
  const p = (nb: string, en: string) => B.push({ p: [nb, en] });
  const minor = ok(e.birthDate) && ok(e.startDate) && ageAt(e.birthDate, e.startDate) < 18;
  const temp = e.employment === "midlertidig";
  const workplace = e.workplace || s.employer.workplace || s.employer.address;
  const pm = Math.max(0, Math.min(6, Number(e.probationMonths) || 0));
  const notice = Math.max(1, Number(e.noticeMonths) || 1);
  const holidayPct = Number(e.holidayPayPct) || 10.2;
  const pension = e.pension || s.org.pensionScheme || "";
  const insurance = e.insurance || s.org.injuryInsurance || "";
  const tariff = e.tariff || (s.tariffBound ? s.tariffName : "");

  // a) Partene
  h("1. Partene", "1. The parties");
  B.push({ kv: [
    [["Arbeidsgiver", "Employer"], s.employer.name],
    [["Org.nr.", "Org. no."], s.employer.orgnr],
    [["Adresse", "Address"], s.employer.address],
    [["Arbeidstaker", "Employee"], e.name],
    ...(ok(e.birthDate) ? [[["Fødselsdato", "Date of birth"], d(e.birthDate)] as [Pair, string]] : []),
    ...(e.address ? [[["Adresse", "Address"], e.address] as [Pair, string]] : []),
  ] });

  // b) Arbeidssted
  h("2. Arbeidssted", "2. Place of work");
  p(`Arbeidsstedet er ${workplace}.`, `The place of work is ${workplace}.`);

  // c) Stilling og arbeidsoppgaver
  h("3. Stilling og arbeidsoppgaver", "3. Position and duties");
  p(`Arbeidstaker ansettes som ${e.position}${e.department ? ` (${e.department})` : ""}.`, `The employee is employed as ${e.position}${e.department ? ` (${e.department})` : ""}.`);
  if (e.description?.trim()) p(e.description.trim(), e.description.trim());
  p("Arbeidstaker skal også utføre andre oppgaver som naturlig hører til stillingen.", "The employee shall also perform other tasks that naturally belong to the position.");
  if (e.manager) p(`Nærmeste leder er ${e.manager}.`, `The immediate superior is ${e.manager}.`);

  // d–e) Tiltredelse, varighet og grunnlag
  h("4. Tiltredelse og varighet", "4. Start date and duration");
  if (!temp) p(`Arbeidsforholdet begynner ${d(e.startDate)}. Ansettelsen er fast, det vil si løpende og på ubegrenset tid.`, `The employment begins on ${d(e.startDate)}. The employment is permanent, i.e. ongoing and of indefinite duration.`);
  else {
    const g = GROUND[e.tempGround || ""] ?? ["", ""];
    p(`Arbeidsforholdet begynner ${d(e.startDate)} og er midlertidig${ok(e.endDate) ? ` til og med ${d(e.endDate)}` : ""}.${e.tempReason ? ` Forventet varighet og bakgrunn: ${e.tempReason}.` : ""}`,
      `The employment begins on ${d(e.startDate)} and is temporary${ok(e.endDate) ? ` until and including ${d(e.endDate)}` : ""}.${e.tempReason ? ` Expected duration and background: ${e.tempReason}.` : ""}`);
    if (g[0]) p(`Grunnlaget for den midlertidige ansettelsen er ${g[0]}.`, `The basis for the temporary employment is ${g[1]}.`);
    p("Den midlertidige ansettelsen opphører når den avtalte perioden er over eller arbeidet er avsluttet. Arbeidstaker som har vært midlertidig ansatt i mer enn ett år, har krav på skriftlig varsel om fratreden senest én måned før fratredelsestidspunktet (aml. § 14-9). Partene avtaler at ansettelsen også kan sies opp i perioden etter punkt 9.",
      "The temporary employment ends when the agreed period expires or the work has been completed. An employee who has been temporarily employed for more than one year is entitled to written notice of the termination no later than one month before the termination date (Working Environment Act section 14-9). The parties agree that the employment may also be terminated during the period in accordance with clause 9.");
  }

  // f) Prøvetid
  h("5. Prøvetid", "5. Probationary period");
  if (pm > 0) {
    p(`Det gjelder en prøvetid på ${months(pm)[0]} fra tiltredelse (aml. § 15-6). I prøvetiden er den gjensidige oppsigelsesfristen 14 dager (aml. § 15-3 (7)). Oppsigelse fra arbeidsgiver i prøvetiden kan begrunnes i arbeidstakers manglende tilpasning til arbeidet, faglige dyktighet eller pålitelighet.`,
      `A probationary period of ${months(pm)[1]} from the start date applies (Working Environment Act section 15-6). During the probationary period the mutual period of notice is 14 days (section 15-3 (7)). Notice of termination from the employer during the probationary period may be based on the employee's lack of adaptation to the work, professional skills or reliability.`);
    if (e.probationExtend) p("Har arbeidstaker vært fraværende i prøvetiden, kan arbeidsgiver forlenge prøvetiden med en periode som svarer til lengden av fraværet. Arbeidstaker skal i så fall få skriftlig orientering om forlengelsen innen prøvetidens utløp. Fravær som skyldes arbeidsgiver, gir ikke grunnlag for forlengelse (aml. § 15-6 (4)).",
      "If the employee has been absent during the probationary period, the employer may extend the probationary period by a period corresponding to the length of the absence. The employee shall then be informed in writing of the extension before the probationary period expires. Absence caused by the employer does not give grounds for extension (section 15-6 (4)).");
  } else p("Det er ikke avtalt prøvetid.", "No probationary period has been agreed.");

  // j, k, l, m) Arbeidstid, pauser, særlige ordninger, vaktendringer og arbeid utover avtalt tid
  h("6. Arbeidstid og pauser", "6. Working hours and breaks");
  const pct = Number(e.percent) || null;
  p(`Avtalt arbeidstid er ${num(e.hoursWeek)} timer per uke${pct ? ` (${num(pct)} % stilling)` : ""}.`, `The agreed working hours are ${num(e.hoursWeek)} hours per week${pct ? ` (${num(pct)} % position)` : ""}.`);
  if (e.workPattern?.trim()) p(e.workPattern.trim(), e.workPattern.trim());
  else p("Arbeidstiden varierer og følger arbeidsplanen (vaktplanen), som utarbeides og gjøres kjent for arbeidstaker i god tid (aml. § 10-3). Arbeidstiden kan falle på dag, kveld, natt og søn- og helgedager innenfor arbeidsmiljølovens rammer.",
    "Working hours vary and follow the work schedule (rota), which is prepared and made known to the employee in good time (Working Environment Act section 10-3). Working hours may fall in the daytime, evening, at night and on Sundays and public holidays within the limits of the Working Environment Act.");
  if (e.breaks?.trim()) p(e.breaks.trim(), e.breaks.trim()); else p(...DEFAULT_BREAKS);
  if (minor) p("Arbeidstaker er under 18 år. Arbeidstiden følger reglene i arbeidsmiljøloven kapittel 11, blant annet høyst 8 timer per dag og 40 timer per uke, begrensninger i arbeid om kvelden og natten, og minst 30 minutters pause når arbeidstiden er over 4,5 timer.",
    "The employee is under 18 years of age. Working hours follow the rules in chapter 11 of the Working Environment Act, including a maximum of 8 hours per day and 40 hours per week, restrictions on evening and night work, and a break of at least 30 minutes when working hours exceed 4.5 hours.");
  const special: Pair[] = [];
  if (e.agreements?.averaging) special.push(["Partene har skriftlig avtalt gjennomsnittsberegning av arbeidstiden etter aml. § 10-5 (1).", "The parties have agreed in writing on averaging of working hours pursuant to section 10-5 (1) of the Working Environment Act."]);
  if (e.agreements?.sunday) special.push(["Partene har skriftlig avtalt en arbeidstidsordning som i gjennomsnitt gir arbeidstaker fri annenhver søn- og helgedag over en periode på 26 uker, likevel slik at det ukentlige fridøgnet minst hver fjerde uke faller på en søn- eller helgedag (aml. § 10-8 (4)).", "The parties have agreed in writing on a working time arrangement which on average gives the employee every other Sunday and public holiday off over a period of 26 weeks, provided that the weekly day off falls on a Sunday or public holiday at least every fourth week (section 10-8 (4))."]);
  if (special.length) special.forEach((x) => p(...x));
  else p("Det er ikke avtalt særlige arbeidstidsordninger.", "No special working time arrangements have been agreed.");
  p("Endringer i arbeidsplanen skal drøftes med arbeidstaker så tidlig som mulig. Arbeid utover avtalt arbeidstid avtales i det enkelte tilfellet. Merarbeid innenfor lovens grenser for alminnelig arbeidstid betales med ordinær lønn. Overtid, det vil si arbeid utover 9 timer i løpet av 24 timer eller 40 timer i løpet av sju dager, er bare tillatt ved særlig og tidsavgrenset behov og godtgjøres med et tillegg på minst 40 prosent (aml. § 10-6).",
    "Changes to the work schedule shall be discussed with the employee as early as possible. Work in excess of the agreed working hours is agreed in each case. Additional hours within the statutory limits for ordinary working hours are paid at the ordinary rate. Overtime, i.e. work exceeding 9 hours in 24 hours or 40 hours in seven days, is only permitted in the event of a special and time-limited need, and is paid with a supplement of at least 40 per cent (section 10-6).");

  // i) Lønn
  h("7. Lønn", "7. Pay");
  if (e.payType === "maaned") p(`Månedslønn er ${kr(e.pay)} (årslønn ${kr((e.pay ?? 0) * 12)}).`, `The monthly salary is NOK ${num(e.pay)} (annual salary NOK ${num((e.pay ?? 0) * 12)}).`);
  else p(`Timelønn er ${kr(e.pay)}.`, `The hourly wage is NOK ${num(e.pay)}.`);
  if (e.supplements?.trim()) p(`Tillegg og andre godtgjøringer: ${e.supplements.trim()}`, `Supplements and other remuneration: ${e.supplements.trim()}`);
  else p("Det er ikke avtalt faste tillegg utover overtidstillegg etter punkt 6.", "No fixed supplements have been agreed other than overtime pay under clause 6.");
  const payday = e.payday?.trim() || "den 20. hver måned";
  p(`Lønnen utbetales ${payday} til arbeidstakers bankkonto, med lønnsslipp. Skatt og andre lovbestemte trekk trekkes i lønnen.${pension ? " Arbeidsgivers innbetaling til tjenestepensjon kommer i tillegg til lønnen (se punkt 11)." : ""}`,
    `The pay is paid ${e.payday?.trim() || "on the 20th of each month"} to the employee's bank account, with a payslip. Tax and other statutory deductions are withheld from the pay.${pension ? " The employer's contribution to the occupational pension scheme comes in addition to the pay (see clause 11)." : ""}`);

  // g) Ferie og fravær
  h("8. Ferie og annet fravær", "8. Holidays and other leave");
  p(`${e.vacation?.trim() || "Arbeidstaker har rett til ferie etter ferieloven, det vil si 25 virkedager hvert ferieår."} Feriepenger utgjør ${num(holidayPct)} prosent av feriepengegrunnlaget (ferieloven § 10). Arbeidsgiver fastsetter tidspunktet for ferien etter drøfting med arbeidstaker (ferieloven § 6).`,
    `${e.vacation?.trim() ? e.vacation.trim() : "The employee is entitled to holidays under the Holiday Act, i.e. 25 working days each holiday year."} Holiday pay amounts to ${num(holidayPct)} per cent of the basis for holiday pay (Holiday Act section 10). The employer determines the timing of the holiday after discussion with the employee (Holiday Act section 6).`);
  p("Rett til annet fravær betalt av arbeidsgiver følger av lov (blant annet sykepenger i arbeidsgiverperioden etter folketrygdloven og lønn 1. og 17. mai etter lov om 1. og 17. mai som høgtidsdager)" + (tariff ? " og tariffavtalen." : "."),
    "The right to other leave paid by the employer follows from statute (including sick pay during the employer period under the National Insurance Act, and pay on 1 and 17 May under the Act relating to 1 and 17 May as public holidays)" + (tariff ? " and the collective agreement." : "."));

  // h) Oppsigelse
  h("9. Oppsigelse", "9. Termination");
  p(`Etter en eventuell prøvetid er den gjensidige oppsigelsesfristen ${months(notice)[0]}, regnet fra den første dagen i måneden etter at oppsigelsen fant sted (aml. § 15-3). Lengre frister kan følge av aml. § 15-3 for arbeidstakere med lang ansettelsestid og høy alder.`,
    `After any probationary period, the mutual period of notice is ${months(notice)[1]}, calculated from the first day of the month after notice was given (Working Environment Act section 15-3). Longer periods may follow from section 15-3 for employees with long service and of a higher age.`);
  p("Oppsigelse skal være skriftlig. Oppsigelse fra arbeidsgiver skal leveres arbeidstaker personlig eller sendes i rekommandert brev, og skal inneholde opplysningene som kreves i aml. § 15-4. Ved oppsigelse fra arbeidsgiver gjelder reglene om saklig grunn og fremgangsmåte i aml. kapittel 15 og 17.",
    "Notice of termination shall be given in writing. Notice from the employer shall be delivered to the employee in person or sent by registered letter, and shall contain the information required by section 15-4. Where the employer gives notice, the rules on objective grounds and procedure in chapters 15 and 17 of the Working Environment Act apply.");

  // n) Tariffavtale
  h("10. Tariffavtale", "10. Collective agreement");
  if (tariff) p(`Arbeidsforholdet er regulert av følgende tariffavtale: ${tariff}.`, `The employment is governed by the following collective agreement: ${tariff}.`);
  else p("Arbeidsforholdet er ikke regulert av tariffavtale.", "The employment is not governed by a collective agreement.");

  // q) Ytelser til sosial trygghet
  h("11. Pensjon og forsikring", "11. Pension and insurance");
  p(pension ? `Arbeidstaker meldes inn i virksomhetens tjenestepensjonsordning hos ${pension}.` : "Arbeidstaker meldes inn i virksomhetens tjenestepensjonsordning etter lov om obligatorisk tjenestepensjon, når vilkårene er oppfylt.",
    pension ? `The employee will be enrolled in the company's occupational pension scheme with ${pension}.` : "The employee will be enrolled in the company's occupational pension scheme under the Mandatory Occupational Pensions Act when the conditions are met.");
  p(insurance ? `Arbeidsgiver har yrkesskadeforsikring for arbeidstaker hos ${insurance}.` : "Arbeidsgiver har yrkesskadeforsikring for arbeidstaker etter yrkesskadeforsikringsloven.",
    insurance ? `The employer has occupational injury insurance for the employee with ${insurance}.` : "The employer has occupational injury insurance for the employee pursuant to the Occupational Injury Insurance Act.");
  p("Arbeidsgiver betaler sykepenger i arbeidsgiverperioden på 16 kalenderdager etter folketrygdloven § 8-19.", "The employer pays sick pay during the employer period of 16 calendar days under section 8-19 of the National Insurance Act.");

  // p) Kompetanseutvikling
  h("12. Opplæring og kompetanseutvikling", "12. Training and skills development");
  if (e.training?.trim()) p(e.training.trim(), e.training.trim());
  else p("Arbeidsgiver gir nødvendig opplæring i arbeidsoppgavene, rutiner, hygiene og HMS ved oppstart og ved endringer. Det er ikke avtalt rett til kompetanseutvikling utover dette.", "The employer provides necessary training in the duties, procedures, hygiene and health, safety and environment at the start of employment and in the event of changes. No right to skills development beyond this has been agreed.");

  h("13. Øvrige bestemmelser", "13. Other provisions");
  p("Endringer i arbeidsforholdet skal tas inn i arbeidsavtalen tidligst mulig og senest den dagen endringen trer i kraft (aml. § 14-8). For øvrig gjelder arbeidsmiljøloven, ferieloven og virksomhetens til enhver tid gjeldende rutiner og personalhåndbok, så langt de ikke strider mot denne avtalen.",
    "Changes in the employment relationship shall be included in the employment contract as early as possible and no later than the day the change takes effect (Working Environment Act section 14-8). Otherwise, the Working Environment Act, the Holiday Act and the company's procedures and staff handbook in force from time to time apply, insofar as they do not conflict with this agreement.");
  p("Avtalen er utferdiget i to eksemplarer, ett til hver av partene.", "This agreement has been drawn up in two copies, one for each party.");
  B.push({ sign: true });
  return { title: ["Arbeidsavtale", "Employment contract"], blocks: B };
}

const escH = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function contractHtml(e: Employee, s: HrSettings, lang: Lang, brand: { accent?: string } = {}) {
  const { title, blocks } = contractBlocks(e, s);
  const accent = /^#[0-9a-f]{6}$/i.test(brand.accent ?? "") ? brand.accent : "#141A18";
  const one = (x: Pair, tag: string) => lang === "both" ? `<${tag}>${escH(x[0])}</${tag}><${tag} class="en">${escH(x[1])}</${tag}>` : `<${tag}>${escH(lang === "en" ? x[1] : x[0])}</${tag}>`;
  const lbl = (x: Pair) => lang === "both" ? `${escH(x[0])} <span class="en">/ ${escH(x[1])}</span>` : escH(lang === "en" ? x[1] : x[0]);
  const body = blocks.map((b) => {
    if ("h" in b) return one(b.h, "h2");
    if ("p" in b) return b.p[0] === b.p[1] ? `<p>${escH(b.p[0])}</p>` : one(b.p, "p");
    if ("kv" in b) return `<table class="kv">${b.kv.map(([k, v]) => `<tr><th>${lbl(k)}</th><td>${escH(v || "")}</td></tr>`).join("")}</table>`;
    return `<div class="sign"><div><div class="line"></div>${lbl(["Sted og dato", "Place and date"])}</div><div><div class="line"></div>${lbl(["Sted og dato", "Place and date"])}</div>
      <div><div class="line"></div>${lbl(["For arbeidsgiver", "For the employer"])}${s.employer.signer ? `<br>${escH(s.employer.signer)}` : ""}</div><div><div class="line"></div>${lbl(["Arbeidstaker", "Employee"])}<br>${escH(e.name)}</div></div>`;
  }).join("\n");
  const t = lang === "both" ? `${title[0]} / ${title[1]}` : lang === "en" ? title[1] : title[0];
  return `<!DOCTYPE html><html lang="${lang === "en" ? "en" : "nb"}"><head><meta charset="utf-8"><title>${escH(t)} – ${escH(e.name)}</title><meta name="robots" content="noindex">
<style>
@page{size:A4;margin:20mm 18mm}
*{box-sizing:border-box}body{font:11pt/1.45 "IBM Plex Sans",Calibri,Arial,sans-serif;color:#141A18;margin:0;background:#f3f2ef}
.page{max-width:210mm;margin:16px auto;background:#fff;padding:20mm 18mm;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{font-size:20pt;margin:0 0 4px;color:${accent}}.sub{color:#555;margin:0 0 18px}
h2{font-size:12pt;margin:18px 0 6px;color:${accent};break-after:avoid}h2.en{margin-top:-4px;font-size:10.5pt}
p{margin:0 0 7px}.en{color:#5a5f5d;font-style:italic}
table.kv{border-collapse:collapse;width:100%;margin:4px 0 6px}table.kv th{text-align:left;font-weight:600;width:34%;padding:3px 8px 3px 0;vertical-align:top}table.kv td{padding:3px 0}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:28px 40px;margin-top:34px;break-inside:avoid}.line{border-bottom:1px solid #141A18;height:34px;margin-bottom:4px}
.bar{max-width:210mm;margin:12px auto 0;display:flex;gap:8px;justify-content:flex-end}.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #141A18;background:#141A18;color:#fff;cursor:pointer}
.foot{color:#777;font-size:9pt;margin-top:22px}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;padding:0;max-width:none}.bar{display:none}}
</style></head><body>
<div class="bar"><button onclick="window.print()">${lang === "en" ? "Print / save as PDF" : "Skriv ut / lagre som PDF"}</button></div>
<div class="page"><h1>${escH(t)}</h1><p class="sub">${escH(s.employer.name)} – ${escH(e.name)}</p>
${body}
<p class="foot">${lang === "en" ? "Prepared with Restoq in accordance with the minimum requirements in section 14-6 of the Working Environment Act." : "Laget med Restoq etter minimumskravene i arbeidsmiljøloven § 14-6."}</p></div></body></html>`;
}

// ── Word (.docx) ──────────────────────────────────────────────────────────────
const escX = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const run = (t: string, o: { b?: boolean; i?: boolean; sz?: number; color?: string } = {}) =>
  `<w:r><w:rPr>${o.b ? "<w:b/>" : ""}${o.i ? "<w:i/>" : ""}${o.color ? `<w:color w:val="${o.color}"/>` : ""}${o.sz ? `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>` : ""}</w:rPr><w:t xml:space="preserve">${escX(t)}</w:t></w:r>`;
const para = (runs: string, o: { after?: number; before?: number; keep?: boolean } = {}) =>
  `<w:p><w:pPr><w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 120}"/>${o.keep ? "<w:keepNext/>" : ""}</w:pPr>${runs}</w:p>`;

export async function contractDocx(e: Employee, s: HrSettings, lang: Lang): Promise<Buffer> {
  const { title, blocks } = contractBlocks(e, s);
  const pick = (x: Pair) => (lang === "en" ? x[1] : x[0]);
  const xml: string[] = [];
  const t = lang === "both" ? `${title[0]} / ${title[1]}` : pick(title);
  xml.push(para(run(t, { b: true, sz: 36 }), { after: 60 }));
  xml.push(para(run(`${s.employer.name} – ${e.name}`, { color: "555555" }), { after: 240 }));
  for (const b of blocks) {
    if ("h" in b) {
      xml.push(para(run(lang === "both" ? b.h[0] : pick(b.h), { b: true, sz: 24 }), { before: 240, after: lang === "both" ? 0 : 80, keep: true }));
      if (lang === "both") xml.push(para(run(b.h[1], { i: true, color: "5A5F5D", sz: 21 }), { after: 80, keep: true }));
    } else if ("p" in b) {
      xml.push(para(run(lang === "both" || b.p[0] === b.p[1] ? b.p[0] : pick(b.p))));
      if (lang === "both" && b.p[0] !== b.p[1]) xml.push(para(run(b.p[1], { i: true, color: "5A5F5D" })));
    } else if ("kv" in b) {
      const rows = b.kv.map(([k, v]) => `<w:tr><w:tc><w:tcPr><w:tcW w:w="3200" w:type="dxa"/></w:tcPr>${para(run(lang === "both" ? `${k[0]} / ${k[1]}` : pick(k), { b: true }), { after: 40 })}</w:tc><w:tc><w:tcPr><w:tcW w:w="6400" w:type="dxa"/></w:tcPr>${para(run(v || ""), { after: 40 })}</w:tc></w:tr>`).join("");
      xml.push(`<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3200"/><w:gridCol w:w="6400"/></w:tblGrid>${rows}</w:tbl>`);
      xml.push(para(""));
    } else {
      const lbl = (x: Pair) => (lang === "both" ? `${x[0]} / ${x[1]}` : pick(x));
      const cell = (label: string, extra = "") => `<w:tc><w:tcPr><w:tcW w:w="4800" w:type="dxa"/></w:tcPr>${para(run(" "), { before: 480, after: 0 })}${para(run("______________________________________"), { after: 0 })}${para(run(label, { sz: 20 }) + (extra ? `<w:r><w:br/></w:r>${run(extra, { sz: 20 })}` : ""), { after: 120 })}</w:tc>`;
      xml.push(`<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="4800"/><w:gridCol w:w="4800"/></w:tblGrid>
<w:tr>${cell(lbl(["Sted og dato", "Place and date"]))}${cell(lbl(["Sted og dato", "Place and date"]))}</w:tr>
<w:tr>${cell(lbl(["For arbeidsgiver", "For the employer"]), s.employer.signer)}${cell(lbl(["Arbeidstaker", "Employee"]), e.name)}</w:tr></w:tbl>`);
    }
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${xml.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1020" w:bottom="1134" w:left="1020" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${lang === "en" ? "en-GB" : "nb-NO"}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("word/document.xml", doc);
  zip.file("word/styles.xml", styles);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
