// Grupper i resultatregnskapet (P/L) for en restaurant eller bar, etter kontogruppene i Norsk Standard kontoplan (NS 4102):
// klasse 3 salgs- og driftsinntekt, 4 varekostnad, 5 lønnskostnad, 6 og 7 annen driftskostnad (60 av- og nedskrivning),
// 8 finansposter og skattekostnad. Mange regnskapsførere tilpasser kontoplanen, så kontonummeret er bare et utgangspunkt –
// gruppen kan endres per konto i appen.

export type GroupId =
  | "salg" | "annen_inntekt"
  | "varekost"
  | "lonn"
  | "avskrivning"
  | "frakt" | "energi" | "lokaler" | "leie_utstyr" | "inventar" | "vedlikehold" | "tjenester" | "kontor"
  | "transport" | "salgskost" | "forsikring" | "lisens" | "annen_drift" | "tap"
  | "finansinntekt" | "finanskostnad" | "skatt";

export type Group = {
  id: GroupId;
  name: string;
  /** inc = inntekt (øker resultatet), cost = kostnad */
  kind: "inc" | "cost";
  /** Hvor i oppstillingen gruppen hører hjemme */
  section: "drift_inntekt" | "varekost" | "lonn" | "annen_drift" | "avskrivning" | "finans" | "skatt";
  /** Kontonummer fra og med – til og med (NS 4102) */
  ranges: [number, number][];
  /** Fast forklaring: hva som normalt føres her. Vises sammen med Claude sin forklaring av tallene. */
  about: string;
};

export const GROUPS: Group[] = [
  { id: "salg", name: "Salgsinntekter", kind: "inc", section: "drift_inntekt", ranges: [[3000, 3399]],
    about: "Salg av mat og drikke eks. merverdiavgift (kontogruppe 30–33). Salg med 25 % mva (servering, alkohol) og 15 % mva (matvarer, f.eks. take away) føres ofte på hver sin konto. Rabatter og kreditnotaer trekkes fra her." },
  { id: "annen_inntekt", name: "Andre driftsinntekter", kind: "inc", section: "drift_inntekt", ranges: [[3400, 3999]],
    about: "Inntekter som ikke er vanlig salg (kontogruppe 34–39): offentlige tilskudd og refusjoner, leieinntekter (f.eks. utleie av lokalet), provisjoner, gevinst ved salg av utstyr og annen driftsrelatert inntekt." },
  { id: "varekost", name: "Varekostnad", kind: "cost", section: "varekost", ranges: [[4000, 4999]],
    about: "Innkjøp av mat og drikke som selges (kontoklasse 4), inkludert frakt og toll på innkjøp. Endring i varebeholdning (ofte konto 4990) justerer for varer som er kjøpt, men ikke brukt: øker lageret, blir varekostnaden lavere, og omvendt. Uten jevnlig varetelling og føring av beholdningsendring blir varekostnaden per måned misvisende. Personalmat og representasjon hører hjemme som egne poster (uttak/personalkostnad), ikke i varekostnaden." },
  { id: "lonn", name: "Lønnskostnader", kind: "cost", section: "lonn", ranges: [[5000, 5999]],
    about: "Lønn, ekstrahjelp, overtid og feriepenger (feriepenger er minst 10,2 % av feriepengegrunnlaget etter ferieloven, 12 % ved fem ukers ferie etter avtale), arbeidsgiveravgift (14,1 % i sone I i 2026, lavere i andre soner) av lønn og feriepenger, pensjon (obligatorisk tjenestepensjon er minst 2 % av lønn opp til 12 G), yrkesskadeforsikring og andre personalkostnader (kontogruppe 50–59). Refusjon av sykepenger og foreldrepenger fra NAV føres som fradrag (kontogruppe 58) og gjør at lønnskostnaden kan svinge. Tips er de ansattes penger og ikke en lønnskostnad: Restoq trekker ut tips som er utbetalt via lønn (lønnsart 2030), mens arbeidsgiveravgiften av tipsen er med." },
  { id: "avskrivning", name: "Av- og nedskrivninger", kind: "cost", section: "avskrivning", ranges: [[6000, 6099]],
    about: "Kostnaden for kjøkkenutstyr, inventar, påkostninger på lokalet o.l. som er aktivert i balansen og fordeles over brukstiden (kontogruppe 60). Ingen utbetaling i perioden – pengene gikk ut da utstyret ble kjøpt. Derfor ser man ofte på resultatet før avskrivninger (EBITDA) i tillegg." },
  { id: "frakt", name: "Frakt og transport ved salg", kind: "cost", section: "annen_drift", ranges: [[6100, 6199]],
    about: "Frakt og transport knyttet til salg (kontogruppe 61), f.eks. utkjøring eller budtjenester. Frakt på innkjøp av varer hører normalt til varekostnaden." },
  { id: "energi", name: "Energi og brensel (produksjon)", kind: "cost", section: "annen_drift", ranges: [[6200, 6299]],
    about: "Energi, brensel og vann knyttet til produksjonen (kontogruppe 62). Mange restauranter fører i stedet strøm og varme sammen med lokalkostnadene." },
  { id: "lokaler", name: "Kostnader lokaler", kind: "cost", section: "annen_drift", ranges: [[6300, 6399]],
    about: "Husleie, felleskostnader, strøm og varme, renovasjon, renhold og vakthold for lokalet (kontogruppe 63). Husleien er ofte avtalt med indeksregulering eller som andel av omsetningen – sjekk leiekontrakten hvis tallet endrer seg." },
  { id: "leie_utstyr", name: "Leie av maskiner og inventar", kind: "cost", section: "annen_drift", ranges: [[6400, 6499]],
    about: "Leie og leasing av kjøkkenmaskiner, kassasystem, kaffemaskin, ismaskin, inventar o.l. (kontogruppe 64)." },
  { id: "inventar", name: "Inventar og driftsmateriell", kind: "cost", section: "annen_drift", ranges: [[6500, 6599]],
    about: "Utstyr, servise, glass, bestikk og driftsmateriell som ikke aktiveres (kontogruppe 65), f.eks. emballasje til take away, engangsartikler og rengjøringsmidler. Store engangskjøp kan gi topper enkelte måneder." },
  { id: "vedlikehold", name: "Reparasjon og vedlikehold", kind: "cost", section: "annen_drift", ranges: [[6600, 6699]],
    about: "Reparasjon og vedlikehold av lokaler, maskiner og utstyr (kontogruppe 66), f.eks. service på kjølerom, oppvaskmaskin og ventilasjon." },
  { id: "tjenester", name: "Fremmede tjenester", kind: "cost", section: "annen_drift", ranges: [[6700, 6799]],
    about: "Kjøpte tjenester (kontogruppe 67): regnskap, revisjon, juridisk bistand, rådgivning, IT-tjenester, innleid personell og vikarbyrå." },
  { id: "kontor", name: "Kontor, telefon og IT", kind: "cost", section: "annen_drift", ranges: [[6800, 6999]],
    about: "Kontorrekvisita, programvareabonnementer som føres som kontorkostnad, trykksaker, telefon, internett og porto (kontogruppe 68–69)." },
  { id: "transport", name: "Transport og reise", kind: "cost", section: "annen_drift", ranges: [[7000, 7299]],
    about: "Bil og andre transportmidler, reiser, diett og bilgodtgjørelse (kontogruppe 70–71), samt provisjonskostnader (72)." },
  { id: "salgskost", name: "Markedsføring og representasjon", kind: "cost", section: "annen_drift", ranges: [[7300, 7499]],
    about: "Reklame, annonser, sosiale medier, nettside, representasjon (kontogruppe 73) samt kontingenter og gaver (74). Merk at representasjon har egne regler for fradrag og merverdiavgift." },
  { id: "forsikring", name: "Forsikring", kind: "cost", section: "annen_drift", ranges: [[7500, 7599]],
    about: "Forsikringspremier for lokale, inventar, avbrudd og ansvar, samt garanti- og servicekostnader (kontogruppe 75). Yrkesskadeforsikring for ansatte føres normalt under lønnskostnader." },
  { id: "lisens", name: "Lisenser og rettigheter", kind: "cost", section: "annen_drift", ranges: [[7600, 7699]],
    about: "Lisens- og rettighetskostnader (kontogruppe 76), f.eks. musikkrettigheter (TONO/GRAMO), skjenkebevillingsgebyr eller franchiseavgift, avhengig av hvordan regnskapsføreren har satt opp kontoplanen." },
  { id: "annen_drift", name: "Annen driftskostnad", kind: "cost", section: "annen_drift", ranges: [[7700, 7799]],
    about: "Andre kostnader (kontogruppe 77), ofte bank- og kortgebyrer (terminal- og transaksjonsgebyrer), gebyrer til leverandører av bestillings- og leveringstjenester, styrehonorar og diverse. Kortgebyrer følger omsetningen og kan forhandles." },
  { id: "tap", name: "Tap og lignende", kind: "cost", section: "annen_drift", ranges: [[7800, 7999]],
    about: "Tap på fordringer, tap ved salg av driftsmidler o.l. (kontogruppe 78–79)." },
  { id: "finansinntekt", name: "Finansinntekter", kind: "inc", section: "finans", ranges: [[8000, 8099]],
    about: "Renteinntekter, utbytte og andre finansinntekter (kontogruppe 80)." },
  { id: "finanskostnad", name: "Finanskostnader", kind: "cost", section: "finans", ranges: [[8100, 8299]],
    about: "Rentekostnader på lån og kassekreditt, morarenter og gebyrer på finansiering, og andre finanskostnader (kontogruppe 81)." },
  { id: "skatt", name: "Skattekostnad og andre poster", kind: "cost", section: "skatt", ranges: [[8300, 8799]],
    about: "Skattekostnad på resultatet (kontogruppe 83): betalbar skatt (22 % av alminnelig inntekt for aksjeselskaper) og endring i utsatt skatt. Skattekostnaden settes ofte bare ved årsoppgjøret, så månedstall mangler den normalt." },
];

export const GROUP_BY_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g])) as Record<GroupId, Group>;
export const GROUP_IDS = GROUPS.map((g) => g.id);
export const isGroupId = (s: unknown): s is GroupId => typeof s === "string" && (GROUP_IDS as string[]).includes(s);

/** Gruppe ut fra kontonummer (NS 4102). null for balansekontoer, resultatdisponering (88–89) og ukjente nummer. */
export function groupForAccount(account: string | null | undefined): GroupId | null {
  const m = String(account ?? "").match(/^\s*(\d{4})/);
  if (!m) return null;
  const n = Number(m[1]);
  for (const g of GROUPS) if (g.ranges.some(([a, b]) => n >= a && n <= b)) return g.id;
  return null;
}

/** Summer og nøkkeltall i oppstillingen. Forklaringen viser formelen, så det er tydelig hva som ligger bak tallet. */
export const TOTALS = {
  driftsinntekter: { name: "Sum driftsinntekter", formula: "Salgsinntekter + andre driftsinntekter" },
  bruttofortjeneste: { name: "Bruttofortjeneste", formula: "Salgsinntekter − varekostnad (andre driftsinntekter holdes utenfor)" },
  annen_drift: { name: "Sum andre driftskostnader", formula: "Kontogruppe 61–79 (alt i klasse 6 og 7 unntatt av- og nedskrivninger)" },
  driftskostnader: { name: "Sum driftskostnader", formula: "Varekostnad + lønnskostnader + andre driftskostnader + av- og nedskrivninger" },
  ebitda: { name: "Resultat før avskrivninger (EBITDA)", formula: "Driftsresultat + av- og nedskrivninger" },
  driftsresultat: { name: "Driftsresultat", formula: "Sum driftsinntekter − sum driftskostnader" },
  netto_finans: { name: "Netto finansposter", formula: "Finansinntekter − finanskostnader" },
  resultat_for_skatt: { name: "Resultat før skatt", formula: "Driftsresultat + netto finansposter" },
  resultat: { name: "Resultat", formula: "Resultat før skatt − skattekostnad" },
} as const;
export type TotalId = keyof typeof TOTALS;

export const KPIS = {
  varekost_pst: { name: "Varekostnad i % av salg", formula: "Varekostnad ÷ salgsinntekter", about: "Hvor mye av hver krone i salg som går til varene. Påvirkes av meny og priser, innkjøpspriser, svinn, personalmat som ikke er trukket ut, og om varebeholdningen er telt og ført ved periodeslutt." },
  varekost_mat_pst: { name: "Varekost mat i % av matsalg", formula: "Varekostnad mat ÷ salg mat", about: "Vises bare når minst 90 % av både salget og varekostnaden er delt i mat og drikke (kan settes per konto)." },
  varekost_drikke_pst: { name: "Varekost drikke i % av drikkesalg", formula: "Varekostnad drikke ÷ salg drikke", about: "Vises bare når minst 90 % av både salget og varekostnaden er delt i mat og drikke (kan settes per konto)." },
  lonn_pst: { name: "Lønnskostnader i % av salg", formula: "Lønnskostnader (inkl. feriepenger, arbeidsgiveravgift og pensjon) ÷ salgsinntekter", about: "Hvor mye av salget som går til personalet. Sammenlign med vaktplanen (Planday) for samme periode." },
  prime_pst: { name: "Prime cost i % av salg", formula: "(Varekostnad + lønnskostnader) ÷ salgsinntekter", about: "De to største og mest styrbare kostnadene samlet. Brukes mye i restaurantbransjen som styringstall." },
  lokaler_pst: { name: "Lokaler i % av salg", formula: "Kostnader lokaler ÷ salgsinntekter", about: "Husleie og andre lokalkostnader sett mot salget. Er mest fast, så andelen faller når salget øker." },
  ebitda_pst: { name: "EBITDA-margin", formula: "Resultat før avskrivninger ÷ sum driftsinntekter", about: "Hvor mye som blir igjen av driften før avskrivninger, renter og skatt." },
  drift_pst: { name: "Driftsmargin", formula: "Driftsresultat ÷ sum driftsinntekter", about: "Hvor mye som blir igjen av driften etter alle driftskostnader." },
} as const;
export type KpiId = keyof typeof KPIS;
