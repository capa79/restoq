// Revisjon av leverandører og priser med Claude. Appen sender et sammendrag av kundens egne data
// (leverandører, leveringsdager, bestillinger, fakturaer med frakt/gebyrer, varer med forbruk, prishistorikk og
// samme vare hos andre leverandører). Claude foreslår tiltak: leveringsfrekvens, samordning, pris, gebyrer, avtaler.
// Ingen eksterne markedspriser: alt bygger på kundens egne tall, og besparelser er anslag.
import { AiCreditError } from "./invoice-reader";

const AREAS = ["leveringsfrekvens", "pris", "gebyrer og frakt", "samordning", "sortiment", "svinn og holdbarhet", "avtale og betingelser", "data"] as const;

export type AuditReport = {
  summary: string;
  savings: { monthlyLow: number; monthlyHigh: number; basis: string };
  findings: { id: string; area: (typeof AREAS)[number]; supplier: string | null; title: string; detail: string; action: string; savingMonthly: number | null; effort: "lav" | "middels" | "høy"; confidence: "høy" | "middels" | "lav"; evidence: string }[];
  schedule: { supplier: string; current: string; suggested: string; reason: string }[];
  priceChecks: { itemId: string; item: string; supplier: string; price: number; altSupplier: string; altItem: string; altPrice: number; comparable: boolean; note: string; savingMonthly: number | null }[];
  dataGaps: string[];
};

const num = { type: "number" };
const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "3–5 setninger på norsk: det viktigste revisjonen fant og hva som bør gjøres først." },
    savings: {
      type: "object",
      properties: { monthlyLow: num, monthlyHigh: num, basis: { type: "string", description: "Kort forklaring på hva anslaget bygger på." } },
      required: ["monthlyLow", "monthlyHigh", "basis"], additionalProperties: false,
    },
    findings: {
      type: "array",
      description: "Konkrete funn og tiltak, viktigst først. 3–12 stk.",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Kort unik id, f.eks. f1" },
          area: { type: "string", enum: [...AREAS] },
          supplier: { type: ["string", "null"], description: "Leverandørkode fra dataene, eller null hvis funnet gjelder flere" },
          title: { type: "string", description: "Kort overskrift (maks 10 ord)" },
          detail: { type: "string", description: "Hva du så i tallene, 1–3 setninger" },
          action: { type: "string", description: "Hva restauranten bør gjøre, konkret" },
          savingMonthly: { type: ["number", "null"], description: "Anslått besparelse i kr per måned, eller null hvis den ikke kan regnes ut fra dataene" },
          effort: { type: "string", enum: ["lav", "middels", "høy"] },
          confidence: { type: "string", enum: ["høy", "middels", "lav"] },
          evidence: { type: "string", description: "Tallene funnet bygger på (f.eks. «12 leveranser, frakt 249 kr per leveranse»)" },
        },
        required: ["id", "area", "supplier", "title", "detail", "action", "savingMonthly", "effort", "confidence", "evidence"], additionalProperties: false,
      },
    },
    schedule: {
      type: "array",
      description: "Forslag til leveringsrytme per leverandør der det bør endres.",
      items: {
        type: "object",
        properties: { supplier: { type: "string" }, current: { type: "string" }, suggested: { type: "string" }, reason: { type: "string" } },
        required: ["supplier", "current", "suggested", "reason"], additionalProperties: false,
      },
    },
    priceChecks: {
      type: "array",
      description: "Varer der samme vare finnes billigere hos en annen leverandør i dataene. Bare sammenlignbare varer.",
      items: {
        type: "object",
        properties: {
          itemId: { type: "string" }, item: { type: "string" }, supplier: { type: "string" }, price: num,
          altSupplier: { type: "string" }, altItem: { type: "string" }, altPrice: num,
          comparable: { type: "boolean", description: "true hvis samme vare og størrelse (eller pris per enhet er regnet om)" },
          note: { type: "string" }, savingMonthly: { type: ["number", "null"] },
        },
        required: ["itemId", "item", "supplier", "price", "altSupplier", "altItem", "altPrice", "comparable", "note", "savingMonthly"], additionalProperties: false,
      },
    },
    dataGaps: { type: "array", items: { type: "string" }, description: "Data som mangler og som ville gjort revisjonen bedre (f.eks. leveringsdager, minstebestilling, fraktsatser)." },
  },
  required: ["summary", "savings", "findings", "schedule", "priceChecks", "dataGaps"],
  additionalProperties: false,
};

const SYSTEM = [
  "Du er en erfaren innkjøpsrådgiver for norske restauranter og barer. Du gjør en revisjon av restaurantens leverandører og priser ut fra dataene du får, og foreslår konkrete tiltak.",
  "Se særlig på:",
  "- Leveringsfrekvens: frakt/gebyr per leveranse sett mot antall leveranser og ordreverdi. Færre og større leveranser der holdbarhet og lagerplass tillater det (tørrvarer, frys, drikke), men ikke for ferskvarer med kort holdbarhet.",
  "- Samordning: varer som kan kjøpes hos en leverandør dere allerede har leveranser fra, slik at små leverandører med høye gebyrer kan kuttes eller sjeldnere brukes.",
  "- Pris: samme vare billigere hos en annen leverandør (bruk pris per enhet når størrelsen er ulik), og prisøkninger i prishistorikken som bør tas opp med leverandøren.",
  "- Gebyrer og frakt: småordregebyr, frakt, pant og andre tillegg, og om minstebeløp for fri frakt kan nås ved å samle bestillinger.",
  "- Avtale og betingelser: når volumet hos en leverandør er stort nok til å forhandle rabatt, fri frakt eller bedre betalingsbetingelser.",
  "Regler: Bruk bare tallene i dataene – du har ikke tilgang til markedspriser, så ikke påstå at noe er dyrt «i markedet». Besparelser er anslag: regn dem ut fra dataene (prisforskjell × ukentlig forbruk × 4,33, eller gebyr × færre leveranser per måned) og vær forsiktig. Sett savingMonthly til null når det ikke kan regnes ut. Ikke foreslå bytte når varene ikke er sammenlignbare. Si fra i dataGaps om viktige data mangler.",
  "Bruk leverandørkodene fra dataene i feltet supplier. Skriv på norsk bokmål, kort og konkret. Bruk alltid verktøyet save_audit.",
].join("\n");

export async function aiSupplierAudit(data: unknown): Promise<AuditReport> {
  const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.RESTOQ_AUDIT_MODEL || process.env.RESTOQ_INVOICE_MODEL || "claude-sonnet-5-5",
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: "user", content: "Dataene for restauranten (JSON):\n" + JSON.stringify(data) + "\n\nGjør revisjonen og lever svaret med verktøyet save_audit." }],
      tools: [{ name: "save_audit", description: "Lagre revisjonen. Kalles nøyaktig én gang.", input_schema: SCHEMA, strict: true }],
      tool_choice: { type: "auto" },
    }),
    signal: AbortSignal.timeout(240_000),
  }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? "Revisjonen tok for lang tid. Prøv igjen." : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (/credit balance is too low|purchase credits/i.test(t)) throw new AiCreditError();
    if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
    throw new Error(`Revisjonen feilet (HTTP ${res.status}).`);
  }
  const j = await res.json();
  if (j?.stop_reason === "max_tokens") throw new Error("Revisjonen ble for lang. Prøv igjen.");
  const out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as AuditReport | undefined;
  if (!out) throw new Error("Fikk ikke noe svar fra Claude. Prøv igjen.");
  out.findings = (out.findings ?? []).slice(0, 20).map((f, i) => ({ ...f, id: f.id || `f${i + 1}` }));
  out.schedule = (out.schedule ?? []).slice(0, 30);
  out.priceChecks = (out.priceChecks ?? []).slice(0, 40);
  out.dataGaps = (out.dataGaps ?? []).slice(0, 10);
  return out;
}
