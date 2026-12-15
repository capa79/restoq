// Personal (HR): typer for ansattregister, innstillinger og funn fra kontrollen.
// Alt lagres i docs (col «hr»): «settings», «emp:<id>» og «run:<id>». Col «hr» holdes utenfor /api/data og nullstilling,
// og API-ene under /api/hr er bare for kundens administrator (rolle owner).

export type SickLeave = {
  id: string;
  /** Første fraværsdag (YYYY-MM-DD) */
  from: string;
  /** Siste fraværsdag, eller null hvis fraværet pågår */
  to: string | null;
  /** Sykmeldingsgrad i prosent (100 = helt borte) */
  grade: number;
  kind: "egenmelding" | "sykmelding";
  /** Oppfølgingsplan utarbeidet (dato) – aml. § 4-6 (3) */
  planAt?: string | null;
  /** Oppfølgingsplan sendt til sykmelder (dato) */
  planSentAt?: string | null;
  /** Dialogmøte 1 holdt (dato) – aml. § 4-6 (4) */
  dialog1At?: string | null;
  /** Dialogmøte 2 i regi av NAV holdt (dato) */
  dialog2At?: string | null;
  /** Oppdatert oppfølgingsplan sendt til NAV før dialogmøte 2 (dato) */
  planNavAt?: string | null;
  /** Oppfølgingsplan / dialogmøte 1 vurdert som åpenbart unødvendig (loven åpner for det) */
  planNotNeeded?: boolean;
  dialog1NotNeeded?: boolean;
  /** Kort internt notat. Ikke diagnose eller helseopplysninger. */
  note?: string;
};

export type Appraisal = { id: string; date: string; note?: string };

export type Employee = {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  /** Fødselsdato (YYYY-MM-DD) – brukes til reglene for arbeidstakere under 18 år (aml. kap. 11) */
  birthDate?: string;
  status: "aktiv" | "sluttet";
  /** Stilling / tittel */
  position?: string;
  /** Beskrivelse av arbeidet (aml. § 14-6 (1) c) */
  description?: string;
  department?: string;
  /** Arbeidssted (adresse) – tom = arbeidsgiverens arbeidssted fra innstillingene */
  workplace?: string;
  manager?: string;
  startDate?: string;
  endDate?: string;
  employment: "fast" | "midlertidig";
  /** Grunnlag for midlertidig ansettelse, aml. § 14-9 (2): a = arbeid av midlertidig karakter, b = vikariat, c = praksisarbeid */
  tempGround?: "a" | "b" | "c" | "";
  tempReason?: string;
  /** Stillingsprosent */
  percent?: number;
  /** Avtalt arbeidstid per uke (timer) */
  hoursWeek?: number;
  /** Lengde og plassering av arbeidstiden (fritekst) */
  workPattern?: string;
  payType?: "time" | "maaned";
  /** Timelønn eller månedslønn i kroner */
  pay?: number;
  supplements?: string;
  payday?: string;
  probationMonths?: number;
  probationExtend?: boolean;
  /** Variabel og i det vesentlige uforutsigbar arbeidstid (garantert minimum + referansetimer og varslingsfrist, aml. § 14-6 (1) j og m) */
  variableHours?: boolean;
  noticeMonths?: number;
  vacation?: string;
  holidayPayPct?: number;
  pension?: string;
  insurance?: string;
  tariff?: string;
  training?: string;
  breaks?: string;
  /** Skriftlige avtaler med arbeidstakeren som påvirker kontrollen */
  /** Skriftlige avtaler med arbeidstakeren. sundayFrom = signert dato for søndagsavtalen (gjelder fra da, aml. § 10-8 (4)).
   *  sundayDraftAt = søndagsavtale laget i Restoq, ikke registrert som signert. */
  agreements?: { sunday?: boolean; averaging?: boolean; sundayFrom?: string | null; sundayDraftAt?: string | null };
  /** Planday-ansatt-ID (kobler vaktene til registeret) */
  plandayId?: number | null;
  /** Tripletex: ansatt-ID og ansettelsesforhold (settes av lib/hr/sync.ts) */
  tripletexId?: number | null;
  tripletexEmploymentId?: number | null;
  /** Yrkeskode (STYRK-08, 7 siffer i a-meldingen) – brukes mot Tripletex */
  occupationCode?: string;
  /** Det som sist ble sendt til Planday/Tripletex (uten fødselsnummer og kontonummer) */
  sync?: { planday?: { at: string; by: string; snap: Record<string, string> }; tripletex?: { at: string; by: string; snap: Record<string, string> } };
  contract?: {
    generatedAt?: string | null; signedAt?: string | null; lang?: string;
    /** Avtalen finnes et annet sted (f.eks. signert i Planday eller i papirperm) – Restoq varsler ikke om manglende avtale */
    elsewhere?: { at: string; by?: string; note?: string } | null;
    /** Påminn om manglende avtale først fra denne datoen */
    remindAt?: string | null;
  };
  /** Signering med BankID (Idura): én ordre per dokument som er sendt til signering */
  signings?: Signing[];
  /** Arbeidsavtaler lagret i Restoq (Word fra kontraktsautomaten, eller opplastet signert avtale). Filene ligger i «files» med id «hr-…». */
  documents?: HrDoc[];
  /** Kontonummer for lønn, kryptert (lib/crypto.ts). Klarteksten sendes aldri til nettleseren – bare de fire siste sifrene. */
  bankAccountEnc?: string | null;
  bankAccountLast4?: string | null;
  /** Satt når opplysningene er minimert etter lagringstiden (bare navn, stilling og periode er igjen) */
  minimizedAt?: string | null;
  appraisals?: Appraisal[];
  sick?: SickLeave[];
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
};

export type HrSettings = {
  employer: { name: string; orgnr: string; address: string; workplace: string; signer: string };
  /** Bundet av tariffavtale (gir adgang til visse avtaler med tillitsvalgte) */
  tariffBound: boolean;
  tariffName: string;
  /** Daglig arbeidsfri i timer: 11 etter loven, ned til 8 etter avtale med tillitsvalgte (aml. § 10-8 (3)) */
  dailyRest: number;
  /** Ukentlig arbeidsfri i timer: 35 etter loven, ned til 28 etter avtale med tillitsvalgte */
  weeklyRest: number;
  /** Overtidsrammer: «lov» = 10/25/200 t (aml. § 10-6 (4)), «tillitsvalgt» = 20/50/300 t (aml. § 10-6 (5)) */
  overtime: "lov" | "tillitsvalgt";
  /** Intern rutine: medarbeidersamtale hver N måned (ikke lovpålagt) – 0 = av */
  appraisalMonths: number;
  /** Varsel så mange dager før en frist */
  leadDays: number;
  /** Ukentlig e-post til administratorene med brudd og frister */
  weeklyMail: boolean;
  lastMail?: string;
  /** Siste valg i bekreftelsen mot Planday/Tripletex (foreslås neste gang) */
  syncDefaults?: { pdDept?: number; pdGroups?: number[]; ttxDept?: number | null; ttxScheme?: string };
  /** Faste vilkår i arbeidsavtalen (kontraktsautomaten) */
  contract: {
    /** Lønningsdag: den N. hver påfølgende måned */
    payDay: number;
    /** Trekk for jobbmat per skift i kroner (null = ingen ordning) */
    mealPerShift: number | null;
    /** Personalrabatt på mat i virksomhetens restauranter */
    staffDiscount: boolean;
    /** Hvor opplæringsmodulene ligger, f.eks. «Planday og Runwell» */
    trainingSystems: string;
    /** Varslingsfrist for vakter i dager (variabel arbeidstid) */
    shiftNoticeDays: number;
    /** Timer før og etter åpningstid arbeidstiden kan legges til */
    openBuffer: number;
    /** Ukentlig arbeidstid i 100 % stilling */
    fullTime: number;
    /** Gjensidig oppsigelsesfrist i dager innenfor en midlertidig ansettelse */
    tempNoticeDays: number;
  };
  /** Lagringstid (personvernforordningen art. 5 nr. 1 e): hvor lenge opplysninger beholdes før de slettes */
  retention: {
    /** Slett kontaktopplysninger, fødselsdato, lønn, kontonummer, fravær og samtaler så mange måneder etter sluttdato.
     *  Navn, stilling og ansettelsesperiode beholdes. */
    endedMonths: number;
    /** Slett lagrede arbeidsavtaler (Word/signert) så mange måneder etter sluttdato */
    docsMonths: number;
    /** Slett avsluttet sykefravær så mange måneder etter siste fraværsdag (også for aktive ansatte) */
    sickMonths: number;
    /** Kjør slettingen automatisk hver natt (ellers foreslås den i kontrollen) */
    auto: boolean;
    lastRun?: string;
  };
  /** Virksomhetens plikter (sjekkliste) */
  org: {
    safetyRep?: string;
    safetyRepAt?: string;
    hmsCourseAt?: string;
    injuryInsurance?: string;
    pensionScheme?: string;
  };
};

export type Severity = "brudd" | "frist" | "varsel" | "info";
export type FindingKind = "arbeidstid" | "ungdom" | "sykefravaer" | "kontrakt" | "provetid" | "midlertidig" | "deltid" | "medarbeidersamtale" | "virksomhet";

export type Finding = {
  id: string;
  kind: FindingKind;
  severity: Severity;
  /** Lovhenvisning, f.eks. «aml. § 10-8 (1)», eller «Intern rutine» */
  rule: string;
  title: string;
  detail: string;
  /** Ansatt-nøkkel (registerets id, eller «pd:<planday-id>» for ansatte som ikke er i registeret) */
  emp: string | null;
  name: string;
  /** Datoen funnet gjelder */
  date: string | null;
  /** Frist (for plikter) */
  due?: string | null;
  /** Gjelder planlagte vakter fram i tid (kan rettes før det skjer) */
  planned?: boolean;
  /** Funnet kommer fra ansattregisteret (ikke vaktplanen) og regnes ut på nytt hver gang Personal åpnes */
  src?: "register";
};

export type HrRun = {
  id: string;
  at: string;
  by: string;
  from: string;
  to: string;
  today: string;
  findings: Finding[];
  stats: { shifts: number; employees: number; hours: number; unmatched: number };
  notes: string[];
  ai?: AgentResult & { at: string; lang: string };
};

export type AgentResult = {
  summary: string;
  actions: { title: string; detail: string; priority: "høy" | "middels" | "lav"; due: string | null; findingIds: string[]; who: string }[];
  drafts: { title: string; to: "ansatt" | "sykmelder" | "NAV" | "internt"; who: string; text: string }[];
  caveats: string[];
};

export type HrDoc = { id: string; kind: "avtale" | "signert" | "sondag" | "sondag-signert"; name: string; mime: string; size: number; at: string; by: string; lang?: string; title?: string };

/** Dokument sendt til signering med BankID (lib/hr/signing.ts). Lenkene er personlige og gis bare til den som skal signere. */
export type Signing = {
  id: string; // Idura-ordrens id
  doc: "kontrakt" | "sondag";
  title: string;
  status: "open" | "signed" | "cancelled" | "expired" | "rejected" | "error";
  createdAt: string; by: string; expiresAt: string;
  /** PDF-en som ble sendt (lagret i files) og den signerte (når alle har signert) */
  pdfId: string; signedDocId?: string | null; signedAt?: string | null;
  signers: { id: string; role: "arbeidsgiver" | "arbeidstaker"; name: string; email?: string | null; href: string; status: string; signedAt?: string | null; mailedAt?: string | null }[];
  checkedAt?: string;
};
