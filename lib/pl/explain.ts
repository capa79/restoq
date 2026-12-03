// Claude forklarer resultatregnskapet: hva som ligger bak hver post, sum og nøkkeltall, hva som har endret seg,
// og hva restauranten bør spørre regnskapsføreren om. Alle tall Claude får, er regnet ut i kode (compute.ts).
import { callText, callTool, langLine } from "./claude";
import type { Calc, Statement } from "./compute";
import { GROUPS, KPIS, TOTALS } from "./groups";

export type Explanation = {
  summary: string;
  highlights: { title: string; detail: string; tone: "positiv" | "negativ" | "noytral" }[];
  items: { key: string; explanation: string; watch: string }[];
  accounts: { lineId: string; note: string }[];
  questions: string[];
  actions: { title: string; detail: string; effect: string }[];
  dataQuality: string[];
};

const KEYS = [...GROUPS.map((g) => g.id), ...Object.keys(TOTALS), ...Object.keys(KPIS)];

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "5–8 setninger: hvordan restauranten går ifølge tallene, de viktigste driverne og utviklingen mellom periodene, med konkrete tall." },
    highlights: {
      type: "array", description: "3–6 viktigste funn.",
      items: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, tone: { type: "string", enum: ["positiv", "negativ", "noytral"] } }, required: ["title", "detail", "tone"], additionalProperties: false },
    },
    items: {
      type: "array",
      description: "Én forklaring per post, sum og nøkkeltall som har tall (key fra listen). Forklar hva som ligger bak tallet i DETTE regnskapet: hvilke kontoer som utgjør det meste, hvordan det har utviklet seg mellom periodene og hva som trolig forklarer endringen.",
      items: {
        type: "object",
        properties: {
          key: { type: "string", enum: KEYS },
          explanation: { type: "string", description: "2–4 setninger med konkrete tall fra dataene" },
          watch: { type: "string", description: "Hva man bør følge med på eller sjekke, eller tom tekst" },
        },
        required: ["key", "explanation", "watch"], additionalProperties: false,
      },
    },
    accounts: {
      type: "array", description: "Kommentarer til enkeltkontoer som er store, uvanlige, svinger mye, har uventet fortegn eller ser ut til å være ført i feil gruppe. Maks 40.",
      items: { type: "object", properties: { lineId: { type: "string" }, note: { type: "string" } }, required: ["lineId", "note"], additionalProperties: false },
    },
    questions: { type: "array", items: { type: "string" }, description: "Konkrete spørsmål restauranten bør stille regnskapsføreren (periodisering, varetelling, feilføringer, uvanlige poster). Maks 8." },
    actions: {
      type: "array", description: "Konkrete tiltak ut fra tallene, viktigst først. Maks 6.",
      items: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, effect: { type: "string", description: "Hva tiltaket kan gi, regnet ut fra dataene, eller tom tekst hvis det ikke kan regnes ut" } }, required: ["title", "detail", "effect"], additionalProperties: false },
    },
    dataQuality: { type: "array", items: { type: "string" }, description: "Forhold ved datagrunnlaget som gjør analysen usikker (manglende varetelling/beholdningsendring, skatt bare ved årsslutt, kontrollsummer som ikke stemmer o.l.)." },
  },
  required: ["summary", "highlights", "items", "accounts", "questions", "actions", "dataQuality"],
  additionalProperties: false,
};

const RULES = [
  "Du er en erfaren økonomisjef og regnskapsfører for norske restauranter og barer. Du forklarer et resultatregnskap for daglig leder/eier på en enkel og konkret måte.",
  "Regler:",
  "- Bruk bare tallene i dataene. Alle summer og nøkkeltall er allerede regnet ut – ikke regn dem ut på nytt, og ikke finn på tall. Når du regner noe selv (f.eks. en endring), vis hvordan.",
  "- Ikke oppgi bransjesnitt, «normale nivåer» eller markedstall som fakta – du har ikke tilgang til slik statistikk. Sammenlign heller periodene med hverandre og med budsjett hvis det finnes.",
  "- Når regelverk nevnes (arbeidsgiveravgift, feriepenger, merverdiavgift, avskrivninger), hold deg til det du er sikker på og som gjelder i Norge, og anbefal å sjekke med regnskapsfører når noe avhenger av forhold du ikke kjenner.",
  "- Varekostnad per måned er bare riktig når varebeholdningen er telt og ført (beholdningsendring, ofte konto 4990). Mangler den, si at varekostnaden kan være misvisende.",
  "- Hvis restoq.varelager finnes, er varelageret ved start og slutt av periodene lagt inn (fra lagerliste, varetelling i Restoq eller skrevet inn). Bruk den korrigerte varekostnaden (innkjøp + start − slutt) og lagerdagene derfra, og si fra hvis bokført beholdningsendring avviker mye fra endringen i varelageret.",
  "- Restoq-data (registrerte leverandørfakturaer) kan sammenlignes med varekostnaden, men fakturaer i Restoq er ikke nødvendigvis alle innkjøp og ikke periodisert.",
  "- adminCorrections er rettelser restaurantens administrator har gjort i kommentarene. De bygger på kunnskap om driften du ikke har – legg dem til grunn og ikke motsi dem uten å vise til konkrete tall.",
  "- Kontrollsummer som ikke stemmer, betyr at linjene kan være lest feil. Si fra i dataQuality og vær forsiktig med konklusjoner.",
];

function dataset(st: Statement, calc: Calc, ctx: unknown, corrections: unknown[] = []) {
  const per = st.periods.map((p, i) => ({ period: p.label, kind: p.kind, from: p.from, to: p.to, empty: calc.periods[i].empty, groups: calc.periods[i].groups, totals: calc.periods[i].totals, kpisPercent: calc.periods[i].kpis, foodDrinkSplit: calc.periods[i].split }));
  return {
    company: st.company, currency: st.currency, periods: per,
    lines: st.lines.map((l) => ({ id: l.id, account: l.account, name: l.name, group: l.group, sub: l.sub, amounts: l.amounts })),
    groupNames: Object.fromEntries(GROUPS.map((g) => [g.id, g.name])),
    totalFormulas: Object.fromEntries(Object.entries(TOTALS).map(([k, v]) => [k, `${v.name} = ${v.formula}`])),
    kpiFormulas: Object.fromEntries(Object.entries(KPIS).map(([k, v]) => [k, `${v.name} = ${v.formula}`])),
    controlChecks: calc.checks, warnings: calc.warnings, notesFromReading: st.notes,
    restoq: ctx,
    ...(corrections.length ? { adminCorrections: corrections } : {}),
  };
}

export async function explainStatement(st: Statement, calc: Calc, ctx: unknown, lang: string, corrections: unknown[] = []): Promise<Explanation> {
  const out = await callTool<Explanation>({
    system: [...RULES, langLine(lang), "Lever svaret med verktøyet save_explanation."].join("\n"),
    content: [{ type: "text", text: "Resultatregnskapet (JSON, beløp i kroner, inntekter og kostnader som positive tall):\n" + JSON.stringify(dataset(st, calc, ctx, corrections)) + "\n\nForklar regnskapet og lever svaret med verktøyet save_explanation." }],
    tool: "save_explanation", schema: SCHEMA, maxTokens: 24000, timeoutMs: 240_000, what: "Forklaringen",
  });
  const ids = new Set(st.lines.map((l) => l.id));
  return {
    summary: String(out.summary ?? ""),
    highlights: (out.highlights ?? []).slice(0, 8),
    items: (out.items ?? []).filter((x) => KEYS.includes(x.key)).slice(0, 60),
    accounts: (out.accounts ?? []).filter((a) => ids.has(a.lineId)).slice(0, 40),
    questions: (out.questions ?? []).slice(0, 10),
    actions: (out.actions ?? []).slice(0, 8),
    dataQuality: (out.dataQuality ?? []).slice(0, 10),
  };
}

/** Fritt spørsmål om regnskapet. */
export async function askStatement(st: Statement, calc: Calc, ctx: unknown, question: string, history: { q: string; a: string }[], lang: string, opts: { about?: { path: string; label: string; text: string } | null; corrections?: unknown[] } = {}): Promise<string> {
  const about = opts.about;
  return callText({
    system: [...RULES, langLine(lang), "Svar kort og konkret (maks ca. 200 ord) på spørsmålet ut fra regnskapet. Henvis til kontoer og perioder. Hvis dataene ikke kan svare på spørsmålet, si det og hva som trengs. Ikke bruk overskrifter; enkle punktlister er greit.",
      ...(about ? ["Spørsmålet er et oppfølgingsspørsmål til en bestemt kommentar i forklaringen (gjengitt under). Hvis kommentaren viser seg å være feil eller upresis, si det tydelig og skriv til slutt en rettet kommentar på én linje som begynner med «Rettet kommentar:»."] : [])].join("\n"),
    content: [{ type: "text", text: "Resultatregnskapet (JSON):\n" + JSON.stringify(dataset(st, calc, ctx, opts.corrections ?? [])) + (history.length ? "\n\nTidligere spørsmål og svar:\n" + history.slice(-4).map((h) => `Spørsmål: ${h.q}\nSvar: ${h.a}`).join("\n\n") : "") + (about ? `\n\nKommentaren det spørres om (${about.label}):\n«${about.text}»` : "") + "\n\nSpørsmål: " + question }],
    maxTokens: 2000, timeoutMs: 120_000, what: "Svaret",
  });
}
