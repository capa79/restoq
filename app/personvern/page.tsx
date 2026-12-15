import { SiteFooter, SiteNav } from "../site-chrome";

export const metadata = { title: "Personvern – Restoq" };

export default function Privacy() {
  const entity = process.env.LEGAL_ENTITY || "Restoq";
  const orgnr = process.env.LEGAL_ORGNR;
  const contact = process.env.PRIVACY_CONTACT || "post@restoq.no";
  return (
    <div className="site">
      <SiteNav links={false} />
      <main className="doc">
        <h1>Personvernerklæring</h1>
        <p>{entity}{orgnr ? ` (org.nr. ${orgnr})` : ""} er behandlingsansvarlig for personopplysninger som samles inn på restoq.no gjennom kontaktskjemaet, og databehandler for opplysningene kundene våre legger inn i appen, også opplysninger om kundenes ansatte.</p>
        <h2>Kontaktskjemaet</h2>
        <p>Når du sender en henvendelse, lagrer vi navn, firma, e-post, telefon og meldingen din for å kunne svare deg og følge opp en mulig avtale. Grunnlaget er vår berettigede interesse i å svare på henvendelser (personvernforordningen art. 6 nr. 1 bokstav f). Henvendelser som ikke fører til avtale, slettes senest etter 12 måneder.</p>
        <h2>Brukere av appen</h2>
        <p>For innloggede brukere lagrer vi navn, e-post, rolle, kryptert passord (eller kobling til Google-konto), tidspunkt for innlogging og en logg over hvem som har registrert hva (telling, bestilling, svinn, fakturagodkjenning). Opplysningene behandles på vegne av kunden, etter databehandleravtale med kunden.</p>
        <h2>Personal (ansattregister, kontroll og arbeidsavtaler)</h2>
        <p>Bruker kunden Personal-modulen, er kunden (arbeidsgiveren) behandlingsansvarlig for opplysningene om sine ansatte, og {entity} er databehandler etter databehandleravtale. Restoq lagrer det arbeidsgiveren legger inn eller henter fra Planday: navn, kontaktopplysninger, fødselsdato (for reglene om arbeidstakere under 18 år), stilling, arbeidstid og lønn, kontonummer for lønn, arbeidsavtaler, medarbeidersamtaler og datoer for sykefravær og oppfølging. Fødselsnummer lagres ikke. Diagnoser og andre helseopplysninger skal ikke registreres – bare datoer, sykmeldingsgrad og oppfølgingen arbeidsmiljøloven § 4-6 krever.</p>
        <p>Bare brukere arbeidsgiveren har gitt tilgang til Personal, ser opplysningene, og tilgangen styres per område (kontroll, ansatte, kontraktsautomat). Disse brukerne må logge inn med tofaktor (kode fra en autentiseringsapp i tillegg til passord eller Google). Kontonummer og lagrede arbeidsavtaler krypteres i databasen i tillegg til databasens egen kryptering. Restoq endrer ingenting i Planday eller Tripletex uten at brukeren bekrefter med passord, og sletter aldri noe der. Ukentlig e-post inneholder bare antall brudd og frister, ikke navn eller detaljer.</p>
        <p>Lager arbeidsgiveren handlingsplan eller stiller spørsmål med AI, sendes funnene til Anthropic (Claude) uten navn (ansatte erstattes med koder), og funn om sykefravær sendes ikke. Arbeidsgiveren bestemmer lagringstiden under Personal → Kontroll → Innstillinger; Restoq varsler eller sletter automatisk når fristen er ute. For tidligere ansatte beholdes da bare navn, stilling og ansettelsesperiode.</p>
        <p>Ansatte som vil ha innsyn, retting eller sletting, kontakter arbeidsgiveren sin. Henvendelser som kommer til oss, sender vi videre til arbeidsgiveren.</p>
        <h2>Informasjonskapsler</h2>
        <p>Vi bruker bare én nødvendig informasjonskapsel for å holde deg innlogget. Vi bruker ikke analyse- eller reklamekapsler.</p>
        <h2>Lagring og underleverandører</h2>
        <p>Data lagres hos våre underleverandører for drift (Render) og database (Neon) på servere i EU (Frankfurt). Disse underleverandørene brukes:</p>
        <ul>
          <li>Render – drift av appen (EU).</li>
          <li>Neon – database (EU).</li>
          <li>Resend – utsending av e-post. Overføring utenfor EØS skjer etter EUs standardkontrakter (databehandleravtale med Resend).</li>
          <li>Anthropic (Claude) – tolkning av fakturaer og AI-hjelp i Personal, bare når kunden bruker disse funksjonene. Anthropic bruker ikke data fra API-et til å trene modeller. Overføring utenfor EØS skjer etter EUs standardkontrakter (Anthropics databehandleravtale).</li>
          <li>Idura (Criipto) – signering av arbeidsavtaler og søndagsavtaler med BankID, bare når kunden sender et dokument til signering. Dokumentet og signaturene (navn og fødselsdato fra BankID) behandles hos Idura til signeringen er fullført, og lagres deretter hos kunden i Restoq.</li>
          <li>Google – innlogging med Google-konto, bare for brukere som velger det.</li>
          <li>Planday og Tripletex – kundens egne systemer. Opplysninger hentes og sendes etter kundens instruks.</li>
        </ul>
        <h2>Dine rettigheter</h2>
        <p>Du kan be om innsyn, retting og sletting, og klage til Datatilsynet. Kontakt oss på {contact}.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
