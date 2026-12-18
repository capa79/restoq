import { UI_LANGS, type UiLang } from "./i18n";
import { AiCreditError } from "./invoice-reader";
// Restoq-innsikt: Restoq finner avvikene selv med faste regler (varekost over målet, avskrivning som stiger, overlager,
// prisøkninger, gamle tellinger …). Claude får bare avvikene og tallene bak dem, og skal forklare mulige årsaker og
// foreslå konkrete tiltak. Claude kan dermed ikke «finne på» avvik, og alt bygger på kundens egne tall.

export const LINKS = ["bestill", "varer", "svinn", "telling", "leverandorer", "faktura", "revisjon", "staff", "pl", "oppsett", "ingen"] as const;
const LIKELIHOOD = ["mest sannsynlig", "mulig", "mindre sannsynlig"] as const;
const CONF = ["høy", "middels", "lav"] as const;

export type InsightResult = {
  summary: string;
  insights: {
    key: string;
    headline: string;
    causes: { text: string; likelihood: (typeof LIKELIHOOD)[number]; evidence: string }[];
    actions: { title: string; detail: string; savingMonthly: number | null; confidence: (typeof CONF)[number]; link: (typeof LINKS)[number]; needsInvestigation: boolean }[];
  }[];
};

export const INSIGHT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "1–2 setninger: det viktigste å ta tak i nå." },
    insights: {
      type: "array",
      description: "Ett element per avvik i dataene (samme key), i samme rekkefølge.",
      items: {
        type: "object",
        properties: {
          key: { type: "string", description: "Nøyaktig samme key som avviket i dataene" },
          headline: { type: "string", description: "Én setning som forklarer hva som skjer, med de viktigste tallene" },
          causes: {
            type: "array",
            description: "2–3 mulige årsaker, mest sannsynlig først. Bare årsaker tallene gir støtte for.",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                likelihood: { type: "string", enum: [...LIKELIHOOD] },
                evidence: { type: "string", description: "Tallene i dataene som støtter årsaken, eller hva som mangler for å bekrefte den" },
              },
              required: ["text", "likelihood", "evidence"], additionalProperties: false,
            },
          },
          actions: {
            type: "array",
            description: "1–3 konkrete tiltak, viktigst først.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Kort og konkret (maks 10 ord), gjerne med vare, leverandør eller dato" },
                detail: { type: "string", description: "1–2 setninger om hva som skal gjøres og hvorfor" },
                savingMonthly: { type: ["number", "null"], description: "Anslått effekt i kr per måned, regnet ut fra dataene, eller null" },
                confidence: { type: "string", enum: [...CONF] },
                link: { type: "string", enum: [...LINKS], description: "Siden i Restoq der tiltaket gjøres" },
                needsInvestigation: { type: "boolean", description: "true når tiltaket er å undersøke noe før man bestemmer seg" },
              },
              required: ["title", "detail", "savingMonthly", "confidence", "link", "needsInvestigation"], additionalProperties: false,
            },
          },
        },
        required: ["key", "headline", "causes", "actions"], additionalProperties: false,
      },
    },
  },
  required: ["summary", "insights"],
  additionalProperties: false,
};

const SYSTEM = [
  "Du er en erfaren driftsrådgiver for norske restauranter og barer. Lagersystemet Restoq har funnet avvik i restaurantens egne tall med faste regler, og du skal forklare dem og foreslå tiltak.",
  "Regler:",
  "- Forklar bare avvikene i dataene. Ikke legg til nye avvik, og ikke endre tallene.",
  "- Bruk bare tallene i dataene. Du har ingen bransjetall eller markedspriser, så ikke sammenlign med «bransjesnittet» eller «markedet».",
  "- Gi 2–3 mulige årsaker med grov sannsynlighet (mest sannsynlig / mulig / mindre sannsynlig) og tallene som støtter hver av dem. Ikke oppgi prosent-sannsynligheter. Mangler data for å skille mellom årsakene, si hva som må sjekkes.",
  "- Tiltakene skal være konkrete (vare, leverandør, dato, antall) og gjennomførbare i Restoq eller hos leverandøren. Velg riktig side i feltet link.",
  "- Effekt i kroner er anslag: regn dem forsiktig ut fra dataene (f.eks. prisforskjell × forbruk per uke × 4,33, eller bundet kapital som frigjøres) og sett null når det ikke kan regnes ut.",
  "- Personal: foreslå aldri tiltak rettet mot enkeltansatte, oppsigelser eller endringer i arbeidstid for navngitte personer. Gjelder et avvik bemanning, foreslå å undersøke bemanningen på bestemte dager, og husk at endringer i vaktplanen skal følge arbeidsmiljøloven og tariffavtalen. Lederen bestemmer.",
  "- Skriv kort og konkret, uten tekniske feltnavn fra JSON-dataene. Bruk alltid verktøyet save_insights.",
].join("\n");

const mtOf = (l: UiLang) => UI_LANGS.find((x) => x.id === l)?.mt ?? "Norwegian Bokmål";

export async function aiInsights(data: unknown, lang: UiLang = "nb"): Promise<InsightResult> {
  // Claude Sonnet 5.5 godtar ikke tvungen verktøybruk (tool_choice «tool» ga HTTP 400 – derfor feilet «Forklar med AI»).
  // tool_choice «auto» + strict, og én ny runde hvis verktøykallet mangler (samme som fakturalesing og P/L).
  const messages: unknown[] = [{ role: "user", content: "Avvikene og tallene bak dem (JSON):\n" + JSON.stringify(data) + "\n\nForklar avvikene og lever svaret med verktøyet save_insights. Svar bare med verktøykallet." }];
  let out: InsightResult | undefined;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.RESTOQ_INSIGHT_MODEL || process.env.RESTOQ_AUDIT_MODEL || process.env.RESTOQ_INVOICE_MODEL || "claude-sonnet-5-5",
        max_tokens: 8000,
        system: SYSTEM + `\nSkriv all tekst på ${mtOf(lang)}. Feltene likelihood, confidence og link skal alltid bruke verdiene i skjemaet.`,
        messages,
        tools: [{ name: "save_insights", description: "Lagre innsikten. Kalles nøyaktig én gang.", input_schema: INSIGHT_SCHEMA, strict: true }],
        tool_choice: { type: "auto" },
      }),
      signal: AbortSignal.timeout(180_000),
    }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? "Analysen tok for lang tid. Prøv igjen." : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      if (/credit balance is too low|purchase credits/i.test(t)) throw new AiCreditError();
      if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
      console.error("ai-insights", res.status, t.slice(0, 500));
      throw new Error(`Analysen feilet (HTTP ${res.status}).`);
    }
    const j = await res.json();
    if (j?.stop_reason === "max_tokens") throw new Error("Analysen ble for lang. Prøv igjen.");
    out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as InsightResult | undefined;
    if (!out) messages.push({ role: "assistant", content: j?.content ?? [] }, { role: "user", content: "Lever svaret med verktøyet save_insights nå." });
  }
  if (!out) throw new Error("Fikk ikke noe svar fra Claude. Prøv igjen.");
  out.insights = (out.insights ?? []).slice(0, 12).map((x) => ({
    ...x,
    causes: (x.causes ?? []).slice(0, 3),
    actions: (x.actions ?? []).slice(0, 3).map((a) => ({ ...a, link: (LINKS as readonly string[]).includes(a.link) ? a.link : "ingen" })),
  }));
  return out;
}
