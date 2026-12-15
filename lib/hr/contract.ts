// Kontraktsautomaten: lager skriftlig arbeidsavtale fra ansattregisteret og innstillingene (ingen AI i selve avtalen).
// Oppsett og tekst følger kundens egne Word-kontrakter (About Contrasts: «Standard fast arbeidsavtale» og «Midlertidig
// arbeidsavtale» – logo, partstabeller og 14 nummererte punkter), med lovhenvisningene kontrollert, og dekker
// minimumskravene i aml. § 14-6 første ledd (bokstav a–q, slik de lyder fra 1. juli 2024).
// Utdata: utskriftsside (HTML, lagres som PDF i nettleseren) og Word (.docx, bygget med jszip).
import JSZip from "jszip";
import type { Employee, HrSettings } from "./types";
import { decrypt } from "../crypto";

export type Lang = "nb" | "en" | "both";
export type Pair = [string, string]; // [norsk, engelsk]
type Cell = { l: Pair; v: string };
/** h = nummerert overskrift, p = avsnitt, ul = punktliste, sub = fet underoverskrift, parts = partstabell (rader med to felt), sign = signaturfelt */
export type Block = { h: Pair } | { p: Pair } | { ul: Pair[] } | { sub: Pair } | { parts: [Cell, Cell | null][] } | { sign: true };

const ok = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const d = (iso?: string | null) => { if (!ok(iso)) return ""; const [y, m, dd] = iso.split("-"); return `${dd}.${m}.${y}`; }; // som i malen: 07.10.2026
/** «Gate 1, 0160 Oslo» → gate, postnr og poststed (samme regel som i sync.ts) */
const parseAddr = (a?: string) => { const t = (a ?? "").trim(); const m = t.match(/^(.*?)[,\s]+(\d{4})\s+(.+)$/); return m ? { street: m[1].replace(/,\s*$/, "").trim(), zip: m[2], city: m[3].trim() } : { street: t, zip: "", city: "" }; };
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const num = (n?: number) => (n == null || !Number.isFinite(n) ? "" : n.toLocaleString("nb-NO", { maximumFractionDigits: 2 }));
const ageAt = (birth: string, iso: string) => { const [by, bm, bd] = birth.split("-").map(Number); const [y, m, dd] = iso.split("-").map(Number); return y - by - (m < bm || (m === bm && dd < bd) ? 1 : 0); };
const months = (n: number): Pair => [n === 1 ? "1 måned" : `${n} måneder`, n === 1 ? "1 month" : `${n} months`];
const addMonths = (iso: string, n: number) => { const [y, m, dd] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, dd)); return t.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

const GROUND: Record<string, Pair> = {
  a: ["arbeid av midlertidig karakter, jf. arbeidsmiljøloven § 14-9 annet ledd bokstav a", "work of a temporary nature, cf. the Working Environment Act section 14-9 (2) (a)"],
  b: ["arbeid i stedet for en annen eller andre (vikariat), jf. arbeidsmiljøloven § 14-9 annet ledd bokstav b", "work as a substitute for another person or persons, cf. the Working Environment Act section 14-9 (2) (b)"],
  c: ["praksisarbeid, jf. arbeidsmiljøloven § 14-9 annet ledd bokstav c", "trainee work, cf. the Working Environment Act section 14-9 (2) (c)"],
};
const dot = (x: string) => (/[.!?]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`);

/** Mangler som hindrer en gyldig avtale (errors) og ting som bør fylles inn (warnings) */
export function validate(e: Employee, s: HrSettings) {
  const errors: string[] = [], warnings: string[] = [];
  if (!e.name?.trim()) errors.push("Navn på arbeidstaker mangler.");
  if (!s.employer.name?.trim() || !s.employer.orgnr?.trim()) errors.push("Arbeidsgivers navn og org.nr. mangler (Innstillinger).");
  if (!s.employer.address?.trim()) warnings.push("Arbeidsgivers adresse mangler (Innstillinger).");
  if (!(e.workplace || s.employer.workplace || s.employer.address)) errors.push("Arbeidssted mangler.");
  if (!e.position?.trim()) errors.push("Stilling mangler.");
  if (!ok(e.startDate)) errors.push("Startdato mangler.");
  if (!(Number(e.hoursWeek) > 0) && !(Number(e.percent) > 0)) errors.push("Stillingsprosent eller avtalt arbeidstid per uke mangler.");
  if (!(Number(e.pay) > 0)) errors.push("Lønn mangler.");
  if (e.employment === "midlertidig" && !e.variableHours) warnings.push("Midlertidige ansatte med vakter etter behov bør ha «variabel arbeidstid» huket av – da får avtalen garantert minimum, referansetimer og varslingsfrist (aml. § 14-6 (1) j og m).");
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
  if (!s.contract.trainingSystems) warnings.push("Hvor opplæringsmodulene ligger (f.eks. «Planday og Runwell») er ikke fylt inn under Innstillinger → Arbeidsavtalen.");
  if (!e.address?.trim()) warnings.push("Arbeidstakers adresse mangler.");
  return { errors, warnings };
}


const nok = (n?: number | null) => (n == null || !Number.isFinite(n) ? "" : n.toLocaleString("nb-NO", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }));
const nokEn = (n?: number | null) => (n == null || !Number.isFinite(n) ? "" : n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }));
const numEn = (n?: number | null) => (n == null || !Number.isFinite(n) ? "" : n.toLocaleString("en-GB", { maximumFractionDigits: 2 }));
/** Felles opplysninger som brukes både i avtalen og i tittelen */
function facts(e: Employee, s: HrSettings) {
  const temp = e.employment === "midlertidig";
  const full = Number(s.contract.fullTime) || 37.5;
  const pct = Number(e.percent) || (Number(e.hoursWeek) ? Math.round((Number(e.hoursWeek) / full) * 1000) / 10 : 0);
  const hours = Number(e.hoursWeek) || Math.round((pct / 100) * full * 100) / 100;
  return { temp, full, pct, hours, emp: s.employer.name || "arbeidsgiver" };
}

export function contractBlocks(e: Employee, s: HrSettings): { title: Pair; blocks: Block[] } {
  const B: Block[] = [];
  let n = 0;
  const h = (nb: string, en: string) => { n++; B.push({ h: [`${n}. ${nb}`, `${n}. ${en}`] }); };
  const p = (nb: string, en: string) => B.push({ p: [nb, en] });
  const { temp, full, pct, hours, emp } = facts(e, s);
  const c = s.contract;
  const minor = ok(e.birthDate) && ok(e.startDate) && ageAt(e.birthDate, e.startDate) < 18;
  const workplace = e.workplace || s.employer.workplace || s.employer.address;
  const pm = Math.max(0, Math.min(6, Number(e.probationMonths) || 0));
  const notice = Math.max(1, Number(e.noticeMonths) || 1);
  const holidayPct = Number(e.holidayPayPct) || 10.2;
  const pension = e.pension || s.org.pensionScheme || "";
  const insurance = e.insurance || s.org.injuryInsurance || "";
  const tariff = e.tariff || (s.tariffBound ? s.tariffName : "");
  const hourly = e.payType !== "maaned";
  const daily = Math.round((full / 5) * 100) / 100;
  const longTemp = temp && ok(e.startDate) && ok(e.endDate) && daysBetween(e.startDate, e.endDate) > 365;

  // Partene (rekkefølge og felt som i malen). Fødsels-/D-nr. lagres aldri i Restoq – fylles inn for hånd. Kontonummer hentes fra ansattkortet (kryptert).
  let konto = "";
  try { const k = e.bankAccountEnc ? decrypt(e.bankAccountEnc) : ""; konto = /^\d{11}$/.test(k) ? `${k.slice(0, 4)} ${k.slice(4, 6)} ${k.slice(6)}` : ""; } catch { konto = ""; }
  const ea = parseAddr(s.employer.address), wa = parseAddr(e.address);
  B.push({ sub: ["Arbeidsgiver", "Employer"] });
  B.push({ parts: [
    [{ l: ["Navn", "Name"], v: s.employer.name }, { l: ["Org.nr.", "Org. no."], v: s.employer.orgnr }],
    [{ l: ["Adresse", "Address"], v: ea.street }, null],
    [{ l: ["Postnr", "Postcode"], v: ea.zip }, { l: ["Poststed", "City"], v: ea.city }],
  ] });
  B.push({ sub: ["Arbeidstaker", "Employee"] });
  B.push({ parts: [
    [{ l: ["Navn", "Name"], v: e.name }, { l: ["Fødselsdato", "Date of birth"], v: d(e.birthDate) }],
    [{ l: ["Adresse", "Address"], v: wa.street }, { l: ["E-post", "E-mail"], v: e.email ?? "" }],
    [{ l: ["Postnr", "Postcode"], v: wa.zip }, { l: ["Poststed", "City"], v: wa.city }],
    [{ l: ["Mobil", "Mobile"], v: e.phone ?? "" }, { l: ["Fødsels-/D-nr.", "National ID / D no."], v: "" }],
    [{ l: ["Kontonr. (lønn)", "Bank account (salary)"], v: konto }, null],
  ] });
  p(`En forutsetning for ansettelsesforholdet er at den ansatte til enhver tid har gyldig arbeids- og oppholdstillatelse. Enhver endring, være seg forlengelse, bortfall eller lignende skal den ansatte snarest informere arbeidsgiveren/bedriften om, da dette vil få konsekvenser for ansettelsesforholdet. Ved enhver endring skal den ansatte komme med en kopi av tillatelsen til arbeidsgiver. Arbeidstaker forplikter seg til å benytte antrekk og utstyr i henhold til de til enhver tid gjeldende reglementer og instrukser. Arbeidstaker har inngått følgende arbeidsavtale med ${emp}.`,
    `A precondition for the employment is that the employee holds a valid work and residence permit at all times. The employee shall inform the employer as soon as possible of any change, such as an extension or expiry, as this will affect the employment. The employee shall give the employer a copy of the permit upon any change. The employee undertakes to use clothing and equipment in accordance with the rules and instructions in force from time to time. The employee has entered into the following employment contract with ${emp}.`);

  // 1. Tiltredelse / ansettelsesforholdet og varighet (§ 14-6 (1) c, d, e)
  if (!temp) {
    h("TILTREDELSE", "COMMENCEMENT");
    p(`Arbeidstakeren tiltrer stilling som ${e.position} i ${num(pct)} % fast stilling hos ${emp} fra ${d(e.startDate)}.`,
      `The employee takes up the position of ${e.position} in a ${numEn(pct)} % permanent position at ${emp} from ${d(e.startDate)}.`);
  } else {
    h("ANSETTELSESFORHOLDET OG VARIGHET", "EMPLOYMENT AND DURATION");
    p(`Arbeidstakeren ansettes midlertidig i stilling som ${e.position} hos ${emp}${ok(e.endDate) ? ` i perioden fra og med ${d(e.startDate)} til og med ${d(e.endDate)}` : ` fra og med ${d(e.startDate)}`}.${e.tempReason?.trim() ? ` Forventet varighet og bakgrunn: ${dot(e.tempReason)}` : ""}`,
      `The employee is employed on a temporary basis in the position of ${e.position} at ${emp}${ok(e.endDate) ? ` for the period from and including ${d(e.startDate)} to and including ${d(e.endDate)}` : ` from and including ${d(e.startDate)}`}.${e.tempReason?.trim() ? ` Expected duration and background: ${dot(e.tempReason)}` : ""}`);
    const g = GROUND[e.tempGround || ""];
    if (g) p(`Ansettelsen er midlertidig og begrunnet i ${g[0]}. Arbeidsforholdet opphører ved utløpet av den avtalte perioden uten forutgående oppsigelse, jf. arbeidsmiljøloven § 14-9 femte ledd.`,
      `The employment is temporary and based on ${g[1]}. The employment ends when the agreed period expires without prior notice, cf. the Working Environment Act section 14-9 (5).`);
    if (longTemp) p("Har arbeidstaker vært midlertidig ansatt i mer enn ett år, har arbeidstaker krav på skriftlig varsel om fratreden senest én måned før fratredelsestidspunktet, jf. arbeidsmiljøloven § 14-9 femte ledd.",
      "If the employee has been temporarily employed for more than one year, the employee is entitled to written notice of termination no later than one month before the termination date, cf. the Working Environment Act section 14-9 (5).");
    p("Dersom begge parter ønsker det, kan ansettelsesforholdet forlenges. Forlengelse må avtales skriftlig før utløpet av perioden, og forutsetter at vilkårene for midlertidig ansettelse fortsatt er oppfylt.",
      "The employment may be extended if both parties so wish. An extension must be agreed in writing before the period expires, and requires that the conditions for temporary employment are still met.");
    p(`Arbeidstaker rapporterer til nærmeste leder${e.manager ? ` (${e.manager})` : ""}. Arbeidstakers arbeids- og ansvarsområde, stillingsbeskrivelse og rapporteringsforhold kan endres etter selskapets nærmere beslutning. Slik endring skal regnes som en del av denne avtalen.`,
      `The employee reports to the immediate superior${e.manager ? ` (${e.manager})` : ""}. The employee's work and areas of responsibility, job description and reporting lines may be changed at the company's further decision. Such a change shall be regarded as part of this agreement.`);
  }

  // 2. Arbeidssted (b)
  h("ARBEIDSSTED", "WORKPLACE");
  p(`Arbeidssted er for tiden ${workplace}. Arbeidstaker er innforstått med at en kan bli anvist annet arbeid og/eller annen arbeidsplass.`,
    `The workplace is currently ${workplace}. The employee accepts that they may be assigned other work and/or another workplace.`);

  // 3. Beskrivelse av arbeidet (c)
  h("BESKRIVELSE AV ARBEIDET", "JOB DESCRIPTION");
  p(`Arbeidstakeren skal til enhver tid utføre de arbeidsoppgaver som naturlig faller inn under stilling som: ${e.position}${e.department ? ` (${e.department})` : ""}, og herunder rette seg etter gjeldende regler for selskapet og de underliggende reglene. Arbeidsavtalen er på de betingelser som er fastsatt i bedriftens til enhver tid gjeldende avtaler og arbeidsreglement. Innenfor gjeldende regelverk har arbeidsgiver, når forholdene gjør det nødvendig, rett til å sette arbeidstakeren til et annet arbeid enn det som er nevnt ovenfor.`,
    `The employee shall at all times perform the tasks that naturally fall within the position of: ${e.position}${e.department ? ` (${e.department})` : ""}, and comply with the company's applicable rules and underlying regulations. The employment contract is on the terms set out in the company's agreements and work regulations in force from time to time. Within applicable regulations, the employer has the right, when circumstances make it necessary, to assign the employee to work other than that mentioned above.`);
  if (e.description?.trim()) p(e.description.trim(), e.description.trim());
  if (!temp && e.manager) p(`Arbeidstaker rapporterer til nærmeste leder (${e.manager}).`, `The employee reports to the immediate superior (${e.manager}).`);

  // 4. Ferie (g)
  h("FERIE", "HOLIDAY");
  p(`${e.vacation?.trim() ? dot(e.vacation) : "Ferie gis etter bestemmelsene i ferieloven. For tiden fire uker og en dag."} Feriepenger opptjenes med ${num(holidayPct)} %. Ferie skal godkjennes av leder, og ferietidspunktet fastsettes etter drøfting med arbeidstaker, jf. ferieloven § 6. Det foretas trekk i lønn i den måned feriepengene utbetales. Ved fratreden utbetales opptjente feriepenger som ikke er utbetalt, siste vanlige lønningsdag før fratreden; den delen som ikke lar seg beregne innen da, utbetales med sluttoppgjøret, jf. ferieloven § 11 nr. 3. Ved sluttoppgjør vil eventuelt utestående bli trukket i opptjente feriepenger.`,
    `${e.vacation?.trim() ? dot(e.vacation) : "Holiday is granted in accordance with the Holiday Act. Currently four weeks and one day."} Holiday pay is earned at ${numEn(holidayPct)} %. Holiday must be approved by the manager, and the timing is set after discussion with the employee, cf. the Holiday Act section 6. Salary is deducted in the month holiday pay is paid out. On termination, earned holiday pay that has not been paid is paid on the last ordinary payday before the employee leaves; any part that cannot be calculated by then is paid with the final settlement, cf. the Holiday Act section 11 (3). In the final settlement, any amount outstanding will be deducted from earned holiday pay.`);

  // 5. Oppsigelse (h, f)
  if (!temp) {
    h("OPPSIGELSESFRISTER", "NOTICE PERIODS");
    p(`${pm > 0 ? "I prøvetiden gjelder en gjensidig oppsigelsesfrist på 14 dager, jf. arbeidsmiljøloven § 15-3 sjuende ledd. Etter endt prøvetid er" : "Den gjensidige"} oppsigelsestiden ${pm > 0 ? "" : "er "}${months(notice)[0]}, regnet fra og med den første dagen i måneden etter at oppsigelsen fant sted, jf. arbeidsmiljøloven § 15-3. Lengre frister kan følge av § 15-3 for arbeidstakere med lang ansettelsestid og høy alder.`,
      `${pm > 0 ? "During the probationary period, a mutual notice period of 14 days applies, cf. the Working Environment Act section 15-3 (7). After the probationary period, the" : "The mutual"} notice period is ${months(notice)[1]}, calculated from the first day of the month after notice was given, cf. section 15-3. Longer periods may follow from section 15-3 for employees with long service and of a higher age.`);
    p("Dersom arbeidsgiver vil bringe arbeidsforholdet til opphør, viser vi til krav om drøfting, jf. arbeidsmiljøloven § 15-1, krav til drøfting mv. ved masseoppsigelser, jf. arbeidsmiljøloven § 15-2, og formkrav til oppsigelse, jf. arbeidsmiljøloven § 15-4. Oppsigelse skal være skriftlig.",
      "If the employer wishes to terminate the employment, reference is made to the requirement for discussion, cf. the Working Environment Act section 15-1, the requirements for discussion etc. in the event of collective redundancies, cf. section 15-2, and the formal requirements for notice of termination, cf. section 15-4. Notice of termination shall be given in writing.");
  } else {
    h("OPPHØR AV ARBEIDSFORHOLDET OG OPPSIGELSESFRISTER", "END OF EMPLOYMENT AND NOTICE PERIODS");
    const td = Number(c.tempNoticeDays) || 14;
    p(`Arbeidsforholdet opphører ved utløpet av den avtalte perioden, uten at det kreves oppsigelse fra noen av partene. Innenfor ansettelsesperioden er det skriftlig avtalt en gjensidig oppsigelsesfrist på ${td} dager, jf. arbeidsmiljøloven § 15-3 første ledd.`,
      `The employment ends when the agreed period expires, without notice being required from either party. Within the period of employment, a mutual notice period of ${td} days has been agreed in writing, cf. the Working Environment Act section 15-3 (1).`);
    p("Dersom arbeidsgiver vil bringe arbeidsforholdet til opphør før avtalt tid, viser vi til krav om drøfting, jf. arbeidsmiljøloven § 15-1, og formkrav til oppsigelse, jf. arbeidsmiljøloven § 15-4. Oppsigelse skal være skriftlig.",
      "If the employer wishes to terminate the employment before the agreed time, reference is made to the requirement for discussion, cf. the Working Environment Act section 15-1, and the formal requirements for notice of termination, cf. section 15-4. Notice of termination shall be given in writing.");
  }

  // 6. Lønn (i)
  h("LØNN, TIPS M.M. LØNNSUTBETALINGSTERMINENE", "SALARY, TIPS ETC. PAYMENT TERMS");
  p(`Lønn utbetales hver måned etterskuddsvis til arbeidstakers konto den ${c.payDay || 10}. hver påfølgende måned. ${hourly ? `Lønn er avtalt til kr ${nok(e.pay)} per time.` : `Lønn er avtalt til kr ${nok(e.pay)} per måned.`}${e.supplements?.trim() ? ` Tillegg: ${dot(e.supplements)}` : ""}`,
    `Salary is paid monthly in arrears to the employee's account on the ${ord(c.payDay || 10)} of each following month. ${hourly ? `Salary is agreed at NOK ${nokEn(e.pay)} per hour.` : `Salary is agreed at NOK ${nokEn(e.pay)} per month.`}${e.supplements?.trim() ? ` Supplements: ${dot(e.supplements)}` : ""}`);
  p("Er det en lønningsdag foretatt feil utbetaling, vil bedriften foreta den nødvendige justering neste lønningsdag. Arbeidsgiver har plikt til å rapportere eventuelle tips og foreta forskuddstrekk og betale arbeidsgiveravgift. Partene har gjensidig avtalt at arbeidsgiver trekker arbeidsgiveravgift, feriepenger og administrasjonskostnad på utbetaling av tips.",
    "If an incorrect payment is made on a payday, the company will make the necessary adjustment on the next payday. The employer is obliged to report any tips, withhold tax and pay employer's National Insurance contributions. The parties have mutually agreed that the employer deducts employer's contributions, holiday pay and an administration cost from tips paid out.");
  p("Arbeidsgiver sørger for innbetaling av arbeidsgiver- og trygdeavgift i tråd med de til enhver tid gjeldende regler, samt forskuddstrekk av skatt i tråd med arbeidstakers skattekort. Arbeidsgiver- og trygdeavgiften finansierer ulike velferdsordninger, inkludert sykepenger, foreldrepenger, arbeidsledighetstrygd og pensjoner utbetalt fra NAV og folketrygden.",
    "The employer pays employer's and National Insurance contributions in accordance with the rules in force from time to time, and withholds tax in accordance with the employee's tax card. These contributions finance various welfare schemes, including sickness benefit, parental benefit, unemployment benefit and pensions paid by NAV and the National Insurance scheme.");
  p("Når arbeidstaker har vært ansatt i minst fire uker, utbetaler arbeidsgiver sykepenger i arbeidsgiverperioden, jf. folketrygdloven § 8-18. Arbeidsgiverperioden er 16 kalenderdager, jf. folketrygdloven § 8-19. Permisjon med lønn til svangerskapskontroll og ammefri gis etter arbeidsmiljøloven §§ 12-1 og 12-8. Velferdspermisjoner ut over dette er ikke lønnet.",
    "When the employee has been employed for at least four weeks, the employer pays sick pay during the employer period, cf. the National Insurance Act section 8-18. The employer period is 16 calendar days, cf. section 8-19. Paid leave for antenatal check-ups and breastfeeding is granted in accordance with the Working Environment Act sections 12-1 and 12-8. Welfare leave beyond this is unpaid.");
  const goods: Pair[] = [];
  if (c.staffDiscount) goods.push([`Personalrabatt på mat ved ${emp} sine restauranter i henhold til den til enhver tid gjeldende retningslinje for slik rabatt.`, `Staff discount on food at ${emp}'s restaurants in accordance with the guidelines for such discount in force from time to time.`]);
  if (c.mealPerShift != null && c.mealPerShift > 0) goods.push([`Dersom arbeidstaker ønsker å inngå i ordning med jobbmat, gir arbeidstaker arbeidsgiver rett til å trekke kroner ${nok(c.mealPerShift)} pr. skift i lønn for jobbmat.`, `If the employee wishes to join the staff meal scheme, the employee gives the employer the right to deduct NOK ${nokEn(c.mealPerShift)} per shift from salary for staff meals.`]);
  if (goods.length) { p("Ved arbeidsforholdets begynnelse tilkommer arbeidstaker følgende goder:", "At the start of the employment, the employee is entitled to the following benefits:"); B.push({ ul: goods }); }

  // 7. Pensjon og forsikring (q)
  h("PENSJON OG FORSIKRING", "PENSION AND INSURANCE");
  p("Arbeidstaker omfattes av den til enhver tid gjeldende pensjons- og forsikringsordninger i bedriften. Arbeidsgiver kan i kraft av styringsretten gjøre endringer med virkning framover i tid. Vilkår og mer informasjon om pensjon finner du i personalhåndboken.",
    "The employee is covered by the company's pension and insurance schemes in force from time to time. By virtue of its managerial prerogative, the employer may make changes with effect for the future. Terms and further information about the pension scheme can be found in the staff handbook.");
  p(pension ? `Den ansatte har for tiden pensjonsordning i ${pension}.` : "Den ansatte meldes inn i bedriftens obligatoriske tjenestepensjonsordning når vilkårene er oppfylt.",
    pension ? `The employee currently has a pension scheme with ${pension}.` : "The employee will be enrolled in the company's mandatory occupational pension scheme when the conditions are met.");
  if (insurance) p(`Arbeidsgiver har yrkesskadeforsikring for arbeidstaker i ${insurance}.`, `The employer has occupational injury insurance for the employee with ${insurance}.`);
  p("Arbeidsgiver forbeholder seg retten til å velge og endre pensjonsleverandør, og vil informere om eventuelle endringer der det skjer.",
    "The employer reserves the right to choose and change pension provider, and will inform of any changes when they occur.");

  // 8. Arbeidstid (j, k, l, m)
  h("ARBEIDSTID", "WORKING HOURS");
  const buf = Number(c.openBuffer) || 0;
  const bufNb = buf ? ` pluss inntil ${num(buf)} timer før og etter for åpning og stengning` : "", bufEn = buf ? ` plus up to ${numEn(buf)} hours before and after for opening and closing` : "";
  if (e.variableHours) {
    p(`Arbeidstaker er garantert minimum ${num(pct)} % stilling, det vil si i gjennomsnitt ${num(hours)} timer per uke. Arbeid ut over dette tilbys ved behov. Alt arbeid, også arbeid ut over det garanterte timetallet, godtgjøres med ${hourly ? "den avtalte timelønnen" : "lønn"} i punkt 6.`,
      `The employee is guaranteed a minimum ${numEn(pct)} % position, i.e. an average of ${numEn(hours)} hours per week. Work beyond this is offered as needed. All work, including work beyond the guaranteed hours, is paid at the ${hourly ? "agreed hourly wage" : "salary"} in clause 6.`);
    p(`Gjennomsnittlig ukentlig arbeidstid i 100 % stilling er ${num(full)} timer, og gjennomsnittlig daglig arbeidstid i 100 % stilling er ${num(daily)} timer. Arbeidstiden er variabel og i det vesentlige uforutsigbar, og fastsettes i arbeidsplan.`,
      `Average weekly working hours in a 100 % position are ${numEn(full)} hours, and average daily working hours in a 100 % position are ${numEn(daily)} hours. Working hours are variable and largely unpredictable, and are set in the work schedule.`);
    const nd = Number(c.shiftNoticeDays) || 0;
    p(`Referansetimer og referansedager: arbeid kan bli tilbudt alle dager i uken, mandag til søndag, innenfor restaurantens til enhver tid gjeldende åpningstider${bufNb}. Varslingsfrist for vakter: vakter varsles så tidlig som mulig${nd ? ` og som hovedregel senest ${nd} dager før` : ""}, jf. arbeidsmiljøloven § 10-3. Ved akutt fravær kan vakter tilbys med kortere varsel, og arbeidstaker kan da takke nei til vakten uten at dette får konsekvenser for arbeidsforholdet.`,
      `Reference hours and days: work may be offered on all days of the week, Monday to Sunday, within the restaurant's opening hours in force from time to time${bufEn}. Notice of shifts: shifts are notified as early as possible${nd ? ` and as a rule no later than ${nd} days in advance` : ""}, cf. the Working Environment Act section 10-3. In the event of sudden absence, shifts may be offered at shorter notice, and the employee may then decline the shift without consequences for the employment.`);
  } else {
    p(`Gjennomsnittlig ukentlig arbeidstid i ${num(pct)} % stilling er ${num(hours)} timer. Gjennomsnittlig ukentlig arbeidstid i 100 % stilling er ${num(full)} timer, og gjennomsnittlig daglig arbeidstid i 100 % stilling er ${num(daily)} timer.`,
      `Average weekly working hours in a ${numEn(pct)} % position are ${numEn(hours)} hours. Average weekly working hours in a 100 % position are ${numEn(full)} hours, and average daily working hours in a 100 % position are ${numEn(daily)} hours.`);
  }
  if (e.workPattern?.trim()) p(e.workPattern.trim(), e.workPattern.trim());
  p(`Arbeidstid vil følge restaurantens til enhver tid gjeldende åpningstider${bufNb}. Den daglige og ukentlige arbeidstiden vil variere og følger den til enhver tid gjeldende arbeidsplan, jf. arbeidsmiljøloven § 10-3. Overtid eller merarbeid skal ikke finne sted uten at det foreligger et særlig og tidsavgrenset behov, jf. arbeidsmiljøloven § 10-6 første ledd. Det er arbeidsgiver som vurderer om vilkår for overtid eller merarbeid er til stede. Arbeid ut over lovens grense for alminnelig arbeidstid er overtid, jf. arbeidsmiljøloven § 10-6 annet ledd, og godtgjøres med et tillegg på minst 40 prosent, jf. arbeidsmiljøloven § 10-6 ellevte ledd. Overtidsarbeid og merarbeid skal alltid være avklart med nærmeste leder.`,
    `Working hours will follow the restaurant's opening hours in force from time to time${bufEn}. Daily and weekly working hours will vary and follow the work schedule in force from time to time, cf. the Working Environment Act section 10-3. Overtime or additional work shall not take place unless there is a special and time-limited need, cf. section 10-6 (1). The employer assesses whether the conditions for overtime or additional work are met. Work beyond the statutory limit for ordinary working hours is overtime, cf. section 10-6 (2), and is paid with a supplement of at least 40 per cent, cf. section 10-6 (11). Overtime and additional work must always be agreed with the immediate manager.`);
  p(e.breaks?.trim() ? e.breaks.trim() : "Arbeidstaker skal ha minst én pause dersom den daglige arbeidstiden overstiger fem og en halv time. Pausene skal til sammen være minst en halv time hvis den daglige arbeidstiden er minst åtte timer. Pauser avtales med leder i henhold til arbeidsmiljøloven § 10-9.",
    e.breaks?.trim() ? e.breaks.trim() : "The employee shall have at least one break if daily working hours exceed five and a half hours. Breaks shall total at least half an hour if daily working hours are at least eight hours. Breaks are agreed with the manager in accordance with the Working Environment Act section 10-9.");
  if (e.agreements?.averaging) p("I sesong og i perioder med økt arbeidsbelastning er det skriftlig avtalt at arbeidstiden kan gjennomsnittsberegnes for en periode på inntil 52 uker av gangen, slik at den i gjennomsnitt ikke overstiger lovens grenser for alminnelig arbeidstid. Arbeidstiden kan da fordeles slik at man kan jobbe inntil 10 timer i løpet av 24 timer og 48 timer i løpet av sju dager. Grensen på 48 timer kan gjennomsnittsberegnes over en periode på åtte uker, men likevel slik at den alminnelige arbeidstiden ikke overstiger 50 timer i noen enkelt uke. Gjennomsnittsberegning er regulert i arbeidsmiljøloven § 10-5 første ledd.",
    "During the season and in periods of increased workload, it has been agreed in writing that working hours may be averaged over a period of up to 52 weeks at a time, so that on average they do not exceed the statutory limits for ordinary working hours. Working hours may then be arranged so that up to 10 hours may be worked in 24 hours and 48 hours in seven days. The 48-hour limit may be averaged over a period of eight weeks, provided that ordinary working hours do not exceed 50 hours in any single week. Averaging is governed by the Working Environment Act section 10-5 (1).");
  if (e.agreements?.sunday) p("Partene har skriftlig avtalt en arbeidstidsordning som i gjennomsnitt gir arbeidstaker fri annenhver søn- og helgedag over en periode på 26 uker, likevel slik at det ukentlige fridøgnet minst hver fjerde uke faller på en søn- eller helgedag, jf. arbeidsmiljøloven § 10-8 fjerde ledd.",
    "The parties have agreed in writing on a working time arrangement which on average gives the employee every other Sunday and public holiday off over a period of 26 weeks, provided that the weekly day off falls on a Sunday or public holiday at least every fourth week, cf. the Working Environment Act section 10-8 (4).");
  p(`Er den ansatte mellom 15 og 18 år, kan arbeidstiden ikke gjennomsnittsberegnes, og den ansatte kan jobbe maks åtte timer i døgnet og 40 timer i uken. Overtid eller jobb etter kl. 21.00 er ikke tillatt, og den ansatte skal ha minst 30 minutters pause når arbeidstiden overstiger fire og en halv time. For arbeidstakere som fortsatt har skoleplikt gjelder strengere grenser, blant annet ikke arbeid etter kl. 20.00, jf. arbeidsmiljøloven kapittel 11.${minor ? " Arbeidstaker er under 18 år ved tiltredelse, og disse reglene gjelder for arbeidsforholdet." : ""}`,
    `If the employee is between 15 and 18 years of age, working hours cannot be averaged, and the employee may work a maximum of eight hours per day and 40 hours per week. Overtime or work after 9:00 p.m. is not permitted, and the employee shall have a break of at least 30 minutes when working hours exceed four and a half hours. Stricter limits apply to employees who are still of compulsory school age, including no work after 8:00 p.m., cf. the Working Environment Act chapter 11.${minor ? " The employee is under 18 years of age at the start date, and these rules apply to the employment." : ""}`);

  // 9. Kompetanseutvikling (p)
  h("KOMPETANSEUTVIKLING", "COMPETENCE DEVELOPMENT");
  const sys = c.trainingSystems?.trim();
  p(`Den ansatte skal følge de til enhver tid gjeldende opplæringsplaner og gjennomføre opplæringsmoduler som ligger i ${sys || "bedriftens opplæringssystem"}. Se personalhåndboken for mer info.`,
    `The employee shall follow the training plans in force from time to time and complete the training modules in ${sys || "the company's training system"}. See the staff handbook for more information.`);
  if (e.training?.trim()) p(e.training.trim(), e.training.trim());

  // 10. Prøvetid (f)
  h("PRØVETID", "PROBATIONARY PERIOD");
  if (pm > 0) {
    p(`Prøvetid er satt til ${months(pm)[0]}.${temp ? " Ved midlertidig ansettelse kan prøvetiden ikke overstige halvparten av ansettelsesforholdets varighet, jf. arbeidsmiljøloven § 15-6 tredje ledd." : ""}`,
      `The probationary period is set at ${months(pm)[1]}.${temp ? " For temporary employment, the probationary period cannot exceed half the duration of the employment, cf. the Working Environment Act section 15-6 (3)." : ""}`);
    if (e.probationExtend) p("Dersom arbeidstaker har fravær i prøvetiden som ikke skyldes arbeidsgiver, kan prøvetiden bli forlenget med en periode som svarer til lengden av fraværet. Arbeidstaker skal i så fall få skriftlig orientering om forlengelsen innen prøvetidens utløp, jf. arbeidsmiljøloven § 15-6 fjerde ledd.",
      "If the employee is absent during the probationary period for reasons not attributable to the employer, the probationary period may be extended by a period corresponding to the length of the absence. The employee shall then be informed of the extension in writing before the probationary period expires, cf. the Working Environment Act section 15-6 (4).");
  } else if (temp) p("Det er ikke avtalt prøvetid for dette midlertidige ansettelsesforholdet. Ved midlertidig ansettelse kan prøvetid uansett ikke avtales for lengre tid enn halvparten av ansettelsesforholdets varighet, jf. arbeidsmiljøloven § 15-6 tredje ledd.",
    "No probationary period has been agreed for this temporary employment. For temporary employment, a probationary period can in any case not be agreed for longer than half the duration of the employment, cf. the Working Environment Act section 15-6 (3).");
  else p("Det er ikke avtalt prøvetid.", "No probationary period has been agreed.");

  // 11–13
  h("ARBEIDSREGLEMENT", "WORK REGULATIONS");
  p("Bedriftens til enhver tid gjeldende arbeidsreglement inngår som en del av denne avtale og er tilgjengelig i personalhåndboken. Arbeidstaker plikter å holde seg oppdatert på arbeidsreglementet som finnes i opplæringssystemet.",
    "The company's work regulations in force from time to time form part of this agreement and are available in the staff handbook. The employee is obliged to keep up to date with the work regulations found in the training system.");
  h("TAUSHETSERKLÆRING", "CONFIDENTIALITY");
  p("Arbeidstaker er forpliktet til å bevare absolutt taushet om alle forretningsanliggender som vedkommende får kjennskap til. Dette gjelder også for oppskrifter, menyer osv. Brudd på taushetsplikten er å betrakte som et grovt pliktbrudd og kan medføre avskjed. Brudd på taushetsplikten kan medføre erstatningsansvar og straffeansvar. Taushetsplikt gjelder også etter at arbeidsforholdet er opphørt.",
    "The employee is obliged to maintain absolute confidentiality about all business matters they become aware of. This also applies to recipes, menus etc. Breach of confidentiality is considered a serious breach of duty and may result in summary dismissal. Breach of confidentiality may result in liability for damages and criminal liability. The duty of confidentiality also applies after the employment has ended.");
  h("BIVERV OG KONKURRERENDE VIRKSOMHET", "SECONDARY EMPLOYMENT AND COMPETING ACTIVITIES");
  p(`Arbeidstakeren må ikke engasjere seg eller arbeide i konkurrerende forretningsvirksomhet. Dersom arbeidstaker ønsker å påta seg annet arbeid/tillitsverv som kan gå ut over arbeidet hos ${emp}, eller drive virksomhet som kan være i konflikt med ansettelsesforholdet, skal dette på forhånd drøftes med og godkjennes skriftlig av arbeidsgiver. Arbeidsgiver skal ikke nekte godkjenning uten saklig grunn.`,
    `The employee must not engage in or work for competing businesses. If the employee wishes to take on other work/positions of trust that may affect their work at ${emp}, or operate a business that may conflict with the employment, this must be discussed with and approved in writing by the employer in advance. The employer shall not refuse approval without objective grounds.`);

  // 14. Personopplysninger og diverse (n – tariffavtale)
  h("PERSONOPPLYSNINGER OG DIVERSE", "PERSONAL DATA AND MISCELLANEOUS");
  p("Arbeidstaker plikter å gjennomgå de kurs/opplæring som er nødvendig for å kunne gjennomføre sitt arbeid. Arbeidstaker plikter å lese og forstå brann- og HMS-håndbøkene. Arbeidstaker har mottatt kopi av stillingsinstruks i tillegg til arbeidskontrakt.",
    "The employee is obliged to complete the courses/training necessary to perform their work. The employee is obliged to read and understand the fire and HSE handbooks. The employee has received a copy of the job instructions in addition to the employment contract.");
  p("Arbeidsgiver behandler personopplysninger om arbeidstaker i henhold til personopplysningsloven og GDPR. Personopplysninger kan lagres i opptil 48 måneder etter endt arbeidsforhold i den grad det er nødvendig for å oppfylle arbeidsgivers rettslige forpliktelser, herunder regnskapslovgivning, skattelovgivning og arbeidsmiljølovgivning. Arbeidstaker har rett til innsyn, retting og sletting av personopplysninger i henhold til gjeldende lovgivning.",
    "The employer processes personal data about the employee in accordance with the Personal Data Act and the GDPR. Personal data may be stored for up to 48 months after the end of employment to the extent necessary to fulfil the employer's legal obligations, including accounting, tax and working environment legislation. The employee has the right of access, rectification and erasure of personal data in accordance with applicable legislation.");
  p(tariff ? `Arbeidsforholdet er regulert av følgende tariffavtale: ${tariff}.` : "Arbeidsforholdet er ikke regulert av tariffavtale.",
    tariff ? `The employment is governed by the following collective agreement: ${tariff}.` : "The employment is not governed by a collective agreement.");
  p("Denne avtalen erstatter alle tidligere avtaler mellom partene vedrørende ansettelsesforhold hos arbeidsgiveren. Endringer i arbeidsforholdet tas inn i avtalen snarest mulig og senest den dagen endringen trer i kraft, jf. arbeidsmiljøloven § 14-8.",
    "This agreement replaces all previous agreements between the parties regarding employment with the employer. Changes in the employment are included in the agreement as soon as possible and no later than the day the change takes effect, cf. the Working Environment Act section 14-8.");
  p("Avtalen signeres digitalt av begge parter, eventuelt i to eksemplarer, ett til hver av partene.", "The agreement is signed digitally by both parties, or in two copies, one for each party.");
  B.push({ sign: true });
  // Hold tall og prosenttegn / paragraftegn sammen på linjen («10,2 %», «§ 15-3»)
  const nb = (x: string) => x.replace(/(\d) %/g, "$1\u00a0%").replace(/§ (\d)/g, "§\u00a0$1").replace(/§§ /g, "§§\u00a0");
  for (const b of B) { if ("p" in b) b.p = [nb(b.p[0]), nb(b.p[1])]; if ("ul" in b) b.ul = b.ul.map((x) => [nb(x[0]), nb(x[1])] as Pair); }
  return { title: temp ? ["Midlertidig arbeidsavtale", "Temporary employment contract"] : ["Standard fast arbeidsavtale", "Standard permanent employment contract"], blocks: B };
}

const NOTICE: Pair = [
  "VIKTIG: Dette engelske sammendraget er kun for informasjonsformål. Ved enhver tvist eller uoverensstemmelse mellom den norske teksten og dette engelske sammendraget, skal den norske versjonen gjelde og være juridisk bindende.",
  "IMPORTANT: This English summary is provided for information purposes only. In case of any dispute or discrepancy between the Norwegian text and this English summary, the Norwegian version shall prevail and be legally binding.",
];
const SUMMARY_HEAD = "ENGLISH SUMMARY / ENGELSK SAMMENDRAG";

export type Logo = { dataUrl: string; png: Buffer; w: number; h: number } | null;
const escH = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Utskriftsside med samme oppsett som Word-malen: logo, sentrert tittel, partstabeller, punktene og signaturfeltet */
export function contractHtml(e: Employee, s: HrSettings, lang: Lang, logo: Logo = null, opts: { bar?: boolean } = {}) {
  const { title, blocks } = contractBlocks(e, s);
  return blocksHtml(title, blocks, e, s, lang, logo, { bar: opts.bar });
}

/** Utskriftsside fra blokker (arbeidsavtalen og søndagsavtalen). bar=false: uten «Skriv ut»-knapp (til PDF for signering). */
export function blocksHtml(title: Pair, blocks: Block[], e: Employee, s: HrSettings, lang: Lang, logo: Logo = null, opts: { bar?: boolean; subtitle?: string; esign?: boolean } = {}) {
  const L = lang === "en" ? 1 : 0;
  const render = (k: 0 | 1, withSign: boolean) => blocks.map((b) => {
    if ("h" in b) return `<h2>${escH(b.h[k])}</h2>`;
    if ("sub" in b) return `<h3>${escH(b.sub[k])}</h3>`;
    if ("p" in b) return `<p>${escH(b.p[k])}</p>`;
    if ("ul" in b) return `<ul>${b.ul.map((x) => `<li>${escH(x[k])}</li>`).join("")}</ul>`;
    if ("parts" in b) return `<table class="parts">${b.parts.map(([a, z]) => `<tr><th>${escH(a.l[k])}:</th><td>${escH(a.v)}</td><td>${z ? `${escH(z.l[k])}: ${escH(z.v)}` : ""}</td></tr>`).join("")}</table>`;
    if (!withSign) return "";
    if (opts.esign) return `<div class="sign"><p>${k ? `Signed electronically with BankID by ${escH(s.employer.name)} and ${escH(e.name)}. The signatures, with name and time, are sealed in this document.` : `Signeres elektronisk med BankID av ${escH(s.employer.name)} og ${escH(e.name)}. Signaturene, med navn og tidspunkt, forsegles i dokumentet.`}</p></div>`;
    return `<div class="sign"><p>${k ? "Place and date" : "Sted og dato"}: ______________________</p><div class="line"></div><p class="b">${k ? "For" : "For"} ${escH(s.employer.name)}${s.employer.signer ? ` – ${escH(s.employer.signer)}` : ""}</p><div class="line"></div><p class="b">${escH(e.name)} (${k ? "employee" : "arbeidstaker"})</p></div>`;
  }).join("\n");
  const main = render(L as 0 | 1, true);
  const summary = lang === "both" ? `<div class="pb"></div><h2>${SUMMARY_HEAD}</h2><p class="b">${escH(NOTICE[1])}</p><p class="b">${escH(NOTICE[0])}</p><h1 class="small">${escH(title[1].toUpperCase())}</h1>${render(1, false)}` : "";
  const t = title[L];
  return `<!DOCTYPE html><html lang="${lang === "en" ? "en" : "nb"}"><head><meta charset="utf-8"><title>${escH(t)} – ${escH(e.name)}</title><meta name="robots" content="noindex">
<style>
@page{size:A4;margin:17.6mm 21.2mm}
*{box-sizing:border-box}body{font:11pt/1.3 Calibri,Carlito,"Segoe UI",Arial,sans-serif;color:#000;margin:0;background:#f3f2ef}
.page{max-width:210mm;margin:16px auto;background:#fff;padding:17.6mm 21.2mm;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.logo{text-align:center;margin:0 0 4px}.logo img{width:29mm;height:auto}
h1{font-size:15pt;text-align:center;margin:3px 0 15px}h1.small{font-size:12pt;margin-top:14px}
h2{font-size:11pt;margin:13px 0 5px;break-after:avoid}h3{font-size:11pt;margin:13px 0 5px;break-after:avoid}
p{margin:6px 0}.b{font-weight:700}ul{margin:4px 0 6px;padding-left:22px}li{margin:2px 0}
table.parts{border-collapse:collapse;width:100%;font-size:10pt;margin:0 0 4px}table.parts th,table.parts td{border:1px solid #000;padding:3px 5px;text-align:left;vertical-align:top}
table.parts th{width:24%}table.parts td{width:38%}
.sign{margin-top:20px;break-inside:avoid}.sign p{margin:0 0 10px}.line{border-bottom:1px solid #000;width:85mm;height:26px;margin-bottom:4px}
.pb{break-before:page;height:0}
.bar{max-width:210mm;margin:12px auto 0;display:flex;gap:8px;justify-content:flex-end}.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #141A18;background:#141A18;color:#fff;cursor:pointer}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;padding:0;max-width:none}.bar{display:none}}
</style></head><body>
${opts.bar === false ? "" : `<div class="bar"><button onclick="window.print()">${lang === "en" ? "Print / save as PDF" : "Skriv ut / lagre som PDF"}</button></div>`}
<div class="page">${logo ? `<div class="logo"><img src="${escH(logo.dataUrl)}" alt=""></div>` : ""}<h1${opts.subtitle ? ' style="margin-bottom:4px"' : ""}>${escH(t)}</h1>${opts.subtitle ? `<p style="text-align:center;font-size:10pt;margin:0 0 15px">${escH(opts.subtitle)}</p>` : ""}
${main}
${summary}</div></body></html>`;
}

// ── Word (.docx) ──────────────────────────────────────────────────────────────
const escX = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const run = (t: string, o: { b?: boolean; sz?: number } = {}) =>
  `<w:r><w:rPr>${o.b ? "<w:b/><w:bCs/>" : ""}${o.sz ? `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>` : ""}</w:rPr><w:t xml:space="preserve">${escX(t)}</w:t></w:r>`;
const para = (runs: string, o: { after?: number; before?: number; keep?: boolean; center?: boolean; num?: boolean; pageBreak?: boolean } = {}) =>
  `<w:p><w:pPr>${o.keep ? "<w:keepNext/>" : ""}${o.pageBreak ? "<w:pageBreakBefore/>" : ""}${o.num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>` : ""}<w:spacing w:before="${o.before ?? 120}" w:after="${o.after ?? 120}"/>${o.center ? `<w:jc w:val="center"/>` : ""}</w:pPr>${runs}</w:p>`;
const cellMar = `<w:tcMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar>`;
const tc = (w: number, inner: string) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${cellMar}</w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${inner}</w:p></w:tc>`;
const B4 = `w:val="single" w:sz="4" w:space="0" w:color="000000"`;

function docxBody(blocks: Block[], k: 0 | 1, s: HrSettings, e: Employee, withSign: boolean) {
  const xml: string[] = [];
  for (const b of blocks) {
    if ("h" in b) xml.push(para(run(b.h[k], { b: true }), { before: 260, after: 100, keep: true }));
    else if ("sub" in b) xml.push(para(run(b.sub[k], { b: true }), { before: 260, after: 100, keep: true }));
    else if ("p" in b) xml.push(para(run(b.p[k])));
    else if ("ul" in b) b.ul.forEach((x) => xml.push(para(run(x[k]), { before: 40, after: 40, num: true })));
    else if ("parts" in b) {
      const rows = b.parts.map(([a, z]) => `<w:tr>${tc(2200, run(`${a.l[k]}:`, { b: true, sz: 20 }))}${tc(3465, run(a.v || "", { sz: 20 }))}${tc(3535, z ? run(`${z.l[k]}: ${z.v || ""}`, { sz: 20 }) : "")}</w:tr>`).join("");
      xml.push(`<w:tbl><w:tblPr><w:tblW w:w="9200" w:type="dxa"/><w:tblBorders><w:top ${B4}/><w:left ${B4}/><w:bottom ${B4}/><w:right ${B4}/><w:insideH ${B4}/><w:insideV ${B4}/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="10" w:type="dxa"/><w:right w:w="10" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="2200"/><w:gridCol w:w="3465"/><w:gridCol w:w="3535"/></w:tblGrid>${rows}</w:tbl>`);
    } else if (withSign) {
      const line = "_______________________________________";
      xml.push(para(run(`${k ? "Place and date" : "Sted og dato"}: ______________________`), { before: 400, after: 200 }));
      xml.push(para(run(line), { before: 400, after: 0 }));
      xml.push(para(run(`For ${s.employer.name}${s.employer.signer ? ` – ${s.employer.signer}` : ""}`, { b: true }), { before: 0, after: 300 }));
      xml.push(para(run(line), { before: 400, after: 0 }));
      xml.push(para(run(`${e.name} (${k ? "employee" : "arbeidstaker"})`, { b: true }), { before: 0, after: 300 }));
    }
  }
  return xml.join("");
}

export async function contractDocx(e: Employee, s: HrSettings, lang: Lang, logo: Logo = null): Promise<Buffer> {
  const { title, blocks } = contractBlocks(e, s);
  return blocksDocx(title, blocks, e, s, lang, logo);
}

/** Word-dokument fra blokker (brukes av arbeidsavtalen og søndagsavtalen) */
export async function blocksDocx(title: Pair, blocks: Block[], e: Employee, s: HrSettings, lang: Lang, logo: Logo = null, subtitle?: string): Promise<Buffer> {
  const L = (lang === "en" ? 1 : 0) as 0 | 1;
  const xml: string[] = [];
  if (logo) {
    const cx = 1107196, cy = Math.round((cx * logo.h) / logo.w); // samme bredde som i malen (2,9 cm)
    xml.push(`<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
  }
  xml.push(para(run(title[L], { b: true, sz: 30 }), { before: 100, after: subtitle ? 60 : 300, center: true }));
  if (subtitle) xml.push(para(run(subtitle, { sz: 20 }), { before: 0, after: 300, center: true }));
  xml.push(docxBody(blocks, L, s, e, true));
  if (lang === "both") {
    xml.push(para(run(SUMMARY_HEAD, { b: true }), { before: 0, after: 100, pageBreak: true }));
    xml.push(para(run(NOTICE[1], { b: true })));
    xml.push(para(run(NOTICE[0], { b: true })));
    xml.push(para(run(title[1].toUpperCase(), { b: true }), { before: 260, after: 100 }));
    xml.push(docxBody(blocks, 1, s, e, false));
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${xml.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1200" w:bottom="1000" w:left="1200" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${lang === "en" ? "en-GB" : "nb-NO"}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${logo ? `<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>` : ""}</Relationships>`);
  zip.file("word/document.xml", doc);
  zip.file("word/styles.xml", styles);
  zip.file("word/numbering.xml", numbering);
  if (logo) zip.file("word/media/logo.png", logo.png);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
