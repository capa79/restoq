import { redirect } from "next/navigation";
import { SiteFooter, SiteNav } from "../site-chrome";
import { getCurrentUser } from "@/lib/session";

// Bare for innloggede brukere (lenket fra API-nøkler i appen), ikke offentlig.
export const metadata = { title: "API-dokumentasjon – Restoq", robots: { index: false, follow: false } };

const ex1 = `curl -X POST https://restoq.no/api/v1/invoices \\
  -H "Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "supplier": "SG",
    "invoiceNo": "104882",
    "invoiceDate": "2026-11-17",
    "dueDate": "2026-12-01",
    "amountExVat": 1375.60,
    "vat": 206.34,
    "amount": 1581.94,
    "kid": "000104882",
    "lines": [
      { "itemNo": "545657", "description": "SMØR 500G", "qty": 8, "unitPrice": 62.50 },
      { "itemNo": "2474740", "description": "HELMELK 1L", "qty": 40, "unitPrice": 21.89 }
    ],
    "file": { "name": "faktura-104882.pdf", "contentBase64": "JVBERi0xLjcK..." }
  }'`;
const res1 = `HTTP/1.1 201 Created
{
  "id": "m3k9x2ab12cd",
  "status": "avvik",
  "orderId": "lq8w1z3k",
  "match": {
    "ok": false,
    "issues": [
      "Fakturert 1375.60 kr eks. mva, forventet 1250.60 kr ut fra mottatte varer og avtalte priser.",
      "1 varelinje har avvik."
    ],
    "expectedExVat": 1250.60,
    "invoicedExVat": 1375.60,
    "lines": [ { "itemNo": "545657", "ordered": 8, "received": 6, "invoiced": 8, "flags": ["Fakturert 8, mottatt 6"] } ]
  }
}`;
const ex2 = `curl -X POST https://restoq.no/api/v1/packing-slips \\
  -H "Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "supplier": "SG",
    "slipNo": "PS-77812",
    "date": "2026-11-17",
    "receive": true,
    "lines": [ { "itemNo": "545657", "qty": 6 }, { "itemNo": "2474740", "qty": 40 } ]
  }'`;

const ex3 = `curl "https://restoq.no/api/v1/stock?status=bestill&supplier=SG" \\
  -H "Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx"

{
  "asOf": "2026-12-18",
  "lastCount": { "id": "mx8f2k…", "date": "2026-12-04" },
  "expectedSalesPerWeek": { "value": 105080, "source": "ukesalg" },
  "totals": { "items": 12, "value": 92.48, "toOrder": 12, "suggestedValue": 5262.58 },
  "items": [ {
    "itemId": "SG-545657", "name": "SMØR 500G", "unit": "stk", "storageType": "Kjøl",
    "onHand": 3.2, "openOrders": 0, "usagePerWeek": 9.5, "coverDays": 2,
    "reorderPoint": 6.79, "targetStock": 10.18, "suggestedQty": 7, "status": "bestill", …
  } ]
}`;
const ex4 = `curl -X POST https://restoq.no/api/v1/counts \\
  -H "Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx" -H "Content-Type: application/json" \\
  -d '{ "date": "2026-12-18",
        "lines": [ { "itemId": "SG-545657", "qty": 6, "expiry": "2026-12-28" },
                   { "supplier": "SG", "itemNo": "2474740", "qty": 24 } ] }'`;
const ex5 = `curl -X POST https://restoq.no/api/v1/waste \\
  -H "Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx" -H "Content-Type: application/json" \\
  -d '{ "itemId": "SG-545657", "qty": 2, "reason": "Utgått på dato", "comment": "Kjøl 2" }'`;

export default async function ApiDocs() {
  if (!(await getCurrentUser())) redirect("/login?next=%2Fapi-dokumentasjon");
  return (
    <div className="site">
      <SiteNav links={false} />
      <main className="doc" data-no-translate>
        <h1>Restoq API v1</h1>
        <p>Med API-et kan skannere, EDI-løsninger, kassesystemer og andre systemer registrere leverandørfakturaer, pakksedler, varetellinger og avskrivninger i Restoq, og hente lagerbeholdning og bestillingsforslag. Restoq matcher dem automatisk mot bestilling og varemottak. Godkjenning, sending til regnskap og betaling gjøres av leder i appen.</p>

        <p><a href="/api-dokumentasjon/swagger"><b>Åpne interaktiv dokumentasjon (Swagger)</b></a> · <a href="/openapi.yaml?last-ned" download>Last ned OpenAPI-spesifikasjonen (YAML)</a></p>

        <h2>Autentisering</h2>
        <p>Leder lager en API-nøkkel under <b>Innstillinger → Integrasjoner → API-nøkler</b>. Nøkkelen gjelder for ett utsted og sendes i hver forespørsel:</p>
        <pre>Authorization: Bearer rq_xxxxxxxxxxxxxxxxxxxxxxxx</pre>
        <p>Nøkkelen vises bare én gang. Behandle den som et passord, og slett den i appen hvis den kommer på avveie. Alle kall går over HTTPS og bruker JSON.</p>

        <h2>Endepunkter</h2>
        <table>
          <thead><tr><th>Metode og sti</th><th>Hva</th></tr></thead>
          <tbody>
            <tr><td><code>POST /api/v1/invoices</code></td><td>Registrer leverandørfaktura. Matches med en gang.</td></tr>
            <tr><td><code>GET /api/v1/invoices?status=avvik</code></td><td>List fakturaer (filter: kontroll, avvik, matchet, godkjent, sendt, betalt, avvist).</td></tr>
            <tr><td><code>GET /api/v1/invoices/:id</code></td><td>Faktura med matching og historikk.</td></tr>
            <tr><td><code>POST /api/v1/packing-slips</code></td><td>Registrer pakkseddel, valgfritt med varemottak.</td></tr>
            <tr><td><code>GET /api/v1/orders?status=bestilt</code></td><td>Bestillinger med linjer (for å koble skannede dokumenter).</td></tr>
            <tr><td><code>GET /api/v1/items</code></td><td>Varekatalog: leverandør, varenummer, navn, enhet og avtalt pris.</td></tr>
            <tr><td><code>GET /api/v1/stock</code></td><td>Beregnet beholdning, dekning og bestillingsforslag per vare (filter: supplier, storageType, status, active, q).</td></tr>
            <tr><td><code>GET /api/v1/stock/:itemId</code></td><td>Beholdning og forslag for én vare.</td></tr>
            <tr><td><code>GET /api/v1/counts</code></td><td>Varetellinger (filter: status, from, to). <code>/api/v1/counts/:id</code> gir linjene.</td></tr>
            <tr><td><code>POST /api/v1/counts</code></td><td>Send inn talte antall. Tellingen må signeres i appen før den gjelder.</td></tr>
            <tr><td><code>GET /api/v1/waste</code></td><td>Avskrivninger med summer per type (filter: from, to, itemId, reason, type).</td></tr>
            <tr><td><code>POST /api/v1/waste</code></td><td>Registrer avskrivning, én eller inntil 200 om gangen.</td></tr>
          </tbody>
        </table>

        <h2>Registrer faktura</h2>
        <pre>{ex1}</pre>
        <table>
          <thead><tr><th>Felt</th><th>Beskrivelse</th></tr></thead>
          <tbody>
            <tr><td><code>supplier</code> *</td><td>Leverandørkoden fra Innstillinger, f.eks. <code>SG</code>.</td></tr>
            <tr><td><code>invoiceNo</code> *</td><td>Fakturanummer. Samme nummer fra samme leverandør avvises som duplikat.</td></tr>
            <tr><td><code>invoiceDate</code>, <code>dueDate</code></td><td>Datoer på formen ÅÅÅÅ-MM-DD.</td></tr>
            <tr><td><code>amountExVat</code>, <code>vat</code>, <code>amount</code></td><td>Beløp eks. mva, mva og totalt å betale (NOK).</td></tr>
            <tr><td><code>orderId</code></td><td>Restoq-bestillingen. Utelates den, finner Restoq beste treff hos leverandøren rundt fakturadatoen.</td></tr>
            <tr><td><code>lines[]</code></td><td><code>itemNo</code> (leverandørens varenummer), <code>description</code>, <code>qty</code>, <code>unitPrice</code> eks. mva.</td></tr>
            <tr><td><code>file</code></td><td>Valgfritt vedlegg: <code>{"{"} name, contentBase64 {"}"}</code>. PDF, PNG, JPEG, TIFF eller EHF (XML), maks 10 MB. Kreves for å sende fakturaen til regnskapet.</td></tr>
          </tbody>
        </table>
        <p>Svar:</p>
        <pre>{res1}</pre>

        <h3>Matching</h3>
        <p>Hver varelinje sammenlignes med bestilt antall, mottatt antall (fra varemottak eller pakkseddel) og avtalt pris. Restoq markerer: fakturert mer enn mottatt, ikke bestilt, mottatt men ikke fakturert, ikke registrert mottatt, prisavvik over 2 % og ukjent vare. Totalbeløpet eks. mva sammenlignes med forventet beløp (mottatt × avtalt pris) med toleranse på 1 %, minst 10 kr. Status blir <code>matchet</code>, <code>avvik</code> eller <code>kontroll</code> (ingen bestilling funnet).</p>

        <h2>Registrer pakkseddel</h2>
        <pre>{ex2}</pre>
        <p>Med <code>"receive": true</code> registreres varemottaket på den åpne bestillingen med pakkseddelens antall. Varer som står på bestillingen, men ikke på pakkseddelen, registreres som 0 mottatt.</p>

        <h2>Lager</h2>
        <p><code>GET /api/v1/stock</code> gir de samme tallene som Varer og Bestill i appen. Beholdningen regnes ut fra siste signerte telling (eller nyere manuell justering): talt − avskrevet − beregnet forbruk + mottatt siden da. Forbruket bygger på faktisk forbruk mellom tellinger, manuelt forbruk eller innkjøpshistorikk, skalert med forventet matsalg. Hver vare får status <code>bestill</code>, <code>snart</code>, <code>ok</code>, <code>tell</code> (ikke talt) eller <code>behov</code> (bestilles ved behov), og et forslag i hele pakninger.</p>
        <pre>{ex3}</pre>
        <p><b>Varetelling:</b> <code>POST /api/v1/counts</code> lagrer tellingen som <code>pågår</code>. Den påvirker ikke beholdningen før en ansvarlig har fullført og signert den i appen (Varer → Varetelling). Det kan bare være én påbegynt telling om gangen; finnes det en, svarer API-et <code>409</code>. Med <code>"mergeIntoOpen": true</code> fylles antallene inn i den påbegynte tellingen, og varer som allerede er talt, hoppes over med mindre <code>"overwrite": true</code>.</p>
        <pre>{ex4}</pre>
        <p><b>Avskrivning:</b> trekkes fra beholdningen med en gang. Verdien regnes ut fra varens innpris. Årsaker: Brekkasje, Utgått på dato, Bedervet / feil oppbevaring, Feil i produksjon, Overproduksjon, Returnert av gjest, R&amp;D (menytesting), Personalmat, Representasjon, Annet. Personalmat og representasjon er uttak og holdes utenfor svinnet.</p>
        <pre>{ex5}</pre>
        <p>Varen angis med <code>itemId</code> fra <code>GET /api/v1/items</code>, eller med <code>supplier</code> + <code>itemNo</code>. Alle registreringer logges i hendelsesloggen med navnet på API-nøkkelen.</p>

        <h2>Regnskap (Tripletex)</h2>
        <p>Når leder har koblet Restoq til Tripletex (Innstillinger → Integrasjoner), sendes godkjente fakturaer til bilagsmottaket i Tripletex for bokføring. Leverandørfakturaer som allerede ligger i Tripletex, for eksempel EHF, hentes inn og matches i stedet for å sendes på nytt. Når fakturaen er bokført i Tripletex, kan den godkjennes og legges til betaling derfra via Restoq. Selve utbetalingen skjer gjennom banken som er koblet til Tripletex.</p>

        <h2>Feil</h2>
        <table>
          <thead><tr><th>Kode</th><th>Betydning</th></tr></thead>
          <tbody>
            <tr><td>401</td><td>Mangler eller ugyldig API-nøkkel.</td></tr>
            <tr><td>404</td><td>Fant ikke ressursen.</td></tr>
            <tr><td>409</td><td>Det finnes allerede en påbegynt varetelling (se <code>countId</code>).</td></tr>
            <tr><td>422</td><td>Ugyldige data, f.eks. ukjent leverandør eller duplikat. Se <code>message</code>.</td></tr>
          </tbody>
        </table>
      </main>
      <SiteFooter />
    </div>
  );
}
