# Restoq

**Intelligent resource management** – Plan. Allocate. Execute.
Nettsted og app for Restoq (restoq.no): lager, bestilling, varetelling, avskrivning, fakturakontroll og personal for barer og restauranter. Next.js 16 + Postgres, samme oppsett som Nextly.

- `/` – B2B-landingsside: slik fungerer det, Kom i gang (veiviser, Tripletex), funksjoner, bestillingsrytme, Restoq-innsikt (AI), faktura og regnskap, Personal, white label, FAQ og kontaktskjema (henvendelser lagres og sendes på e-post). P/L nevnes ikke. Nye tekster må inn i `i18n/translations.tsv`.
- `/login` – e-post og passord, eller «Logg inn med Google»
- `/bytt-passord` – nye brukere velger eget passord første gang
- `/app` – dispo-appen for kunden (krever innlogging)
- `/admin` – Restoq-administrasjon: kunder, henvendelser, hendelseslogg
- `/api-dokumentasjon` – offentlig dokumentasjon av API v1
- `/personvern`

## Språk
Norsk, engelsk, tysk, polsk og spansk. Språkvelgeren (flagget) ligger i toppen av forsiden, innloggingen og appen. Valget huskes i en informasjonskapsel (`restoq_lang`) og på kontoen.
- Norsk er originalen. `public/restoq-i18n.js` bytter ut teksten i nettleseren med ordboka `public/i18n/<språk>.json`, også i dialoger og meldinger som kommer etterpå.
- Tall og datoer i en tekst erstattes med `{0}`, `{1}` … før oppslag, så «3 varer · 2 407 kr» slås opp som «{0} varer · {1} kr». Ukedager i datoer oversettes. Linjer med « · » oversettes del for del.
- Varenavn (`.iname`), leverandørnavn og alt merket `translate="no"` eller `data-no-translate` oversettes ikke. Admin- og utviklersidene er bare på norsk.
- Kilde for alle oversettelser: `i18n/translations.tsv` (kolonner nb, en, de, pl, es). Kjør `npm run i18n` etter endringer (skjer også ved `npm run build`).
## Avskrivning og varer fra faktura

- **Avskrivning** (tidligere Svinn): brekkasje, utgått på dato, bedervet/feil oppbevaring, feil i produksjon, overproduksjon, returnert av gjest, R&D (menytesting), personalmat, representasjon og annet. Oversikt per periode over hva som avskrives mest og hvorfor: andel av varekjøp, største årsak, topp 10 varer, kategori, utvikling og forslag til tiltak. Personalmat og representasjon er uttak (mval. § 8-3 første ledd bokstav d og e, § 3-21) og holdes utenfor svinnet. R&D (menytesting) er planlagt produktutvikling (type `utvikling`): vises i oversikten, men holdes utenfor svinnet og «av varekjøp». CSV-eksport skiller kassert, R&D og uttak.
- **Vare og lager** (Oversikt og Økonomi, for administrator og dem med P/L-tilgang): varekost % av omsetningen (mål ≤ 30 %), lagerverdi nå med omløp i uker (varekjøp siste 4 uker) og alder på siste telling, og avskrivning % av varekjøp. Måned/kvartal/år med piler; hovedsammenligning mot samme dager i fjor og forrige periode i en mindre linje (bytt med knappene). Uten fjorårstall brukes forrige periode, og perioder før dataene startet sammenlignes ikke. Omsetning fra kassen (Katria) eller Planday per dag, ellers hele måneder fra innleste resultatregnskap; varekjøp fra leverandørfakturaer (ellers mottatte bestillinger). Varekostnaden korrigeres for lagerendring når det finnes telling innen ±7 dager fra start og slutt. Statuslampene for Planday, regnskap (Tripletex) og kassen (Katria) står i topplinjen ved «Koblet til server» (`headerLamps()`), for administrator, leder og dem med P/L-tilgang. Kode: `vlCard()` i `public/restoq-app.js`.
- **Restoq-innsikt** (øverst på Oversikt og Økonomi, for administrator og dem med P/L-tilgang): Restoq finner avvikene selv med faste regler i `insightSignals()` (varekost over målet eller opp ≥ 3 pp, avskrivning ≥ 3 % eller opp ≥ 1 pp, overlager, varer som går ut før de brukes opp, prisøkninger ≥ 8 % de siste 60 dagene, telling eldre enn 35 dager). Inneværende måned fra den 10., ellers forrige måned. «Forklar med AI» sender avvikene og tallene bak dem til `POST /api/insights` (`lib/ai-insights.ts`, maks 10 per døgn); Claude gir 2–3 mulige årsaker (mest sannsynlig / mulig / mindre sannsynlig, ingen prosent) og 1–3 tiltak med anslått effekt, sikkerhet og lenke til riktig side. Claude kan ikke legge til avvik. Ingen tiltak rettet mot enkeltansatte. Analysene lagres i col `insights` (de 20 siste), som ikke sendes med `/api/data`. Tommel opp/ned lagres per avvik. Stjerne på nøkkeltallene i Vare og lager når det finnes en innsikt.
- **Kassen (Katria)**: `lib/katria.ts` logger inn med innloggingen fra hvelvet og leser i går og i dag. Hentes av GitHub Actions hver time (`katria.yml` → `/api/cron?bare=katria`), med «Hent nå» (administrator), og automatisk i bakgrunnen når noen åpner appen og tallene er mer enn en time gamle eller gårsdagen ble hentet før dagen var over (`katriaAutoSync` i `GET /api/katria`; 30 min pause etter en feil). Planlagte kjøringer i GitHub Actions kan bli forsinket eller hoppet over, derfor den automatiske hentingen. Alle hentinger for samme kunde deler én kjøring. Et døgn som ble hentet før det var over merkes «Ikke komplett».
- **Vær per dag** (MET Frost, `lib/weather.ts`): med `FROST_CLIENT_ID` i Render henter `/api/cron` (to ganger om dagen) de siste 10 dagene fra nærmeste målestasjon (nedbør, middel- og makstemperatur) og lagrer dem i col `weather`. Stedet finnes fra org.nr.: underenhetens beliggenhetsadresse (ellers forretningsadressen) i Enhetsregisteret → koordinater fra Kartverkets adresse-API. Brukes foreløpig som sammenheng i innsiktsanalysen; grunnlag for prognoser senere.
- **Leverandører** (Innstillinger → Leverandører): org.nr., adresse, kontonummer/IBAN, e-post, telefon, kundenummer, kontaktpersoner og leveringsdager. Org.nr. og kontonummer kontrolleres med modulus 11. Skannes en faktura fra ukjent leverandør, spørres brukeren om den skal opprettes (forhåndsutfylt fra fakturaen). Avviker kontonummeret på fakturaen fra det registrerte, vises en advarsel om mulig fakturasvindel.
- **Samme vare hos flere leverandører** (navn, størrelse, strekkode) varsles i bestilling, varer og fakturagjennomgang med den andre leverandørens pris omregnet per mengde.
- **Roller hos kunden:** administrator (legger til/fjerner brukere, endrer roller og alt annet) og ansatt. Minst én administrator per kunde.
- **Innkjøpskategorier** (Innstillinger → Kategorier, og i Kom i gang): hovedkategorier (Mat, Drikke, Emballasje, Rengjøring og hygiene, Driftsmateriell, Inventar, Annet) med underkategorier (Ferskt, Fryst, Tørrvarer …). Underkategori kan ha lagertype som settes på varen; hovedkategori kan merkes «telles og bestilles» (Inventar er av som standard). Valgfri regnskapskonto per hovedkategori. Restoq foreslår kategori fra varenavn og fakturaens tekst.
- **Logo:** merke B (påfyllingssirkel) + ordmerket «restoq» (Archivo ExtraBold som kurver). Komponenter i `app/logo.tsx`, favicon `app/icon.svg`, `app/apple-icon.png`. Logopakke (SVG, PDF, PNG, JPG, favicon) på `/brand/restoq-logopakke.zip`, generert med `scripts/logo/build.py`. Farger: #141A18 og #D2372B.
- **Kom i gang-veiviser** (Oversikt → «Start veiviseren», eller Innstillinger): 1) leverandører (manuelt eller lest fra fakturaer) og kategorier, 2) varer fra vareliste/lagerliste (Excel .xlsx eller CSV, mal: `/restoq-varemal.xlsx` med to grå eksempelrader merket «EKSEMPEL:» som hoppes over ved import, lages med `node scripts/make-template.mjs`) og/eller leverandørfakturaer (leses med Claude), med valg linje for linje, 3) beholdning: bruk antallene som første telling eller hopp over, 4) oppsummering.
- **Legg inn varer** manuelt, fra Excel/CSV eller fra faktura. En opplastet faktura leses av Claude (leverandør, linjer, priser, mva); nye varer opprettes og endrede priser oppdateres først etter godkjenning. Prisendringer lagres som prishistorikk på varen.

- Tekster som mangler oversettelse når en bruker ser dem, meldes til serveren og vises under **Utvikler → Oversettelser**. Der kan de oversettes eller rettes direkte (lagres i databasen og går foran ordboka), kopieres som oppgave, eller oversettes automatisk med Claude hvis `ANTHROPIC_API_KEY` er satt.

## Tilbakemeldinger, feillogg og utviklerside
- **«Gi tilbakemelding»** (knappen nede til høyre i appen): tekst, type, opptil 3 skjermbilder (krympes og renses for metadata i nettleseren) og automatisk kontekst – side, kunde, rolle, nettleser, versjon, siste feil og kall som feilet. Feil og «feil tall» varsles på e-post til utviklerne.
- **Feillogg**: feil på serveren (`instrumentation.ts`) og i nettleseren logges automatisk, lagres i 30 dager, like feil samles.
- **`/utvikler`** (admin og brukere med utviklerrolle): tilbakemeldinger med status, prioritet, tildeling, internt notat og «Kopier som oppgave» (ferdig beskrivelse til Claude Code eller en utvikler), feillogg, oversettelser og systemstatus.
- **Utviklerrolle** gis under Admin → Utviklere. En utvikler uten konto får en egen konto som bare ser `/utvikler`, ikke kundenes data.

## Kunder, brukere og roller
- **Kunde** (bar/restaurant) opprettes i `/admin` med e-post til leder. Lederen får midlertidig passord (på e-post hvis Resend er satt opp, ellers vises det i admin).
- **Leder** (`owner`): alt i appen, i tillegg innstillinger, varer, logo og farger, brukere, Tripletex, API-nøkler og godkjenning, sending og betaling av fakturaer.
- **Ansatt** (`staff`): teller, bestiller, tar imot varer, fører svinn og registrerer fakturaer og pakksedler.
- **Admin** (Restoq): kan åpne appen til hver kunde («Åpne app») og laste inn pilotdata.
- Hver kunde har egne data. Alle API-kall sjekker kunden mot innloggingen på serveren.

## Appen
Klientskriptet ligger i `public/restoq-app.js` og `public/restoq-app.css`, og er den samme koden som prototypen i Claude. Når siden har `<script id="boot">`, bruker den serveren (`/api/data`) og henter på nytt hvert 20. sekund, så alle ansatte ser samme tall.

### Beregning
- Har nå = talt − svinn siden telling − forbruk/uke ÷ 7 × dager siden telling + mottatt siden telling
- Forbruk/uke = manuelt, ellers faktisk forbruk per 100 000 kr i matsalg fra de to siste tellingene, ellers innkjøpshistorikk – ganget med forventet matsalg
- **Bestillingsfrekvens per lagertype** (standard: kjøl 3,5 d = 2×/uke, frys 7 d, tørr 14 d, romtemp. 14 d; kan endres under Innstillinger). Syklus = det største av frekvensen og leverandørens intervall mellom leveranser.
- Bestillingspunkt = forbruk/dag × (intervall + ledetid + sikkerhetsdager). Varen kommer på forslag først når tilgjengelig (lager + åpne ordre) er under bestillingspunktet.
- Mållager = forbruk/dag × min(holdbarhet, syklus + ledetid + sikkerhetsdager). Forslaget fyller opp til mållageret, rundet opp til pakningsstørrelse.
- Status: «Bestill nå» hvis dager igjen < ledetid + intervall, «Snart» hvis < + sikkerhetsdager.

### Oppstart for ny kunde
1. Leder legger inn leverandører (Innstillinger → Legg til leverandør) med leveringsdager og org.nr.
2. Varer importeres fra Excel/CSV (Varer → Importer varer). Kolonner: Leverandør, Varenr, Navn, Enhet, Pris, Lager, Kategori, Pakning, Holdbarhet, Forbruk per uke. Malen kan lastes ned i appen.
3. Første varetelling.
Pilotdata for About Contrasts ligger i `data/about-contrasts.json` og lastes inn fra `/admin`.

## Fakturaer og pakksedler
- Registreres i appen (fanen Faktura), via API v1, eller hentes fra Tripletex («Hent fra Tripletex» – leverandørfakturaer siste 60 dager, også EHF).
- **Trevei-matching** (`lib/invoices.ts`): faktura mot bestilling (antall og avtalt pris) og varemottak/pakkseddel (mottatt antall). Flagger fakturert mer enn mottatt, ikke bestilt, mottatt men ikke fakturert, ikke registrert mottatt, prisavvik over 2 % og ukjent vare. Totalbeløp eks. mva kontrolleres mot mottatt × avtalt pris (toleranse 1 %, minst 10 kr).
- Status: `kontroll` (ingen bestilling funnet) → `avvik` / `matchet` → `godkjent` → `sendt` (bilagsmottak i Tripletex) → `betalt` (lagt til betaling). Godkjenning med avvik krever kommentar. Alt logges i fakturaens historikk.
- Filer (PDF, PNG, JPEG, TIFF, WebP, EHF/XML, maks 10 MB) lagres i databasen. Filtypen sjekkes ut fra innholdet.

## Tripletex
Restoq er en *kommersiell integrasjon* (flere kunder). Det krever:
1. **Consumer token** fra Tripletex. Søk om integrasjon på developer.tripletex.no. Test i `api-test.tripletex.tech` først (`TRIPLETEX_ENV=test`). Godkjenning for produksjon tar ifølge Tripletex-utviklere typisk 2–3 uker. Sett `TRIPLETEX_ENV=prod` når den er godkjent.
2. Hver kunde lager et **employee token** i sin Tripletex (Brukerinnstillinger → API-tilgang, velg applikasjonen Restoq) og limer det inn under Innstillinger → Tripletex i appen. Tokenet krypteres med `SECRET_KEY` (AES-256-GCM). Kunden må ha tilleggsmodulen «Integrasjoner» i Tripletex (inkludert i noen pakker, tillegg i andre).
3. **Alternativ uten consumer token:** kunden kan i stedet lage et **API-token (JWT)** under Selskap → API-tokens i Tripletex (starter med `tlxr_`) og lime det inn samme sted. Restoq kjenner det igjen og bytter det inn via `POST /token/session/:createFromRefreshToken`. Tripletex beregner dette for interne integrasjoner (ett selskap/konsern), ikke kommersielle flerkunde-integrasjoner. Tokenet må være laget i samme miljø som `TRIPLETEX_ENV` peker mot (produksjonstokens virker ikke mot testmiljøet).

Endepunkter som brukes (`lib/tripletex.ts`):
| Formål | Kall |
|---|---|
| Øktnøkkel | `PUT /token/session/:create?consumerToken&employeeToken&expirationDate` (Basic Auth `0:<token>` i senere kall) |
| Test av kobling | `GET /token/session/>whoAmI` |
| Send faktura til bilagsmottak | `POST /ledger/voucher/importDocument` (multipart, PDF/PNG/JPEG/TIFF/EHF) |
| Hent leverandørfakturaer | `GET /supplierInvoice?invoiceDateFrom&invoiceDateTo` |
| Godkjenn | `PUT /supplierInvoice/{id}/:approve` |
| Legg til betaling | `POST /supplierInvoice/{id}/:addPayment?paymentType=…` |

**Må verifiseres i Tripletex-testmiljøet før produksjon:** HTTP-metode og parametre for `:approve` og `:addPayment` (særlig hva `paymentType` skal være – settes med `TRIPLETEX_PAYMENT_TYPE`), og feltnavn i svaret fra `/supplierInvoice`. Restoq bokfører ikke selv: fakturaen bokføres (konteres) i Tripletex. Utbetaling krever at banken er koblet til Tripletex.

## Kom i gang fra Tripletex (oppstart for nye kunder)
Når kunden har koblet til Tripletex, viser Kom i gang-veiviseren (steg 1 og 2) «Hent fra Tripletex»:
1. Restoq henter leverandørfakturaene for de siste 4, 6, 8 eller 12 ukene (`GET /api/tripletex/oppstart?uker=8`): bokførte fakturaer fra `GET /supplierInvoice` (med kontoene de er bokført på, `voucher(postings(account))`) og bilag i bilagsmottaket (`GET /ledger/voucher/>voucherReception`).
2. Fakturaene grupperes per leverandør (org.nr., ellers navn) med antall, sum, siste dato og kostnadskontoer. Leverandører bokført på kontoklasse 4 (varekostnad), eller som allerede er registrert i Restoq, er krysset av på forhånd.
3. Valgte fakturaer hentes én og én (`POST /api/tripletex/oppstart/les`, tre om gangen): EHF hvis den finnes, ellers vedlegget på bilaget, ellers `GET /supplierInvoice/{id}/pdf`. Dokumentet lagres i Restoq og leses med Claude (samme grense: 150 per kunde per døgn).
4. Resultatet går inn i veiviseren som opplastede fakturaer: nye leverandører foreslås med org.nr., adresse og kontonummer, og varene havner i tabellen med avkrysning.
Logikken ligger i `lib/ttx-onboard.ts`. Feltnavn og BETA-endepunkter (`/supplierInvoice`, `/pdf`) må verifiseres i testmiljøet.

### Testkunde med egen Tripletex-testkonto
- Admin → Kunder → «+ Testkunde for Tripletex» lager en tom kunde med én administrator (midlertidig passord vises hvis e-post ikke er satt opp).
- Lag en gratis testkonto på api-test.tripletex.tech. Den gir både consumer token og employee token.
- Logg inn som testbrukeren → Innstillinger → Regnskap → «Testkonto fra Tripletex»: lim inn begge. Kunden kobles da alltid mot testmiljøet, uansett `TRIPLETEX_ENV`, og consumer token lagres kryptert per kunde (`integrations.info.ck`, sendes aldri til nettleseren).
- Legg noen leverandørfakturaer inn i testselskapets bilagsmottak (eller bokfør dem), og kjør Kom i gang → «Hent fra Tripletex».

## API v1 (for skannere, EDI og andre systemer)
Se `/api-dokumentasjon`. Nøkler lages av leder under Innstillinger → API-nøkler (`Authorization: Bearer rq_…`, bare hash lagres).
- `POST /api/v1/invoices`, `GET /api/v1/invoices[?status=]`, `GET /api/v1/invoices/:id`
- `POST /api/v1/packing-slips` (med `"receive": true` registreres varemottaket)
- `GET /api/v1/orders[?status=]`, `GET /api/v1/items`

## Miljøvariabler (Render → Environment)
| Navn | Beskrivelse |
|---|---|
| `DATABASE_URL` | Postgres. Neon, region AWS Frankfurt: «pooled connection string» med `sslmode=require` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Restoq-administrator (opprettes ved oppstart, minst 10 tegn) |
| `SECRET_KEY` | Minst 32 tegn. Krypterer Tripletex-nøkler. Ikke bytt etter at kunder har koblet til |
| `APP_URL` | `https://restoq.no` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Valgfri. Redirect: `https://restoq.no/api/auth/google/callback`. Bare brukere som finnes i Restoq slipper inn |
| `RESEND_API_KEY` / `MAIL_FROM` | E-post (invitasjoner, henvendelser). Domenet restoq.no må bekreftes hos Resend |
| `LEADS_EMAIL` | Mottaker av henvendelser fra forsiden (ellers `ADMIN_EMAIL`) |
| `TRIPLETEX_CONSUMER_TOKEN` / `TRIPLETEX_ENV` / `TRIPLETEX_PAYMENT_TYPE` | Tripletex (se over) |
| `ANTHROPIC_API_KEY` | Valgfri. Slår på automatisk lesing av fakturaer (PDF, bilde, EHF) og automatisk oversettelse på utviklersiden. Maks 150 fakturalesinger per kunde per døgn |
| `RESTOQ_INVOICE_MODEL` / `RESTOQ_AI_MODEL` | Valgfri. Modell for fakturalesing (standard claude-sonnet-5-5) og oversettelse (standard claude-haiku-5-5) |
| `LEGAL_ENTITY` / `LEGAL_ORGNR` / `PRIVACY_CONTACT` | Selskapet bak Restoq, vises i bunntekst og personvernerklæring |

Tabellene opprettes automatisk første gang appen kobler til databasen.

## Publisering
1. Opprett repo `capa79/restoq` på GitHub og push.
2. Neon: nytt prosjekt `restoq` i AWS Frankfurt, kopier pooled connection string.
3. Render: New → Blueprint → velg repoet (leser `render.yaml`). Fyll inn miljøvariablene.
4. Domene: Render → Settings → Custom Domains → `restoq.no` og `www.restoq.no`, og legg inn DNS-postene Render viser hos domeneleverandøren.
5. Google Cloud: OAuth-klient med redirect over. Resend: bekreft restoq.no.

## Import av lagerbeholdning (Excel, ODS, CSV)
Varetelling → «Importer beholdning fra Excel/CSV» (starter en ny telling) eller «Importer fra Excel/CSV» i en pågående telling. Filtyper: .xlsx/.xlsm og .ods leses på serveren (`/api/import/sheet`: exceljs, ellers `lib/xlsx-lite.ts`, som også leser OpenDocument), CSV i nettleseren. Kolonnene gjettes (varenummer, varenavn, leverandør, antall, utløpsdato) og kan rettes. Radene kobles til varene på varenummer (og leverandør hvis oppgitt), ellers navn; rader uten treff listes. Samme vare på flere rader legges sammen; tidligste utløpsdato brukes. Ingenting lagres før brukeren bekrefter, og tellingen må fortsatt fullføres og signeres. Gammel .xls og Numbers må lagres som .xlsx eller CSV først (brukeren får beskjed).

**AI-hjelp** (krever `ANTHROPIC_API_KEY`, `POST /api/import/ai`, `lib/ai-stock-import.ts`, maks 40 per kunde per døgn): finner kolonnene automatisk når Restoq ikke kjenner igjen overskriftene, og «Finn resten med AI» kobler rader uten treff til varer (forkortelser, størrelser, varenummer med/uten nuller). Claude får kolonnenavn, de første radene, radene uten treff og varelista (id, leverandørkode, varenr, navn, enhet). Hvert forslag merkes sikker/trolig/usikker med begrunnelse og eventuell advarsel om ulik enhet; sikre og trolige er forhåndsvalgt, usikre må velges. Ukjente vare-id-er og kolonner forkastes på serveren. Modell: `RESTOQ_IMPORT_MODEL` (ellers samme som fakturalesing).

## Dato for startbeholdningen
- Første telling fra fil (Kom i gang steg 3 og Varetelling → «Importer beholdning») krever at brukeren fyller inn **dato for varebeholdningen** (ingen standardverdi, ikke fram i tid).
- Beregningen (`compute()` i `public/restoq-app.js`) tar bare med varemottak og avskrivninger med dato **etter** tellingsdatoen. Leverandørfakturaer påvirker aldri beholdningen direkte; varer kommer inn via varemottak/pakkseddel. Fakturaer og varemottak på eller før første telling er dermed med i de talte antallene og regnes ikke inn på nytt.
- Fakturalista merker fakturaer datert på eller før første telling med «før første telling».

## Varer uten leverandør (første registrering)
- Kom i gang: en vareliste uten leverandørkolonne legges inn «Uten leverandør – kobles senere» (standard), med antallene som første telling. Varetelling → «Importer beholdning» kan også opprette nye varer for rader uten treff (standard når kunden ikke har varer).
- Varene får plassholder-leverandøren `UTEN` (`NO_SUP` i `public/restoq-app.js`, opprettes ved behov i innstillingene). Den vises ikke i bestilling, leveringskalender eller fakturavalg, og sjekklisten viser «Koble varer til leverandør».
- Kobling etterpå: Varer (og Bestill) → «Koble til leverandør» viser varene uten leverandør med forslag fra registrerte fakturaer (samme varenummer eller navn), valg per vare eller for alle viste. Leses fakturaer i Kom i gang, kobles fakturalinjer fra en ekte leverandør automatisk til varen uten leverandør (samme varenr eller navn, ett treff) – varenummer og pris fylles inn. Vare-id-en beholdes, så tellinger og historikk følger med. Når ingen varer er igjen, fjernes plassholderen.
- Dialogen kobler **linje for linje**: per vare velges leverandør og eventuelt artikkel (fakturalinje fra leverandøren, søkbar liste med varenr, tekst og pris; forslaget er forhåndsutfylt). «Bekreft» lagrer raden med en gang og fjerner den fra lista; «Bekreft alle valgte» lagrer resten etter et ekstra trykk. Valgt artikkel gir varenr (når varen mangler eget) og pris (når varen mangler pris).
- **Foreslå med AI** i samme dialog (krever `ANTHROPIC_API_KEY`, `POST /api/import/ai-suppliers`, `lib/ai-supplier-match.ts`, maks 30 kall per kunde per døgn, 150 varer per kall): for varer uten sikkert forslag (samme varenr) sammenligner Claude med fakturalinjene (nyeste per leverandør og vare, maks 2500) og med varene som allerede ligger hos hver leverandør (maks 40 navn per leverandør). Svar per vare: leverandør, fakturalinje, sikker/trolig/usikker, begrunnelse og advarsel ved ulik størrelse/enhet. «Sikker» krever en fakturalinje; uten grunnlag gis ingen leverandør (ingen gjetting ut fra merkenavn). Sikre og trolige forslag forhåndsvelges; varenr og pris fra fakturalinjen fylles inn bare når linjen er samme vare. Ukjente vare-id-er, leverandører og linjer forkastes på serveren.

## Personal: Personal-agent og kontraktsautomat (tilleggsmodul, bare kundens administrator)
Fanen **Personal** har sidene Vaktplan (Planday), **Kontroll**, **Ansatte** og **Kontraktsautomat**. Modulen er på som standard og kan slås av per kunde i `/admin` → Kunder → kunden → Tilleggsmoduler (`orgs.modules.hr`). Kundens administrator (rolle `owner`) har alle sidene. Andre brukere får **Vaktplan** (`staff`), **Kontroll** (`hr:kontroll`), **Ansatte** (`hr:ansatte`) og **Kontraktsautomat** (`hr:kontrakt`) hver for seg i tilgangstabellen (Innstillinger → Brukere, kolonnegruppen Personal; `lib/perms.ts`). Restoq-admin som har åpnet appen som kunden har ikke tilgang, fordi registeret har lønn og sykefravær. API-ene sjekker siden de hører til (`hrUser(req, write, need)` i `lib/hr/store.ts`): Kontroll = `check`, `agent`, `ask`; Ansatte = sletting og «Hent fra Planday»-listen; Kontraktsautomat = `contract`; Ansatte eller Kontraktsautomat = lagre ansatt, `pull`, `describe`, `sync`; innstillingene (`PUT /api/hr`) bare administrator. Alle med minst én side kan lese registeret (`GET /api/hr`) – også Kontraktsautomaten viser lønn. Den ukentlige e-posten går til administratorene og brukere med Kontroll. Klientkoden ligger i `lib/hr/client.js` og sendes fra `/app/personal-modul.js` bare til dem med tilgang; alle API-er under `/api/hr` avvises for andre (`lib/api-auth.ts` og `hrUser()` i `lib/hr/store.ts`). Fanen Personal vises nå også uten Planday for administratorer (`BOOT.hr`); vaktplanen krever fortsatt Planday (`BOOT.staffPlan`).
- **Lagring:** docs, col `hr` (`settings`, `emp:<id>`, `run:<id>` – de 20 siste kontrollene). Col `hr` holdes utenfor `/api/data` og utenfor «Nullstill kontoen».
- **Ansatte** (`lib/hr/types.ts`): personalia (ikke personnummer), stilling, ansettelse (fast/midlertidig med grunnlag etter aml. § 14-9 (2)), arbeidstid, lønn, prøvetid, oppsigelsestid, ferie/pensjon/forsikring, skriftlige avtaler (søn- og helgedager etter § 10-8 (4), gjennomsnittsberegning etter § 10-5 (1)), Planday-ID, arbeidsavtale (laget/signert), medarbeidersamtaler og sykefravær med oppfølging (datoer og grad – aldri diagnose). «Hent fra Planday» legger inn de som har vakter de siste åtte ukene. Sletting krever passord.
- **Kontroll** (`POST /api/hr/check`, ingen AI): henter vaktene fra Planday (2–26 uker bakover, 0–4 uker fram, i biter på 56 dager), kobler dem til registeret (Planday-ID, ellers navn) og sjekker i `lib/hr/rules.ts`: 13 t per 24 t og 48 t per uke (§ 10-6 (8)), overtid 10/25/200 t (§ 10-6 (4)) eller 20/50/300 t etter avtale med tillitsvalgte (§ 10-6 (5)), daglig arbeidsfri 11 t (§ 10-8 (1), ned til 8 t etter § 10-8 (3)), ukentlig arbeidsfri 35 t (§ 10-8 (2), ned til 28 t), fri følgende søn- og helgedag (§ 10-8 (4); arbeid fra kl. 18 dagen før til kl. 22 regnes med, jul-/påske-/pinseaften fra kl. 15, § 10-10; 1. og 17. mai er likestilt med søndag), og under 18 år (8 t per dag og 40 t per uke, § 11-2 (3); arbeid kl. 23–06 og 21–23, § 11-3). Helgedagene regnes ut i `lib/hr/holidays.ts`. Planlagte vakter fram i tid merkes «planlagt vakt», så de kan rettes før de skjer. Pauser regnes som arbeidstid (forsiktig kontroll). `lib/hr/obligations.ts` sjekker registeret: oppfølgingsplan innen 4 uker og sendt sykmelder, dialogmøte 1 innen 7 uker (helt borte), oppdatert plan til NAV før dialogmøte 2 (26 uker) (§ 4-6), arbeidsgiverperioden 16 dager (ftrl. § 8-19), skriftlig arbeidsavtale innen 7 dager (§ 14-5), avtaler fra før 1.7.2024 (§ 14-6), prøvetid høyst 6 måneder / halve midlertidige ansettelsen og utløp (§ 15-6), midlertidig ansettelse uten grunnlag, varsel én måned før fratreden etter mer enn ett år og 3/4-årsregelen (§ 14-9 (7)), deltidsansatte som jobber mer enn avtalt (§ 14-4 a, indikasjon), medarbeidersamtale (**intern rutine – ikke lovpålagt**, intervall i innstillingene), og virksomhetens plikter (verneombud § 6-1, HMS-opplæring § 3-5, yrkesskadeforsikring, tjenestepensjon). Funn: brudd / frist / varsel / info, med lovhenvisning.
- **Personal-agenten** (`POST /api/hr/agent`, `lib/hr/agent.ts`, maks 10 per døgn): Claude får funnene (ansatte som A1, A2 …, ingen navn) og lager prioritert handlingsplan med frister, forslag til endringer i vaktplanen og utkast (innkalling, varsel). Claude kan ikke legge til funn. «Spør om arbeidsmiljøloven» (`POST /api/hr/ask`, maks 30 per døgn) svarer med siste kontroll som anonymisert kontekst.
- **Ukentlig kjøring:** `/api/cron` kjører kontrollen mandager (første kjøring, to uker bakover og fram, `lib/hr/weekly.ts`) og sender e-post til kundens administratorer når det finnes brudd eller frister. Kan slås av i innstillingene. `?bare=personal` kjører med en gang.
- **Kontraktsautomat** (`lib/hr/contract.ts`, ingen AI i avtalen): velg ansatt eller lag ny, fyll inn feltene (mangler vises fortløpende), «Lagre og lag avtale». Oppsett og tekst følger kundens egne Word-kontrakter («Standard fast arbeidsavtale» / «Midlertidig arbeidsavtale»): logoen fra whitelabel-profilen øverst, sentrert tittel, partstabeller for arbeidsgiver og arbeidstaker (Fødsels-/D-nr. og kontonummer står tomme og fylles inn for hånd – lagres aldri), klausulen om arbeids- og oppholdstillatelse, 14 nummererte punkter (tiltredelse/varighet, arbeidssted, arbeidet, ferie, oppsigelse, lønn/tips/goder, pensjon, arbeidstid, kompetanseutvikling, prøvetid, arbeidsreglement, taushet, biverv, personopplysninger) og signaturfelt; A4, Calibri 11, samme marger som malen. Lovhenvisningene i malen er kontrollert og rettet (bl.a. § 15-6 tredje ledd om prøvetid ved midlertidig ansettelse, §§ 12-1 og 12-8, ferieloven § 11 nr. 3, ftrl. § 8-19), og avtalen har i tillegg tariffavtale-linjen og reglene for skolepliktige som § 14-6 / kap. 11 krever. «Variabel arbeidstid» på den ansatte gir garantert stillingsprosent, referansetimer og varslingsfrist (§ 14-6 (1) j og m). Faste vilkår (lønningsdag, timer i 100 %, jobbmat per skift, personalrabatt, opplæringssystem, timer før/etter åpningstid, varslingsfrist, oppsigelsesfrist i midlertidig ansettelse) ligger i `settings.contract` (Kontroll → Innstillinger → Arbeidsavtalen). Språk: norsk, engelsk, eller norsk med engelsk sammendrag til slutt (med forbehold om at den norske teksten gjelder, som i malen). `GET /api/hr/contract/<id>?format=html|docx|check&lang=nb|en|both` – utskriftsside (lagres som PDF) eller Word (.docx bygget med jszip); `&preview=1` er forhåndsvisningen i appen (i en shadow-root) og registreres ikke. Kontrollen stopper ugyldig prøvetid og manglende grunnlag for midlertidig ansettelse. «Foreslå beskrivelse med AI» (`POST /api/hr/describe`, maks 40 per døgn). Arbeidsgiver (navn, org.nr., adresse, arbeidssted, signerer) fylles inn fra kunden og Enhetsregisteret første gang og kan rettes under Kontroll → Innstillinger.
- **Ingen endring i Planday eller Tripletex uten passord** (`lib/write-guard.ts`): alle skrivende kall mot Tripletex (`ttx()`) og Planday (`withPlanday().write`) går gjennom `guardWrite()`, som stopper kallet med mindre forespørselen kjører i `withWriteScope()` og `requirePassword()` har godkjent passordet i samme forespørsel. DELETE stoppes alltid – Restoq sletter ingenting i andre systemer. Hvert skrivende kall logges i hendelsesloggen («endret i Tripletex/Planday» med hva og hvem). Skriverammen brukes bare av `POST /api/hr/sync/[id]` og `POST /api/invoices/[id]/[action]`. Dialogen for Planday/Tripletex viser en oppsummering av nøyaktig hva som opprettes, kobles eller endres før brukeren bekrefter med passord.
- **Kontonummer i ansattkortet**: feltet «Kontonummer (lønn)» under Arbeidstaker. Kontrolleres med modulus 11, lagres kryptert (`bankAccountEnc`, `lib/crypto.ts`) og bare de fire siste sifrene (`bankAccountLast4`) sendes til nettleseren. Dekrypteres bare når arbeidsavtalen lages (raden «Kontonr. (lønn)»). Fødsels-/D-nummer lagres fortsatt ikke.
- **Innstillinger** (⚙ øverst til høyre) er delt i seksjoner: Stedet (logo/farger, kapasitet og åpningstider), Innkjøp og prognoser (bestillingsfrekvens, forventet salg, salg per uke), Brukere og tilganger, Integrasjoner (Planday, regnskap, Easytable, hvelv, API-nøkler) og System og data (sikkerhetskopi, nullstilling). `go('oppsett:integrasjoner')` o.l. åpner riktig seksjon.
- **Tilgangstabellen** (Innstillinger → Brukere og tilganger): kompakt – forklaringen ligger bak «Hva betyr kolonnene?», administratorer vises som «Har tilgang til alt», «Sist inne» står under navnet, og passord/fjerning ligger bak «Mer ▾». På smal skjerm blir brukerkolonnen stående mens tilgangene rulles sidelengs.
- **Kontraktsautomaten henter fra ansattkortet**: velg ansatt → oppsummering av opplysningene som brukes og hva som mangler → «Endre i ansattkortet» (der gjøres også «Hent fra Planday / Tripletex»). «Lag og lagre avtalen (Word)» (`POST /api/hr/contract/[id]`) lager Word-filen, lagrer den på den ansatte (`documents`, filer med id «hr-…» som bare kan leses via `GET /api/hr/documents/[id]?file=` med tilgang til Ansatte eller Kontraktsautomat) og laster den ned. Den signerte avtalen lastes opp (PDF/bilde/Word, `POST /api/hr/documents/[id]`) med signeringsdato. Filene slettes når den ansatte slettes, men ikke ved «Nullstill kontoen».
- **Personal bruker bare Planday for ansatte** (`HR_TRIPLETEX = false` i `lib/hr/sync.ts`): ingen søk, kobling, henting eller oppdatering av ansatte mot Tripletex (koden er beholdt). Fra Planday hentes navn, e-post, mobil (med landsprefiks), adresse, startdato og stilling (HR API), fødselsdato (spesialfelt: `?special=BirthDate`, krever tilgangen `birthdate:read`), timer per uke og stillingsprosent fra `workHours` (timer per måned × 12 / 52, mot timer i 100 % stilling) og timelønn fra Pay API (`/pay/v1.0/payrates/employees/{id}`, krever `payrates:read`; ved ulike satser per ansattgruppe foreslås den høyeste med merknad). Mangler tokenet en tilgang, hentes resten med en merknad som sier nøyaktig hvilken (tilgangene leses fra tilgangstokenet, `tokenScopes()` i `lib/planday.ts`). Personal → Kontroll → Innstillinger viser «Tilganger i Planday» (`GET /api/hr/planday/tilganger`). Tilgangene følger tokenet fra da appen ble koblet til i Planday: legges tilganger til senere, må appen kobles til på nytt og det nye tokenet limes inn i Restoq. Ansettelsesform finnes ikke i Planday. Ansattkortet i Restoq holdes oppdatert fra Planday: «Hent nye fra Planday» lager ansattkort med navn, e-post, mobil, adresse, fødselsdato, startdato og stilling (hopper over dem som allerede er koblet); «Oppdater ansattkort fra Planday» (`GET /api/hr/pull/alle`) sammenligner alle koblede ansattkort med Planday og lagrer valgte felt (tomme felt i Restoq forhåndsvalgt, ulike verdier velger brukeren); «Hent fra Planday» i ansattkortet lagrer valget rett i kortet. Alt dette leser bare i Planday.
- **Hent fra Planday / Tripletex** (Tripletex-delen er slått av, se over) (`lib/hr/pull.ts`, `POST /api/hr/pull`, bare lesing): knappen i ansattskuffen og i kontraktsautomaten finner personen (lagret kobling, ellers søk på e-post og navn – automatisk bare ved ett treff med samme e-post, ellers velger brukeren) og viser én rad per felt med verdien i Restoq, Planday og Tripletex. Felt med ulike verdier merkes «ulik», og brukeren velger kilde per felt (tomme felt i Restoq foreslås fylt fra Planday for kontakt/stilling og fra Tripletex for ansettelse, stillingsprosent, lønn og yrkeskode). Planday: `GET /hr/v1.0/employees/{id}` (navn, e-post, mobil, adresse, fødselsdato, ansatt fra, stillingstittel). Tripletex: `GET /employee/{id}` med bare navn, e-post, mobil, fødselsdato og adresse (aldri fødselsnummer eller kontonummer) og siste `/employee/employment` med gjeldende stillingsdetaljer (fast/midlertidig, stillingsprosent, time-/årslønn, yrkeskode). Skjemaet fylles, men ingenting lagres før brukeren lagrer; da lagres også koblingen (`plandayId`, og `tripletexId` via `tripletexLink` bare hvis den ansatte ikke var koblet fra før).
- **Planday og Tripletex fra registeret** (`lib/hr/sync.ts`, `GET/POST /api/hr/sync/<id>`): etter lagring av en ansatt (Ansatte eller Kontraktsautomaten) spør Restoq om den ansatte skal opprettes/oppdateres i Planday og/eller Tripletex – bare når noe mangler der eller er endret siden sist. Knappen «Oppdater i Planday / Tripletex …» i ansattskuffen gjør det samme. Dialogen viser feltene som sendes (med «endret» siden forrige sending), mulige dubletter (søk på e-post og navn) med valget «Koble til» i stedet for «Opprett ny», og valg for avdeling/ansattgrupper (Planday) og avdeling, arbeidstidsordning, yrkeskode, fødselsnummer og kontonummer (Tripletex). Ingenting sendes før administratoren bekrefter med passord (`requirePassword`). Fødselsnummer og kontonummer sendes rett til Tripletex og lagres aldri i Restoq. Planday: `POST /hr/v1.0/employees` (navn, e-post/brukernavn, mobil, adresse, fødselsdato, ansatt fra, stillingstittel, avdeling, grupper; uten e-post blir det et utkast) og `PUT /hr/v1.0/employees/{id}?useValidation=false` (avdeling, grupper, e-post og mobil endres ikke). Krever tilgangene `employee:create` og `employee:update` (og gjerne `employeegroup:read`) – tilganger kan ikke legges til en eksisterende Planday-app, så det trengs en ny app. Tripletex: `POST /employee` (userType `NO_ACCESS`), `POST /employee/employment` og `POST /employee/employment/details` (ORDINARY, PERMANENT/TEMPORARY, HOURLY_WAGE/MONTHLY_WAGE, stillingsprosent, timelønn/årslønn, arbeidstidsordning, yrkeskode slått opp i `/employee/employment/occupationCode`); oppdatering = `PUT /employee/{id}` med versjon, nye datoer på ansettelsesforholdet og nye stillingsdetaljer fra valgt dato når stilling/lønn er endret. Krever produksjonsnøkkel (consumer token) for ekte regnskap – med testkonto havner alt i testmiljøet. ID-ene lagres på den ansatte (`plandayId`, `tripletexId`, `tripletexEmploymentId`), og det som ble sendt lagres som `sync.<system>.snap`. Testet mot en lokal etterligning av begge API-ene, ikke mot ekte kontoer.
- **Vis meg rundt:** egen omvisning for Personal (`HR_TOUR` i `lib/hr/client.js`, også på Vaktplan for administratorer).

## Slette kunder (arkiv)
Admin → Kunder → kunden → «Slett kunden» arkiverer kunden (`orgs.archived_at`): brukerne logges ut og kan ikke logge inn (passord, Google og API-nøkler avvises), stedets side (/v/…) forsvinner, og automatisk henting fra Tripletex/Planday stopper. Alle data beholdes. Admin → Arkiv viser slettede kunder med «Gjenopprett» og «Slett permanent» (skriv kundens navn; sletter kunden, brukerne og alle data). Alt logges i hendelsesloggen.

## Nullstill kontoen
Innstillinger → «Nullstill kontoen» (bare administrator). Sletter leverandører, varer, tellinger, bestillinger, avskrivninger, fakturaer, pakksedler, innstillinger og opplastede filer (`POST /api/reset`, i én transaksjon). Brukere, logo/farger, stedets side og personalregisteret beholdes; Tripletex/Planday kobles fra bare hvis det krysses av. Krever avkrysning og passord (`requirePassword`, maks 5 feil per 15 min), og logges i hendelsesloggen.

## Revisjon av leverandører og priser (AI)
- Oversikt (når det finnes leverandører, minst 10 varer og minst 3 fakturaer/bestillinger) og Leverandører har kortet «Revisjon av leverandører og priser». «Kjør revisjon» (bare leder, maks 5 per døgn) sender et sammendrag av kundens egne tall til `POST /api/audit` (`lib/ai-supplier-audit.ts`).
- Revisjonen skrives på språket brukeren har valgt (lagres som `lang`). Åpnes den på et annet språk, oversettes den med Claude (`POST /api/audit/translate`, maks 20 per kunde per døgn) og lagres i `tr[språk]`, så det skjer bare én gang. Teksten fra Claude er merket `translate="no"`.
- Sammendraget (`auditDataset()` i appen, siste 120 dager): leverandører med leveringsdager, intervall, ledetid, avtalte gebyrer, antall bestillinger/fakturaer/leveringsdager, innkjøp, frakt/gebyrer fra fakturalinjer; de 180 viktigste varene med pris, pris per liter/kilo, forbruk, lagertype, holdbarhet, prishistorikk og samme vare hos andre leverandører; avskrivninger per leverandør.
- Claude svarer med oppsummering, anslått besparelse per måned, tiltak (leveringsfrekvens, samordning, pris, gebyrer og frakt, avtale, svinn), forslag til leveringsrytme, prissammenligninger og datahull. Ingen markedspriser – bare kundens egne tall; besparelser er anslag.
- Rapporten lagres i `docs` (col `audits`) og vises under `#revisjon` med historikk, avkryssing av tiltak («Gjort») og sletting (bare leder).

## P/L-analyse (tilleggsmodul, bare kundens administrator)
- På som standard for alle kunder; kan slås av per kunde i `/admin` → Kunder → kunden → **Tilleggsmoduler**. Bare brukere med rollen administrator (`owner`) hos kunden ser fanen **P/L** – ikke ansatte, og ikke Restoq-admin som har åpnet appen som kunden. Modulen nevnes ikke på forsiden eller i API-dokumentasjonen.
- Klientkoden ligger i `lib/pl/client.js` (ikke i `public/`) og sendes fra `/app/pl-modul.js` bare til brukere med tilgang. Alle API-er under `/api/pl` svarer 404 for andre. Analysene lagres i `docs` (col `pl`) og holdes utenfor `/api/data`; originalfilene lagres i `files` med id `pl-…` og kan ikke hentes via `/api/files` eller fakturalesingen.
- **Innlesing:** PDF, Excel (.xlsx/.xlsm/.ods) eller CSV (maks 10 MB, 10 per døgn) leses av Claude til linjer per konto og periode (`lib/pl/extract.ts`), eller hentes per måned fra Tripletex (`GET /balanceSheet`, kontoklasse 3–8, maks 24 måneder – feltnavn må verifiseres i testmiljøet).
- **Beregning** (`lib/pl/compute.ts`, ingen AI): kontoene grupperes etter Norsk Standard kontoplan (NS 4102, `lib/pl/groups.ts`) – kontonummeret avgjør, ellers navnet. Summer (driftsinntekter, bruttofortjeneste, EBITDA, driftsresultat, resultat før skatt) og nøkkeltall (varekost %, lønn %, prime cost %, lokaler %, marginer, mat/drikke når minst 90 % er delt) regnes ut i kode og kontrolleres mot summene i dokumentet.
- **Forklaring** (`lib/pl/explain.ts`): Claude forklarer hver post, sum og nøkkeltall ut fra tallene, kommenterer enkeltkontoer, foreslår tiltak og spørsmål til regnskapsføreren. Ingen bransjesnitt som fakta. Varekostnaden sammenlignes med leverandørfakturaer registrert i Restoq. «Spør om tallene» gir fritekstsvar (40 per døgn). Forklaringen skrives på brukerens språk.
- **Oppstilling** (`lib/pl/report.ts`): linjene følger P/L-malen (salg netto med andel servering 25 % / take away 15 % mva, varekostnad, bruttofortjeneste, lønn, lokaler, andre driftskostnader, sum driftskostnader, EBITDA, avskrivninger, EBIT, finans, resultat før skatt) med prosent av salget under hvert resultat. Disposisjonen følger About Contrasts sin P/L: perioder som kolonner, sumkolonne til slutt (først på mobil), seksjoner der kontoene kan foldes ut, og en egen nøkkeltalltabell. Farger fra kundens profil (topplinje og aksentfarge). Kroner eller hele tusen. **Last ned Excel** (`/api/pl/<id>/xlsx`) gir samme oppstilling i kundens farger, med kontolinjene i grupper som kan foldes sammen.
- **Rette kommentarer og oppfølgingsspørsmål** (`lib/pl/edits.ts`, `POST /api/pl/<id>/comment`): administratoren kan rette, slette eller legge til oppsummering, funn, forklaring per post, kommentar per konto, tiltak, spørsmål til regnskapsfører og merknader (✎). Rettelsene lagres for seg (`doc.edits`) med navn og tidspunkt, vises som «Rettet av …», og originalteksten fra Claude kan vises og tilbakestilles. 💬 stiller et oppfølgingsspørsmål til en bestemt kommentar (`POST /api/pl/<id>/ask` med `about`); svaret vises under kommentaren og kan brukes som ny kommentar (Claude skriver «Rettet kommentar: …» når kommentaren var feil). Claude får rettelsene med i nye svar og ny forklaring; rettelser av faste nøkler (oppsummering, poster, kontoer) og egne tillegg beholdes når forklaringen lages på nytt.
- **Utskrift og eksport:** «Skriv ut / PDF» (`/app/pl-utskrift/<id>`) er en utskriftsside i kundens farger (A4 liggende) med oppstilling, nøkkeltall og kommentarer – velg «Lagre som PDF» i utskriftsvinduet; valg for kontoer, kommentarer, oppfølgingsspørsmål og tusen kr. «Excel» har i tillegg arket «Kommentarer». «CSV» (`/api/pl/<id>/csv`) har semikolon, desimalkomma og UTF-8 med BOM.
- **Varelager** (`lib/pl/stock.ts`, `/api/pl/<id>/stock`): varelagerets verdi ved slutten av hver periode (og inngående varelager) kan lastes opp som lagerliste i Excel/CSV (kolonnene gjettes og kan rettes; verdi per vare eller antall × pris; mat/drikke fra kategori), hentes fra en fullført varetelling i Restoq (signert verdi) eller skrives inn. Oppstillingen får seksjonen «Varelager»: varelager ved start og slutt, innkjøp (varekostnad uten bokført beholdningsendring, f.eks. 4090/4990), endring i varelager, varekostnad korrigert for varelager (innkjøp + start − slutt), i % av salg, og lagerdager (varelager ÷ varekostnad per dag). Sumkolonnen bruker start i første og slutt i siste periode. Claude får tallene med i forklaringen. Gjelder også utskrift, Excel og CSV.
- Kontoer kan flyttes til en annen post (og merkes mat/drikke); summene regnes ut på nytt, og forklaringen merkes som utdatert til den lages på nytt.
- Modell: `RESTOQ_PL_MODEL` (ellers som revisjonen/fakturalesingen).

## Hvorfor stoppet serveren? (`lib/runtime.ts`)
- Hver oppstart noteres (`runtime_boots`, versjon fra `RENDER_GIT_COMMIT`), og tunge jobber (fakturalesing, Tripletex-oppstart, AI-import) noteres mens de pågår (`runtime_jobs`, med filstørrelse og minnebruk). SIGTERM noteres som pen avslutning. Høyeste minnebruk lagres jevnlig.
- 30 sekunder etter oppstart (Render bytter uten nedetid) sammenlignes med forrige oppstart: ny versjon → «deploy», samme versjon og pen avslutning → «restart» (dvale/omstart), ellers → «crash» (trolig tom for minne). Resultatet lagres i `runtime_restarts` med avbrutte jobber, og krasj/avbrutte jobber skrives i feilloggen (Utvikler → Feillogg).
- `GET /api/health` (offentlig) svarer når serveren er oppe. `GET /api/health/why?since=<ISO>` gir siste omstart etter tidspunktet med kundens avbrutte jobber.
- Appen (`apiWithRecovery`): ved HTTP 502/503/504 uten svar fra Restoq venter den til serveren er oppe, viser hvorfor lesingen ble avbrutt og prøver én gang til. Feiler det igjen, står forklaringen på raden.

## Sikkerhet
- Passord: scrypt (N=2^15, r=8, p=1) med salt. Sesjoner 30 dager, bare hash av nøkkelen lagres.
- Etter 8 feil på samme e-post eller 30 fra samme IP stenges innlogging i 15 minutter.
- Alle endringer krever samme opphav (vern mot CSRF). Oppsett kan bare endres av leder.
- Kontaktskjema med honningkrukke og grense per IP.

## Lokalt
```
npm install
cp .env.example .env.local   # fyll inn
npm run dev
```

## Planday (omsetningsplan og faktisk omsetning)

Restoq leser daglige omsetningsbudsjetter (`GET /revenue/v1.0/budgets`) og daglig omsetning (`GET /revenue/v1.0/revenue`) fra Planday Open API og viser dem i kalenderen på Oversikt, sammen med bestillingsfrister og leveranser.

Oppsett:
1. Opprett én Planday-app for Restoq (i en Planday-portal: Innstillinger → API-tilgang → Opprett app) med tilgangene `revenue:read` og `department:read`. App-ID-en settes som `PLANDAY_CLIENT_ID` i Render. `SECRET_KEY` (minst 32 tegn) må også være satt, fordi tokenet lagres kryptert.
2. Kunden kobler appen til sin Planday-portal (Innstillinger → API-tilgang → Koble til app, med Restoqs app-ID), kopierer tokenet og limer det inn under Innstillinger → Planday i Restoq.
3. Restoq henter tilgangstoken fra `https://id.planday.com/connect/token` (gyldig 1 time) og kaller API-et med `X-ClientId` + `Authorization: Bearer`.

Valg hos kunden: hvilke avdelinger som tas med, og om omsetningsplanen for de neste 7 dagene (× matandel) skal brukes som forventet salg i bestillingsforslagene.
For testing kan `PLANDAY_API_BASE` og `PLANDAY_TOKEN_URL` overstyres.

## Henting fra bilagsmottaket i Tripletex

Restoq henter leverandørfakturaer som ligger i bilagsmottaket i Tripletex (`GET /ledger/voucher/>voucherReception`), men bare fra leverandører som er registrert i Restoq. Står leverandøren på bilaget, sjekkes den først; ellers lastes vedlegget (`GET /document/{id}/content`, PDF/bilde/EHF) ned og leses med Claude. Fakturaen opprettes i Restoq med varelinjer og vedlegg og matches mot bestilling og varemottak. Hvert bilag behandles én gang (status i `config/ttxinbox`); høyst 10 lesinger per henting. Fakturaer fra ukjente leverandører listes under Innstillinger → Regnskap med «Opprett leverandør». Slike fakturaer sendes ikke tilbake til regnskapet ved godkjenning.

## Kontering og tilbakesending til regnskapet

1. **Innhenting:** bare bilag fra leverandører som er registrert i Restoq tas inn. Leverandører som ikke er registrert, vises under Innstillinger → Regnskap med «Opprett leverandør» eller «Ikke importer» (`config/ttxinbox.ignore`). Bilag fra dem blir liggende i Tripletex.
2. **Kontroll:** fakturaen matches mot bestilling og pakkseddel (trevei-matching i `lib/invoices.ts`).
3. **Kontoplan:** «Hent kontoplan» leser `GET /ledger/account` og `GET /ledger/vatType` og lagrer en kopi i `config/accounting`. Kunden kobler hver kategori (og underkategori), og hver gebyrtype, til en konto, med fast mva-kode som valg. Koblingen lagres i `settings.accounting.map`.
4. **Kontoforslag:** i fakturaen grupperes linjene per konto og mva-kode. Mva-koden kommer fra den faste koden, ellers fra fakturalinjen (25 % → 1, 15 % → 11, 12 % → 13, 0 % → 0), ellers fra kontoens standardkode. Restoq kontrollerer at summen inkl. mva er lik fakturabeløpet. Avrunding inntil 1 kr legges på den største linjen.
5. **Tilbakesending** (`POST /api/invoices/{id}/post`, krever passord) gjennom `PUT /supplierInvoice/voucher/{voucherId}/postings`, som Tripletex merker [BETA]:
   - `inbox`: `sendToLedger=false`. Kontoforslaget blir liggende på bilaget i bilagsmottaket.
   - `ledger`: `sendToLedger=true`. Bilaget bokføres.
   - `pay`: bilaget bokføres, deretter `POST /supplierInvoice/{id}/:addPayment`. Dette vises bare når «Stedet betaler leverandørfakturaer fra regnskapet» er slått på.
   
   Fakturaer som er lagt inn i Restoq og ikke finnes i Tripletex, lastes først opp med `importDocument`. «Kontér og send» på fakturalisten sender alle fakturaer som er klare, med ett passord.

## Planlagt henting (to ganger om dagen)

`GET /api/cron` med `Authorization: Bearer <CRON_SECRET>` henter fra bilagsmottaket i Tripletex og omsetning fra Planday for alle kunder. GitHub Actions (`.github/workflows/henting.yml`) kaller den kl. 05 og 13 UTC. Sett samme tilfeldige `CRON_SECRET` (minst 16 tegn) i Render og som Actions-hemmelighet i GitHub. I tillegg henter appen selv når dataene er eldre enn 12 timer og noen åpner den.

## Bekreftelse med passord før endringer i andre systemer

Alt som endrer data i Tripletex (send til bilagsmottak, godkjenning av leverandørfaktura i Tripletex, send til betaling) krever at brukeren skriver inn passordet sitt. Serveren svarer 428 med `needPassword: true` hvis passord mangler eller er feil; appen spør og prøver igjen. Maks 5 feil forsøk per 15 minutter. Bekreftelser og feil forsøk logges i hendelsesloggen. Planday brukes bare til lesing; eventuell skriving senere skal bruke `requirePassword()` i `lib/reauth.ts`.

## P/L: bare P/L-tilgang og omvisning
- **Bare P/L** (rolle ved «Legg til ansatt», i brukerlisten og i /admin): ansatt med `users.access = 'pl'`. Ser bare P/L-fanen (ingen innstillinger, lager eller bestilling), kan lese, åpne detaljer, skrive ut og laste ned Excel/CSV, men ikke endre noe. `apiUser` avviser alt annet enn `GET /api/pl…` (og språkvalg) for disse brukerne, og `plUser(req, true)` krever administrator. E-posten ved invitasjon sier at tilgangen gjelder resultatregnskapet.
- **Vis meg rundt**: omvisning på P/L-siden (10 steg, hopper over deler som ikke vises). Tilbys én gang med et banner (husket i nettleseren), og kan startes igjen fra knappen.
