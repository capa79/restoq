// Avtale om søndagsarbeid (aml. § 10-8 fjerde ledd tredje punktum): skriftlig avtale med den enkelte arbeidstaker om
// en arbeidstidsordning som i gjennomsnitt gir fri annenhver søn- og helgedag over 26 uker, likevel slik at det ukentlige
// fridøgnet minst hver fjerde uke faller på en søn- eller helgedag – dvs. inntil tre søndager på rad.
// Teksten følger avtalen About Contrasts har brukt tidligere. Fødselsnummer lagres aldri i Restoq og fylles inn for hånd.
import type { Block, Pair } from "./contract";
import type { Employee, HrSettings } from "./types";

export type SundayOpts = {
  /** Begrunnelse (punkt 2). Må stemme med virkeligheten – avtalen skal være frivillig for arbeidstakeren. */
  reason?: string;
  /** Ta med linjen om allmenngjøringsforskriften for overnattings-, serverings- og cateringvirksomheter */
  allmenngjort?: boolean;
};

export const SUNDAY_REASON = "Avtalen inngås etter ønske og initiativ fra arbeidstaker, og partene er enige om at ordningen er forsvarlig og ivaretar arbeidstakers behov for hvile og fritid.";

const one = (nb: string): Pair => [nb, nb];

export function sundayBlocks(e: Employee, s: HrSettings, o: SundayOpts = {}): { title: Pair; subtitle: string; blocks: Block[] } {
  const B: Block[] = [];
  const h = (t: string) => B.push({ h: one(t) });
  const sub = (t: string) => B.push({ sub: one(t) });
  const p = (t: string) => B.push({ p: one(t) });
  const ul = (l: string[]) => B.push({ ul: l.map(one) });
  const emp = s.employer;
  const blank = "_______________________________";

  h("1. Partene i avtalen");
  sub("Arbeidsgiver:");
  p(`${emp.name}${emp.orgnr ? `, org.nr. ${emp.orgnr.replace(/^(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3")}` : ""}`);
  if (emp.address) p(`Forretningsadresse: ${emp.address}`);
  if (emp.workplace && emp.workplace !== emp.address) p(`Driftssted: ${emp.workplace}`);
  sub("Arbeidstaker:");
  p(`Navn: ${e.name}`);
  p(`Fødselsnummer/D-nummer: ${blank}`);
  p(`Adresse: ${e.address || blank}`);

  h("2. Bakgrunn og formål");
  p("Hovedregelen i arbeidsmiljøloven § 10-8 fjerde ledd er at arbeidstaker som har utført søn- og helgedagsarbeid, skal ha arbeidsfri følgende søn- og helgedagsdøgn. Det vil si at arbeidstaker som hovedregel skal ha fri annenhver søndag.");
  p("Etter § 10-8 fjerde ledd tredje punktum kan arbeidsgiver og arbeidstaker likevel skriftlig avtale en arbeidstidsordning som i gjennomsnitt gir arbeidstaker arbeidsfri annenhver søn- og helgedag over en periode på 26 uker, likevel slik at det ukentlige fridøgn minst hver fjerde uke faller på en søn- eller helgedag.");
  p(`Begrunnelse for at denne avtalen inngås: ${(o.reason || SUNDAY_REASON).trim()}`);

  h("3. Avtalens innhold");
  p("Partene avtaler følgende arbeidstidsordning for søn- og helgedagsarbeid:");
  ul([
    "Arbeidstaker kan settes opp til å arbeide inntil tre (3) søndager på rad.",
    "I løpet av en periode på 26 uker skal arbeidstaker i gjennomsnitt ha arbeidsfri annenhver søn- og helgedag.",
    "Det ukentlige fridøgn skal minst hver fjerde uke falle på en søn- eller helgedag.",
    "Etter tre påfølgende søndager med arbeid skal arbeidstaker ha minst påfølgende søndag arbeidsfri, slik at gjennomsnittskravet om fri annenhver søndag over 26 uker oppfylles.",
    "Øvrige bestemmelser i arbeidsmiljøloven kapittel 10 om daglig og ukentlig arbeidsfri, pauser, alminnelig arbeidstid og overtid gjelder uavkortet.",
  ]);

  h("4. Øvrige arbeidstidsbestemmelser");
  p("Avtalen om søndagsarbeid endrer ikke arbeidstakers øvrige rettigheter etter arbeidsavtalen, tariffavtaler eller arbeidsmiljøloven, herunder:");
  const rights = [
    "Krav om minst 11 timer sammenhengende arbeidsfri i løpet av 24 timer (§ 10-8 første ledd).",
    "Krav om sammenhengende arbeidsfri periode på 35 timer i løpet av sju dager (§ 10-8 andre ledd).",
    "Krav til pauser etter § 10-9.",
    "Tillegg for overtidsarbeid på minst 40 % etter § 10-6 ellevte ledd.",
  ];
  if (s.tariffBound && s.tariffName) rights.push(`Lønns- og arbeidsvilkår etter tariffavtalen (${s.tariffName}).`);
  if (o.allmenngjort) rights.push("Lønns- og arbeidsvilkår etter forskrift om delvis allmenngjøring av tariffavtale for overnattings-, serverings- og cateringvirksomheter, så langt den gjelder for arbeidsforholdet.");
  ul(rights);

  h("5. Varighet og oppsigelse av avtalen");
  p("Avtalen trer i kraft fra signeringsdato og løper inntil videre. Begge parter kan si opp avtalen skriftlig med én (1) måneds varsel. Ved opphør av avtalen følger arbeidstid for søn- og helgedager hovedregelen i arbeidsmiljøloven § 10-8 fjerde ledd.");
  p("Avtalen opphører automatisk dersom arbeidsforholdet avsluttes, eller dersom lovverket endres på en måte som gjør avtalen ugyldig.");

  h("6. Eksemplarer");
  p("Avtalen er utferdiget i to (2) eksemplarer – ett til hver av partene.");

  h("7. Signaturer");
  B.push({ sign: true });
  // Hold tall og prosenttegn / paragraftegn sammen på linjen
  const nb = (x: string) => x.replace(/(\d) %/g, "$1 %").replace(/§ (\d)/g, "§ $1");
  for (const b of B) { if ("p" in b) b.p = [nb(b.p[0]), nb(b.p[1])]; if ("ul" in b) b.ul = b.ul.map((x) => [nb(x[0]), nb(x[1])] as Pair); }
  return { title: one("AVTALE OM SØNDAGSARBEID"), subtitle: "Inntil tre søndager på rad – jf. arbeidsmiljøloven § 10-8 fjerde ledd", blocks: B };
}
