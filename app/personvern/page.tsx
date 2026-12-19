import { SiteFooter, SiteNav } from "../site-chrome";

export const metadata = { title: "Personvern – Restoq" };

export default function Privacy() {
  const entity = process.env.LEGAL_ENTITY || "Restoq";
  const orgnr = process.env.LEGAL_ORGNR;
  const contact = process.env.PRIVACY_CONTACT || "post@restoq.no";
  return (
    <div className="site">
      <SiteNav links={false} />
      <main className="doc" data-no-translate>
        <h1>Personvernerklæring</h1>
        <p>{entity}{orgnr ? ` (org.nr. ${orgnr})` : ""} er behandlingsansvarlig for personopplysninger som samles inn på restoq.no gjennom kontaktskjemaet, og databehandler for opplysningene kundene våre legger inn i appen, også opplysninger om kundenes ansatte.</p>
        <h2>Kontaktskjemaet</h2>
        <p>Når du sender en henvendelse, lagrer vi navn, firma, e-post, telefon og meldingen din for å kunne svare deg og følge opp en mulig avtale. Grunnlaget er vår berettigede interesse i å svare på henvendelser (personvernforordningen art. 6 nr. 1 bokstav f). Henvendelser som ikke fører til avtale, slettes senest etter 12 måneder.</p>
        <h2>Brukere av appen</h2>
        <p>For innloggede brukere lagrer vi navn, e-post, rolle og tilganger, passordet som en kryptografisk hash (eller kobling til Google-konto), oppsett for tofaktorinnlogging (kryptert), tidspunkt for innlogging, språkvalg og en logg over hvem som har gjort hva (telling, bestilling, avskrivning, fakturagodkjenning, endringer i innstillinger). Opplysningene behandles på vegne av kunden, etter databehandleravtale med kunden.</p>
        <p>Sender en bruker tilbakemelding fra appen, lagres teksten, eventuelle skjermbilder (metadata fjernes) og teknisk informasjon om siden og nettleseren, slik at feilen kan rettes. Tekniske feil logges automatisk og slettes etter 30 dager.</p>
        <h2>Personal (ansattregister, kontroll og arbeidsavtaler)</h2>
        <p>Bruker kunden Personal-modulen, er kunden (arbeidsgiveren) behandlingsansvarlig for opplysningene om sine ansatte, og {entity} er databehandler etter databehandleravtale. Restoq lagrer det arbeidsgiveren legger inn eller henter fra Planday: navn, kontaktopplysninger, fødselsdato (for reglene om arbeidstakere under 18 år), stilling, arbeidstid og lønn, kontonummer for lønn, arbeidsavtaler, medarbeidersamtaler og datoer for sykefravær og oppfølging. Fødselsnummer lagres ikke. Diagnoser og andre helseopplysninger skal ikke registreres – bare datoer, sykmeldingsgrad og oppfølgingen arbeidsmiljøloven § 4-6 krever.</p>
        <p>Bare brukere arbeidsgiveren har gitt tilgang til Personal, ser opplysningene, og tilgangen styres per område (kontroll, ansatte, kontraktsautomat). Disse brukerne må logge inn med tofaktor (kode fra en autentiseringsapp i tillegg til passord eller Google). Kontonummer og lagrede arbeidsavtaler krypteres i databasen i tillegg til databasens egen kryptering. Restoq endrer ingenting i Planday eller Tripletex uten at brukeren bekrefter med passord, og sletter aldri noe der. Ukentlig e-post inneholder bare antall brudd og frister, ikke navn eller detaljer.</p>
        <p>Lager arbeidsgiveren handlingsplan eller stiller spørsmål med AI, sendes funnene til Anthropic (Claude) uten navn (ansatte erstattes med koder), og funn om sykefravær sendes ikke. Arbeidsgiveren bestemmer lagringstiden under Personal → Kontroll → Innstillinger; Restoq varsler eller sletter automatisk når fristen er ute. For tidligere ansatte beholdes da bare navn, stilling og ansettelsesperiode.</p>
        <p>Ansatte som vil ha innsyn, retting eller sletting, kontakter arbeidsgiveren sin. Henvendelser som kommer til oss, sender vi videre til arbeidsgiveren.</p>
        <h2>Informasjonskapsler</h2>
        <p>Vi bruker bare informasjonskapsler som trengs for at tjenesten skal virke: én som holder deg innlogget, én kortvarig mens du skriver inn tofaktorkoden, og én som husker språket du har valgt. Appen husker også visningsvalg (for eksempel lyst eller mørkt utseende) og ulagrede utkast lokalt i nettleseren din. Vi bruker ikke analyse- eller reklamekapsler.</p>
        <h2>Lagring og underleverandører</h2>
        <p>Data lagres hos våre underleverandører for drift (Render) og database (Neon) på servere i EU (Frankfurt). Disse underleverandørene brukes:</p>
        <ul>
          <li>Render – drift av appen (EU).</li>
          <li>Neon – database (EU).</li>
          <li>Resend – utsending av e-post (invitasjoner, varsler og bestillinger til leverandører). Overføring utenfor EØS skjer etter EUs standardkontrakter (databehandleravtale med Resend).</li>
          <li>Anthropic (Claude) – AI-funksjonene: lesing av fakturaer, tolking av varelister, forklaring av avvik, revisjon av leverandører, lesing av datoer fra bilder av pakninger, oversettelse og AI-hjelp i Personal, bare når kunden bruker disse funksjonene. Anthropic bruker ikke data fra API-et til å trene modeller. Overføring utenfor EØS skjer etter EUs standardkontrakter (Anthropics databehandleravtale).</li>
          <li>Idura (Criipto) – signering av arbeidsavtaler og søndagsavtaler med BankID, bare når kunden sender et dokument til signering. Dokumentet og signaturene (navn og fødselsdato fra BankID) behandles hos Idura til signeringen er fullført, og lagres deretter hos kunden i Restoq.</li>
          <li>Google – innlogging med Google-konto, bare for brukere som velger det.</li>
          <li>Planday, Tripletex, kassesystemet (Katria) og bookingsystemet (Easytable) – kundens egne systemer. Opplysninger hentes og sendes etter kundens instruks.</li>
        </ul>
        <p>I tillegg slår Restoq opp offentlige opplysninger om stedet, ikke om personer: Enhetsregisteret og regnskapsregisteret i Brønnøysund (navn, adresse og offentlige regnskapstall, også for benchmark mot andre restauranter), Kartverket (koordinater for adressen) og Meteorologisk institutt (vær ved stedet).</p>
        <h2>Dine rettigheter</h2>
        <p>Du kan be om innsyn, retting og sletting, og klage til Datatilsynet. Kontakt oss på {contact}.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
