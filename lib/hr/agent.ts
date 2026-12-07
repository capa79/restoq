// Personal-agenten: Claude får funnene fra kontrollen (regnet ut i rules.ts og obligations.ts) og lager en prioritert
// handlingsliste, korte forklaringer og utkast til brev/meldinger. Claude kan ikke legge til funn, og navn sendes ikke:
// ansatte heter A1, A2 … i dataene og byttes tilbake i nettleseren. Funn om sykefravær sendes ikke: at en navngitt eller
// kodet ansatt er sykmeldt, er en helseopplysning (GDPR art. 4 nr. 15 og art. 9). De vises bare i Restoq.
import { callText, callTool, LANG_NAME } from "../pl/claude";
import type { AgentResult, Finding, HrRun, HrSettings } from "./types";

const PRIO = ["høy", "middels", "lav"] as const;
const TO = ["ansatt", "sykmelder", "NAV", "internt"] as const;

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "2–3 setninger: hvordan det står til, og det viktigste å gjøre denne uka." },
    actions: {
      type: "array",
      description: "Konkrete oppgaver for arbeidsgiver, viktigst først (maks 12). Slå sammen funn som løses med samme tiltak.",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "Kort og konkret (maks 12 ord)" },
          detail: { type: "string", description: "1–3 setninger: hva som skal gjøres, hvorfor (med lovhenvisningen fra funnet) og hvordan" },
          priority: { type: "string", enum: [...PRIO] },
          due: { type: ["string", "null"], description: "Frist YYYY-MM-DD fra funnet, ellers null" },
          findingIds: { type: "array", items: { type: "string" }, description: "id-ene til funnene tiltaket gjelder" },
          who: { type: "string", description: "Ansattkoden (A1, A2 …) eller «virksomheten»" },
        },
        required: ["title", "detail", "priority", "due", "findingIds", "who"], additionalProperties: false,
      },
    },
    drafts: {
      type: "array",
      description: "0–4 korte utkast til meldinger arbeidsgiver kan sende (f.eks. innkalling til oppfølgingssamtale/dialogmøte, varsel om fratreden, beskjed om endret vaktplan). Bruk [navn] der navnet skal stå.",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          to: { type: "string", enum: [...TO] },
          who: { type: "string", description: "Ansattkoden meldingen gjelder, eller «virksomheten»" },
          text: { type: "string", description: "Ferdig tekst, saklig og vennlig, uten helseopplysninger" },
        },
        required: ["title", "to", "who", "text"], additionalProperties: false,
      },
    },
    caveats: { type: "array", items: { type: "string" }, description: "1–3 forbehold (f.eks. at kontrollen bygger på planlagte vakter, ikke stemplet tid; tariffavtaler kan gi andre rammer)." },
  },
  required: ["summary", "actions", "drafts", "caveats"], additionalProperties: false,
};

const SYSTEM = `Du er Restoqs personalassistent for en norsk restaurant eller bar. Du hjelper arbeidsgiver å følge arbeidsmiljøloven og egne rutiner.
Regler:
- Bygg bare på funnene i dataene. Ikke legg til nye brudd, frister eller tall. Lovhenvisningene står i funnene – bruk dem, ikke finn på andre paragrafer.
- Ansatte er anonymisert som A1, A2 … Bruk kodene, aldri gjett navn.
- Planlagte vakter fram i tid (planned=true) kan fortsatt endres: foreslå konkret endring i vaktplanen (flytte, korte ned, bytte person).
- Skill mellom lovkrav og intern rutine (medarbeidersamtale er ikke lovpålagt).
- Ikke be om eller skriv helseopplysninger eller diagnoser. Ved sykefravær handler oppfølgingen om arbeidsoppgaver, tilrettelegging og plan.
- Når noe er uklart (tariffavtale, særavtaler, unntak), si det og anbefal å avklare med Arbeidstilsynets svartjeneste, regnskapsfører/lønn eller advokat.
- Skriv kort og praktisk.`;

/** Funn til Claude: uten navn, med ansattkoder */
export function anonymize(all: Finding[]) {
  const findings = all.filter((f) => f.kind !== "sykefravaer");
  const codes = new Map<string, string>();
  const code = (k: string | null) => { if (!k) return "virksomheten"; if (!codes.has(k)) codes.set(k, `A${codes.size + 1}`); return codes.get(k)!; };
  const list = findings.slice(0, 80).map((f) => ({
    id: f.id, kind: f.kind, severity: f.severity, rule: f.rule, who: code(f.emp), title: f.title,
    // Registerfunnet med navn på ansatte som mangler: send bare tittelen
    detail: f.rule === "Register" && !f.emp ? "" : f.detail, date: f.date, due: f.due ?? null, planned: !!f.planned,
  }));
  return { list, codes: Object.fromEntries([...codes.entries()].map(([k, v]) => [v, k])) };
}

const settingsLine = (s: HrSettings) => `Innstillinger: ${s.tariffBound ? `bundet av tariffavtale${s.tariffName ? ` (${s.tariffName})` : ""}` : "ikke registrert tariffavtale"}; daglig fri ${s.dailyRest} t; ukentlig fri ${s.weeklyRest} t; overtidsrammer ${s.overtime === "tillitsvalgt" ? "avtalt med tillitsvalgte (20/50/300 t)" : "lovens hovedregel (10/25/200 t)"}; medarbeidersamtale ${s.appraisalMonths ? `hver ${s.appraisalMonths}. måned (intern rutine)` : "ingen rutine"}.`;

export async function explainRun(run: HrRun, s: HrSettings, lang: string): Promise<AgentResult & { codes: Record<string, string> }> {
  const { list, codes } = anonymize(run.findings.filter((f) => f.severity !== "info").concat(run.findings.filter((f) => f.severity === "info")));
  const ids = new Set(list.map((f) => f.id));
  const data = { idag: run.today, periode: { fra: run.from, til: run.to }, vakter: run.stats, merknader: run.notes, funn: list };
  const r = await callTool<AgentResult>({
    system: `${SYSTEM}\nSkriv all tekst på ${LANG_NAME[lang] ?? "norsk bokmål"}${lang !== "nb" ? ", men behold norske lovnavn og paragrafer" : ""}.`,
    content: [{ type: "text", text: `${settingsLine(s)}\n\nResultat fra kontrollen (JSON):\n${JSON.stringify(data)}\n\nLever handlingsplanen med verktøyet.` }],
    tool: "handlingsplan", schema: SCHEMA, maxTokens: 6000, timeoutMs: 120_000, what: "Personal-agenten",
  });
  // Bare funn som finnes, og koder som finnes
  const okWho = (w: string) => (w === "virksomheten" || codes[w] ? w : "virksomheten");
  r.actions = (r.actions ?? []).slice(0, 12).map((a) => ({ ...a, findingIds: (a.findingIds ?? []).filter((id) => ids.has(id)), who: okWho(a.who), priority: PRIO.includes(a.priority) ? a.priority : "middels", due: a.due && /^\d{4}-\d{2}-\d{2}$/.test(a.due) ? a.due : null }));
  r.drafts = (r.drafts ?? []).slice(0, 4).map((d) => ({ ...d, who: okWho(d.who), to: TO.includes(d.to) ? d.to : "internt" }));
  r.caveats = (r.caveats ?? []).slice(0, 3);
  return { ...r, codes };
}

export async function askAgent(question: string, run: HrRun | null, s: HrSettings, lang: string): Promise<string> {
  const ctx = run ? JSON.stringify({ idag: run.today, periode: { fra: run.from, til: run.to }, funn: anonymize(run.findings).list.slice(0, 40).map((f) => ({ who: f.who, severity: f.severity, rule: f.rule, title: f.title, due: f.due })) }) : "Ingen kontroll er kjørt ennå.";
  return callText({
    system: `${SYSTEM}\nDu svarer på spørsmål om arbeidstid, arbeidsavtaler, oppfølging av sykmeldte og andre arbeidsgiverplikter etter norsk rett. Oppgi lovhenvisning bare når du er sikker, og si tydelig fra når svaret avhenger av tariffavtale eller konkrete forhold. Svar på ${LANG_NAME[lang] ?? "norsk bokmål"}. Maks 250 ord.`,
    content: [{ type: "text", text: `${settingsLine(s)}\nSiste kontroll (anonymisert): ${ctx}\n\nSpørsmål: ${question}` }],
    maxTokens: 1500, timeoutMs: 60_000, what: "Svar fra personalassistenten",
  });
}

/** Forslag til beskrivelse av arbeidet (aml. § 14-6 (1) c) ut fra stilling og sted */
export async function describeJob(position: string, place: string, lang: string): Promise<string> {
  return callText({
    system: `Du skriver korte, nøytrale stillingsbeskrivelser til norske arbeidsavtaler for restauranter og barer. 2–4 setninger: hovedoppgaver, ansvar og at andre naturlige oppgaver kan forekomme. Ingen lønn, arbeidstid eller lovtekst. Skriv på ${lang === "en" ? "English" : "norsk bokmål"}. Bare selve teksten.`,
    content: [{ type: "text", text: `Stilling: ${position}\nArbeidssted: ${place || "restaurant"}` }],
    maxTokens: 400, timeoutMs: 30_000, what: "Forslag til stillingsbeskrivelse",
  });
}
