import Link from "next/link";
import { SiteFooter, SiteNav } from "./site-chrome";
import { leadAction } from "./lead-actions";

const I = {
  clock: <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2z" />,
  cart: <path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5.2 5H21l-2 8H7.4l-.4 2H19v2H4.6l1.6-8L4 3H1V1h4.2z" />,
  cal: <path d="M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm12 8v10H5V10z" />,
  check: <path d="M19 3h-4.2A3 3 0 0 0 12 1a3 3 0 0 0-2.8 2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-9 14-4-4 1.4-1.4L10 14.2l6.6-6.6L18 9z" />,
  bin: <path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z" />,
  doc: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm-1 7V3.5L18.5 9zM8 13h8v2H8zm0 4h8v2H8z" />,
  users: <path d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.7 0-8 1.3-8 4v3h16v-3c0-2.7-5.3-4-8-4zm8 0c-.3 0-.7 0-1.1.1 1.3.9 2.1 2.2 2.1 3.9v3h7v-3c0-2.7-5.3-4-8-4z" />,
  plug: <path d="M16 7V3h-2v4h-4V3H8v4H7a1 1 0 0 0-1 1v4a6 6 0 0 0 5 5.9V22h2v-4.1a6 6 0 0 0 5-5.9V8a1 1 0 0 0-1-1z" />,
  shield: <path d="M12 1 3 5v6c0 5.5 3.8 10.7 9 12 5.2-1.3 9-6.5 9-12V5zm-1 15-4-4 1.4-1.4 2.6 2.6 5.6-5.6L18 9z" />,
  swap: <path d="M7 7h11l-3.5-3.5L16 2l6 6-6 6-1.5-1.5L18 9H7zm10 10H6l3.5 3.5L8 22l-6-6 6-6 1.5 1.5L6 15h11z" />,
  tag: <path d="m21.4 11.6-9-9A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7c0 .6.2 1.1.6 1.4l9 9a2 2 0 0 0 2.8 0l7-7a2 2 0 0 0 0-2.8zM6.5 8a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z" />,
  chart: <path d="M3 3h2v16h16v2H3zm4 10h3v4H7zm5-5h3v9h-3zm5-4h3v13h-3z" />,
  sun: <path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z" />,
  lock: <path d="M17 9V7A5 5 0 0 0 7 7v2H5v13h14V9zm-8-2a3 3 0 0 1 6 0v2H9zm4 9.7V19h-2v-2.3a2 2 0 1 1 2 0z" />,
  code: <path d="m8.6 16.6-4.6-4.6 4.6-4.6L7.2 6 1.2 12l6 6zm6.8 0 4.6-4.6-4.6-4.6L16.8 6l6 6-6 6z" />,
  spark: <path d="m12 2 2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4zm7 13 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z" />,
};
const Ico = ({ d }: { d: React.ReactNode }) => <span className="ico"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{d}</svg></span>;

export default async function Home({ searchParams }: { searchParams: Promise<{ takk?: string; feil?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="site">
      <SiteNav />
      <div className="hero">
        <div className="wrap">
          <div>
            <span className="eyebrow">Intelligent resource management</span>
            <h1><span>Plan.</span><span>Allocate.</span><span>Execute.</span></h1>
            <p className="tagline">One platform. Complete operational control.</p>
            <p className="lead">Restoq gir barer og restauranter kontroll på varer, innkjøp og personal: hva som står på lager, hva som bør bestilles, om fakturaen stemmer med det som faktisk ble levert – og om vaktplanen holder seg innenfor arbeidsmiljøloven.</p>
            <div className="ctas"><a className="btn red" href="#kontakt">Book en demo</a><Link className="btn ghost" href="/login">Logg inn</Link></div>
          </div>
          <div className="shot" role="img" aria-label="Skjermbilde av Restoq-appen med kundens egen logo: oversikt over varer som må bestilles, og varer som går tom først">
            <div className="bar"><span className="lg">B</span><b>Bistro Nord</b><small>powered by Restoq</small></div>
            <div className="body">
              <div className="tiles">
                <div className="t r"><i>Bestill nå</i><b>7</b></div><div className="t a"><i>Snart</i><b>12</b></div><div className="t g"><i>Svinnrisiko</i><b>2</b></div><div className="t b"><i>Lagerverdi</i><b className="num">84 210</b></div>
              </div>
              <table>
                <thead><tr><th>Går tom først</th><th className="n">Har</th><th>Holder</th><th className="n">Forslag</th></tr></thead>
                <tbody>
                  <tr><td>Kyllingfilet 5 kg</td><td className="n">1</td><td><span className="barline"><span style={{ width: "8%", background: "#b42318" }} /></span>1 d</td><td className="n"><b>4</b></td></tr>
                  <tr><td>Helmelk 1 L</td><td className="n">9</td><td><span className="barline"><span style={{ width: "12%", background: "#b42318" }} /></span>2 d</td><td className="n"><b>24</b></td></tr>
                  <tr><td>Brioche 6×750 g</td><td className="n">3</td><td><span className="barline"><span style={{ width: "30%", background: "#9a5b00" }} /></span>6 d</td><td className="n"><b>4</b></td></tr>
                  <tr><td>Cheddar skivet 1 kg</td><td className="n">5</td><td><span className="barline"><span style={{ width: "34%", background: "#9a5b00" }} /></span>7 d</td><td className="n"><b>6</b></td></tr>
                </tbody>
              </table>
              <table>
                <thead><tr><th>Faktura</th><th>Leverandør</th><th className="n">Beløp</th><th>Status</th></tr></thead>
                <tbody>
                  <tr><td>104882</td><td>Grossist</td><td className="n">14 892</td><td><span className="pill g">Matchet</span></td></tr>
                  <tr><td>55120</td><td>Frukt &amp; grønt</td><td className="n">3 905</td><td><span className="pill r">Avvik</span></td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <section id="slik">
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Slik fungerer det</span><h2>Fra kjølerommet til betalt faktura</h2><p>Fire enkle rutiner for de ansatte. Resten regner Restoq ut: beholdning, hvor mange dager den holder, og hva som bør bestilles.</p></div>
          <div className="steps">
            <div className="step"><div className="no">01 · TELL</div><h3>Varetelling</h3><p>Én gang i måneden, hylle for hylle: kjøl, frys, tørr. Store knapper, fungerer på nettbrett og mobil, lagres mens du teller.</p></div>
            <div className="step"><div className="no">02 · PLAN</div><h3>Bestillingsforslag</h3><p>Forslag per leverandør ut fra salg, lager, åpne ordre, holdbarhet og leveringsdager. Juster med + og −, og send på e-post rett fra Restoq.</p></div>
            <div className="step"><div className="no">03 · MOTTA</div><h3>Varemottak</h3><p>Sjekk varene mot bestillingen eller pakkseddelen, med best før-dato og temperatur. Avvik registreres med en gang, og lageret oppdateres.</p></div>
            <div className="step"><div className="no">04 · KONTROLLER</div><h3>Faktura og betaling</h3><p>Fakturaen matches mot bestilling og mottak. Når den stemmer, godkjennes den og går til regnskapet for bokføring og betaling.</p></div>
          </div>
        </div>
      </section>

      <section id="oversikt" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Oversikt for ledelsen</span><h2>Hele driften på én side</h2><p>Nøkkeltallene for stedet, samlet der dere åpner appen om morgenen – og det som er verdt å se på de neste dagene.</p></div>
          <div className="grid3">
            <div className="card"><Ico d={I.chart} /><h3>Omsetning og timer</h3><p>Omsetning mot budsjett, timer og kroner per time, og planlagte timer mot stemplet tid fra Planday – per dag, uke, måned eller år, sammenlignet med samme periode i fjor.</p></div>
            <div className="card"><Ico d={I.clock} /><h3>RevPASH</h3><p>Omsetning per setetime: salg fra kassen delt på seter og åpne timer. Viser hvilke dager og tider som utnytter lokalet best.</p></div>
            <div className="card"><Ico d={I.users} /><h3>Booking</h3><p>Gjester de neste dagene, store selskaper, no-show, avbestillinger og belegg mot antall plasser – hentet fra bookingsystemet (i dag Easytable).</p></div>
            <div className="card"><Ico d={I.cart} /><h3>Dispo og lager</h3><p>Siste telling og lageravvik, varekjøp, avskrivning, leveranse- og fakturaavvik, åpne bestillinger og mulig besparelse per måned og år – med en kort forklaring bak hvert tall.</p></div>
            <div className="card"><Ico d={I.sun} /><h3>Vær og merkedager</h3><p>Værvarsel og målt vær fra Meteorologisk institutt ved stedet, sammen med fjorårets vær og merkedager, så tallene får en sammenheng.</p></div>
            <div className="card"><Ico d={I.swap} /><h3>Benchmark</h3><p>Stedets nøkkeltall mot andre restauranter i samme kommune, basert på offentlige årsregnskap.</p></div>
          </div>
        </div>
      </section>

      <section id="kom-i-gang" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Kom i gang</span><h2>Start med det dere allerede har</h2><p>Kom i gang-veiviseren bygger lageret fra varelister, leverandørfakturaer eller regnskapet. Ingenting lagres før dere har sett over og godkjent.</p></div>
          <div className="steps">
            <div className="step"><div className="no">01 · LEVERANDØRER</div><h3>Leverandører og kategorier</h3><p>Legg dem inn selv, eller la Restoq lese navn, org.nr., adresse og kontonummer fra fakturaene. Kategoriene er ferdig satt opp og kan tilpasses.</p></div>
            <div className="step"><div className="no">02 · VARER</div><h3>Varer</h3><p>Fra Excel, CSV eller regneark, fra leverandørfakturaer, eller hentet fra Tripletex 4–12 uker tilbake. Frakt, pant og gebyrer holdes utenfor.</p></div>
            <div className="step"><div className="no">03 · BEHOLDNING</div><h3>Første telling</h3><p>Bruk antallene fra lista som første varetelling, med dato. Varer uten leverandør kan legges inn nå og kobles til leverandør senere.</p></div>
            <div className="step"><div className="no">04 · I GANG</div><h3>Klar til å bestille</h3><p>Fra første telling regner Restoq ut beholdning og bestillingsforslag. Forslagene blir mer presise for hver telling.</p></div>
          </div>
          <div className="grid3" style={{ marginTop: 16 }}>
            <div className="card"><h3>Fakturaer leses for dere</h3><p>AI leser leverandør, varelinjer, priser og mva. Nye varer og prisendringer lagres først når dere har godkjent dem.</p></div>
            <div className="card"><h3>Lister i alle formater</h3><p>Ukjente kolonneoverskrifter, forkortelser og varenumre med eller uten nuller tolkes med AI. Hvert forslag merkes sikker, trolig eller usikker.</p></div>
            <div className="card"><h3>Ferdig Excel-mal</h3><p>Malen har nedtrekkslister for lager og enhet, eksempelrader og veiledning – klar til å fylles ut og lastes opp.</p></div>
          </div>
        </div>
      </section>

      <section id="funksjoner" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Funksjoner</span><h2>Alt kjøkkenet og baren trenger – ingenting de ikke trenger</h2></div>
          <div className="grid4">
            <div className="card"><Ico d={I.clock} /><h3>Dager på lager</h3><p>Se hvor lenge hver vare holder, og når den går tom, basert på faktisk forbruk og forventet salg.</p></div>
            <div className="card"><Ico d={I.cart} /><h3>Smarte forslag</h3><p>Forslag rundes opp til pakningsstørrelse og begrenses av holdbarhet, så dere slipper både tomme hyller og kast.</p></div>
            <div className="card"><Ico d={I.cal} /><h3>Bestillingsfrekvens</h3><p>Ferskvare, frys og tørrvare har hver sin rytme. Færre, større ordre der det lønner seg – mindre frakt og gebyrer.</p></div>
            <div className="card"><Ico d={I.check} /><h3>Varetelling</h3><p>Tell hylle for hylle på mobil eller nettbrett, sett tellingen på pause og fortsett senere, eller importer beholdningen fra fil. Tellelister og tidligere tellinger kan lastes ned som Excel, PDF eller CSV.</p></div>
            <div className="card"><Ico d={I.bin} /><h3>Avskrivning</h3><p>Registrer det som kastes, med årsak. Se andel av varekjøp, topp 10 og forslag til tiltak. Personalmat og representasjon føres som uttak, utenfor svinnet.</p></div>
            <div className="card"><Ico d={I.doc} /><h3>Fakturakontroll</h3><p>Trevei-matching av bestilling, pakkseddel og faktura. Pris- og mengdeavvik vises før noen godkjenner.</p></div>
            <div className="card"><Ico d={I.shield} /><h3>Leverandørregister</h3><p>Slå opp i Enhetsregisteret, og legg inn kontonummer, kontaktpersoner, leveringsdager og betalingsmåte (faktura, kort, utlegg eller kontant). Et avvikende kontonummer på fakturaen varsles som mulig fakturasvindel.</p></div>
            <div className="card"><Ico d={I.swap} /><h3>Samme vare, bedre pris</h3><p>Restoq kjenner igjen samme vare hos flere leverandører, viser den andres pris omregnet per kg eller liter og regner ut hva dere kan spare per måned og år.</p></div>
            <div className="card"><Ico d={I.doc} /><h3>Varekartotek</h3><p>Søk i alle varene, filtrer på kategori, og finn varene som også finnes hos andre leverandører eller er billigere der – i liste eller som kort.</p></div>
            <div className="card"><Ico d={I.tag} /><h3>Innkjøpskategorier</h3><p>Mat, drikke, emballasje, renhold, inventar og mer, med underkategorier, lagertype og regnskapskonto. Restoq foreslår kategori ut fra varenavn og fakturatekst.</p></div>
            <div className="card"><Ico d={I.chart} /><h3>Omsetning og kalender</h3><p>Daglig omsetning fra kassen (i dag Katria) og omsetningsbudsjett fra Planday, i samme kalender som bestillingsfrister og leveranser.</p></div>
            <div className="card"><Ico d={I.plug} /><h3>Regnskap og API</h3><p>Godkjente fakturaer går rett til bilagsmottaket i regnskapssystemet (i dag Tripletex). Åpent API for fakturaer, pakksedler, lager, tellinger og avskrivninger.</p></div>
            <div className="card"><Ico d={I.cart} /><h3>Send bestillingen</h3><p>Velg per leverandør om bestillingen går på e-post med PDF og Excel, i nettbutikk eller på telefon. Bestillingen lagres og følger med til varemottaket.</p></div>
            <div className="card"><Ico d={I.check} /><h3>Varemottak</h3><p>Med eller uten bestilling, også delleveranser. Registrer best før per vare, temperatur med varsel over 4 °C (kjøl) og −18 °C (frys), bilde av pakkseddelen og en merknad.</p></div>
            <div className="card"><Ico d={I.code} /><h3>Strekkodeskanner</h3><p>Restoq Skann for iPhone er under utvikling: tell, ta imot og skriv av ved å skanne strekkoden, og les best før-datoen rett fra pakningen.</p></div>
            <div className="card"><Ico d={I.users} /><h3>Roller og tilgang</h3><p>Ansatte teller, bestiller, tar imot og fører avskrivning. Administratoren styrer oppsett, godkjenner fakturaer og bestemmer hvem som har tilgang til hva.</p></div>
          </div>
        </div>
      </section>

      <section style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Anbefalt bestillingsrytme</span><h2>Riktig frekvens for hver varetype</h2><p>Restoq starter med anbefalte frekvenser per lagertype. Dere kan justere dem, og appen bestiller aldri oftere enn leverandøren leverer eller mer enn holdbarheten tåler.</p></div>
          <div className="freq">
            <div className="fq k"><b>2× i uka</b><span>Ferskvare (kjøl) – frukt, grønt, meieri, kjøtt og fisk</span></div>
            <div className="fq f"><b>1× i uka</b><span>Frysevarer – brød, pommes frites, proteiner</span></div>
            <div className="fq t"><b>Annenhver uke</b><span>Tørrvare – hermetikk, krydder, olje, pasta</span></div>
            <div className="fq r"><b>Annenhver uke</b><span>Romtemperatur – drikke, emballasje, renhold</span></div>
          </div>
        </div>
      </section>

      <section id="innsikt" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Restoq-innsikt</span><h2>AI som jobber med deres egne tall</h2><p>Restoq finner avvikene med faste regler. AI brukes til å forklare dem, foreslå tiltak og ta det tunge registreringsarbeidet – men det er dere som bestemmer.</p></div>
          <div className="grid3">
            <div className="card"><Ico d={I.spark} /><h3>Avvik forklart</h3><p>Varekost over målet, økende avskrivning, overlager, prisøkninger og varer som går ut før de brukes opp, fanges opp automatisk. «Forklar med AI» gir mulige årsaker og tiltak med anslått effekt.</p></div>
            <div className="card"><Ico d={I.chart} /><h3>Revisjon av leverandører og priser</h3><p>En gjennomgang av de siste 120 dagene: leveringsrytme, frakt og gebyrer, prisutvikling og samme vare hos andre leverandører. Resultatet er konkrete tiltak med anslått besparelse per måned.</p></div>
            <div className="card"><Ico d={I.doc} /><h3>Mindre tasting</h3><p>Fakturaer leses linje for linje, og varelister med ukjente kolonner tolkes. Alt vises som forslag som dere godkjenner før noe lagres.</p></div>
          </div>
          <p className="small muted" style={{ marginTop: 16 }}>Analysene bygger bare på stedets egne tall – ikke på markedspriser. AI-funksjonene bruker Claude fra Anthropic, som ikke bruker data fra API-et til å trene modeller.</p>
        </div>
      </section>

      <section id="faktura" className="dark">
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Faktura og regnskap</span><h2>Ingen faktura betales før den stemmer</h2><p>Fakturaer og pakksedler registreres i appen, via API eller hentes fra regnskapssystemet (også EHF). Restoq matcher dem mot bestilling og varemottak, og leder godkjenner med ett trykk.</p></div>
          <div className="flow">
            <div className="node"><b>Bestilling</b><span>Antall og avtalt pris per vare</span></div><span className="arr">→</span>
            <div className="node"><b>Pakkseddel og mottak</b><span>Hva som faktisk kom</span></div><span className="arr">→</span>
            <div className="node"><b>Faktura</b><span>Mengde og pris kontrolleres automatisk</span></div><span className="arr">→</span>
            <div className="node"><b>Godkjenning</b><span>Avvik må kommenteres</span></div><span className="arr">→</span>
            <div className="node"><b>Regnskap</b><span>Bilagsmottak, bokføring og betaling</span></div>
          </div>
          <div className="grid3" style={{ marginTop: 24 }}>
            <div className="card"><h3>Mengdeavvik</h3><p>Fakturert mer enn mottatt, varer som ikke ble bestilt, eller varer som mangler på fakturaen.</p></div>
            <div className="card"><h3>Prisavvik</h3><p>Pris per enhet sammenlignes med prisen i bestillingen. Avvik over 2 % markeres.</p></div>
            <div className="card"><h3>Sporbarhet</h3><p>Hvem som registrerte, godkjente og sendte – med tidspunkt og kommentar på hver faktura.</p></div>
            <div className="card"><h3>Kontonummerkontroll</h3><p>Står det et annet kontonummer på fakturaen enn det som er registrert på leverandøren, får dere varsel om mulig fakturasvindel.</p></div>
            <div className="card"><h3>Hentes automatisk</h3><p>Fakturaer som allerede ligger i bilagsmottaket i Tripletex, hentes inn to ganger om dagen, så ingenting registreres to ganger.</p></div>
            <div className="card"><h3>Passord før endringer</h3><p>Alt som endrer data i regnskapet – sending, godkjenning og betaling – må bekreftes med passord og logges.</p></div>
          </div>
        </div>
      </section>

      <section id="personal">
        <div className="wrap">
          <div className="sec-head"><span className="eyebrow">Personal</span><h2>Vaktplanen kontrollert mot arbeidsmiljøloven</h2><p>Personal-modulen sjekker vaktene fra Planday mot reglene for arbeidstid og hvile, holder orden på fristene som følger med å ha ansatte, og lager arbeidsavtalene.</p></div>
          <div className="grid3">
            <div className="card"><Ico d={I.clock} /><h3>Arbeidstid og hvile</h3><p>Samlet arbeidstid (13 timer per døgn, 48 timer per sju dager), overtidsgrensene, 11 timers daglig og 35 timers ukentlig arbeidsfri, fri etter søn- og helgedagsarbeid og særreglene for ansatte under 18 år. Planlagte vakter flagges før de skjer.</p></div>
            <div className="card"><Ico d={I.cal} /><h3>Frister og plikter</h3><p>Oppfølgingsplan innen 4 uker ved sykmelding, dialogmøte innen 7 uker ved fullt fravær, skriftlig arbeidsavtale innen 7 dager, prøvetid og midlertidige ansettelser. Medarbeidersamtaler kan legges inn som intern rutine.</p></div>
            <div className="card"><Ico d={I.spark} /><h3>Personal-agent</h3><p>AI lager en prioritert handlingsplan med frister og utkast til innkallinger og varsler. De ansatte anonymiseres, og funn om sykefravær sendes ikke til AI. Still spørsmål om arbeidsmiljøloven direkte.</p></div>
            <div className="card"><Ico d={I.doc} /><h3>Kontraktsautomat</h3><p>Fast eller midlertidig arbeidsavtale med minimumsinnholdet i arbeidsmiljøloven § 14-6, fylt ut fra ansattkortet. Norsk, engelsk, eller norsk med engelsk sammendrag. Word eller PDF, lagret på den ansatte.</p></div>
            <div className="card"><Ico d={I.check} /><h3>Avtale om søndagsarbeid</h3><p>Viser kontrollen arbeid to søn- eller helgedager på rad, kan dere lage en skriftlig avtale etter § 10-8 (4) med ett trykk. Kontrollen bruker avtalens regler fra den er signert.</p></div>
            <div className="card"><Ico d={I.lock} /><h3>Personvern og sikkerhet</h3><p>Tilgang per side, tofaktorinnlogging for alle med tilgang til personalregisteret, krypterte kontonumre og avtaler, og lagringstid med automatisk sletting. Ingenting endres i Planday uten passord.</p></div>
          </div>
          <p className="small muted" style={{ marginTop: 16 }}>Kontrollen bruker planlagte vakter og ser ikke stemplet tid, faktiske pauser, tariffavtalens egne regler eller dispensasjoner. Den er et hjelpemiddel, ikke juridisk rådgivning – arbeidsgiveren har fortsatt ansvaret etter arbeidsmiljøloven. Signering med BankID er under utprøving.</p>
        </div>
      </section>

      <section id="whitelabel" style={{ paddingTop: 0 }}>
        <div className="wrap grid2">
          <div className="sec-head" style={{ marginBottom: 0 }}><span className="eyebrow">White label</span><h2>Deres logo. Deres farger. Powered by Restoq.</h2><p>Oppgi stedets hjemmeside, så henter Restoq logo, farger, beskrivelse og bilde derfra – med stedets samtykke. Appen ser ut som stedets egen, og de ansatte møter merkevaren de jobber for, hver dag.</p><p style={{ marginTop: 12 }}>Hvert sted får også sin egen side hos Restoq, med innlogging for de ansatte, lenke til hjemmesiden og eget app-ikon på hjemskjermen.</p></div>
          <div className="wl" aria-hidden="true">
            {[["#10302a", "#e8a628", "Bistro Nord"], ["#2b1d3f", "#d65a8e", "Bar Luna"], ["#f1ece3", "#b4532a", "Café Sjø"]].map(([bg, ac, n]) => (
              <div className="ph" key={n}>
                <div className="h" style={{ background: bg, color: bg === "#f1ece3" ? "#141a18" : "#fff", borderBottom: `3px solid ${ac}` }}><i style={{ background: ac }} />{n}<small>powered by Restoq</small></div>
                <div className="b"><div style={{ width: "80%" }} /><div style={{ width: "55%" }} /><div style={{ width: "70%" }} /><div className="btnx" style={{ background: bg }} /></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="api" style={{ paddingTop: 0 }}>
        <div className="wrap grid2" style={{ alignItems: "start" }}>
          <div className="sec-head" style={{ marginBottom: 0 }}><span className="eyebrow">For utviklere</span><h2>Åpent API</h2><p>Koble skannere, EDI, kassesystemer og egne verktøy til Restoq. API-et dekker fakturaer, pakksedler, lagerbeholdning, varetellinger og avskrivninger, med egne API-nøkler per sted.</p></div>
          <div className="card"><Ico d={I.code} /><h3>Dokumentasjon</h3><p>Veiledning, OpenAPI 3.1-spesifikasjon og interaktiv Swagger-dokumentasjon. Tellinger som sendes inn via API-et, må fortsatt signeres i appen.</p><div className="ctas" style={{ marginTop: 14 }}><Link className="btn dark sm" href="/api-dokumentasjon">Les veiledningen</Link><a className="btn line sm" href="/api-dokumentasjon/swagger">Swagger</a></div></div>
        </div>
      </section>

      <section style={{ paddingTop: 0 }}>
        <div className="wrap grid2" style={{ alignItems: "start" }}>
          <div>
            <div className="sec-head"><span className="eyebrow">Spørsmål og svar</span><h2>Det de fleste lurer på</h2></div>
          </div>
          <div>
            <details className="faq"><summary>Hvordan kommer vi i gang?</summary><p>Kom i gang-veiviseren tar dere gjennom leverandører, varer og første telling. Varene kan komme fra en vareliste, fra leverandørfakturaer eller fra Tripletex. Når første telling er gjort, er bestillingsforslagene i gang.</p></details>
            <details className="faq"><summary>Må vi koble til regnskapssystemet?</summary><p>Nei. Lager, bestilling, telling og avskrivning fungerer uten regnskapssystem. Koblingen til regnskap (i dag Tripletex) brukes til å hente varer og fakturaer og til å sende godkjente fakturaer videre til bokføring og betaling.</p></details>
            <details className="faq"><summary>Fungerer det med EHF-fakturaer som allerede kommer til regnskapet?</summary><p>Ja. Restoq henter leverandørfakturaene fra regnskapssystemet og matcher dem mot bestilling og varemottak, så de ikke registreres to ganger.</p></details>
            <details className="faq"><summary>Trenger vi Planday?</summary><p>Ikke for lager og innkjøp. Planday brukes til vaktplan, timer og omsetningsbudsjett, og kontrollen mot arbeidsmiljøloven bruker vaktene derfra. Ansattregisteret, fristene og kontraktsautomaten fungerer uten.</p></details>
            <details className="faq"><summary>Hvordan er opplysningene om de ansatte sikret?</summary><p>Stedet er behandlingsansvarlig og Restoq databehandler. Bare brukere administratoren gir tilgang, ser registeret, og de må logge inn med tofaktor. Kontonumre og avtaler krypteres, fødselsnummer lagres ikke, og dere velger lagringstid med automatisk sletting.</p></details>
            <details className="faq"><summary>Hva brukes AI til, og hva skjer med dataene?</summary><p>AI brukes til å lese fakturaer, tolke varelister, forklare avvik og lage forslag – alltid som forslag dere godkjenner. Personalanalysen får bare anonymiserte funn. AI-leverandøren Anthropic bruker ikke data fra API-et til å trene modeller.</p></details>
            <details className="faq"><summary>Hvilke enheter og språk?</summary><p>Restoq kjører i nettleseren på nettbrett, mobil og PC, uten installasjon. Appen finnes på norsk, engelsk, tysk, polsk og spansk, og hver bruker velger sitt eget språk.</p></details>
            <details className="faq"><summary>Hvor lagres dataene?</summary><p>Appen og databasen kjører på servere i EU. Hver kunde har sine egne data, og bare innloggede brukere med tilgang til stedet ser dem. Noen underleverandører, blant annet AI-tjenesten og e-post, kan behandle data utenfor EØS etter EUs standardkontrakter. Se personvernerklæringen.</p></details>
            <details className="faq"><summary>Kan vi se Restoq før vi bestemmer oss?</summary><p>Ja. I demoen viser vi Restoq med et demosted fylt med fiktive leverandører, varer, tellinger, omsetning, bookinger og ansatte – og deretter gjerne med deres egne varer.</p></details>
            <details className="faq"><summary>Hva koster det?</summary><p>Prisen avhenger av antall utsalgssteder og hvilke moduler dere bruker. Ta kontakt, så setter vi opp en demo.</p></details>
          </div>
        </div>
      </section>

      <section id="kontakt" className="dark">
        <div className="wrap grid2" style={{ alignItems: "start" }}>
          <div className="sec-head"><span className="eyebrow">Kontakt</span><h2>Se Restoq med deres egne varer</h2><p>Fortell litt om stedet, så viser vi hvordan Restoq fungerer med deres leverandører og varer. Vi tar kontakt innen én virkedag.</p></div>
          <form className="box" action={leadAction} style={{ color: "var(--ink)" }}>
            {sp.takk ? <div className="note ok">Takk! Vi tar kontakt snart.</div> : null}
            {sp.feil === "mangler" ? <div className="note bad">Fyll inn navn og en gyldig e-postadresse.</div> : null}
            {sp.feil === "mange" ? <div className="note bad">For mange henvendelser på kort tid. Prøv igjen om litt.</div> : null}
            <div className="two"><label className="f">Navn<input name="name" required autoComplete="name" /></label><label className="f">Firma / sted<input name="company" autoComplete="organization" /></label></div>
            <div className="two"><label className="f">E-post<input name="email" type="email" required autoComplete="email" /></label><label className="f">Telefon<input name="phone" type="tel" autoComplete="tel" /></label></div>
            <label className="f">Antall utsalgssteder<select name="venues" defaultValue="1"><option value="1">1</option><option value="2–5">2–5</option><option value="6–20">6–20</option><option value="Flere enn 20">Flere enn 20</option></select></label>
            <label className="f">Melding<textarea name="message" rows={4} placeholder="F.eks. hvilke leverandører dere bruker og hva dere vil ha kontroll på" /></label>
            <div className="hp" aria-hidden="true"><label>Nettside<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            <button className="btn red" type="submit">Book en demo</button>
            <p className="small muted">Vi bruker opplysningene bare til å svare på henvendelsen. Les <Link href="/personvern">personvernerklæringen</Link>.</p>
          </form>
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}
