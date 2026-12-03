// Leser et tidligere resultatregnskap (P/L) fra fil: PDF, Excel (.xlsx/.xlsm/.ods) eller CSV.
// Claude gjør om dokumentet til linjer per konto og periode. Gruppen settes etter kontonummeret (NS 4102) når det finnes,
// og alle summer og nøkkeltall regnes ut i kode (compute.ts) – Claude regner ikke.
import { readSheets, sheetFormatProblem } from "../sheets";
import { callTool } from "./claude";
import { cleanStatement, PRINTED_KINDS, type Statement } from "./compute";
import { GROUPS, groupForAccount } from "./groups";

export const PL_MAX_FILE = 10 * 1024 * 1024;
export type PlFileKind = "pdf" | "sheet" | "csv";

/** Filtype ut fra innholdet. */
export function plFileKind(buf: Buffer, name: string): PlFileKind | string {
  if (buf.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (buf.subarray(0, 2).toString("latin1") === "PK" || buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    return sheetFormatProblem(buf) ?? "sheet";
  }
  const head = buf.subarray(0, 4000).toString("utf8");
  if (/\.(csv|txt|tsv)$/i.test(name) || /[;,\t].*\d/.test(head)) {
    if (/[\x00-\x08\x0e-\x1f]/.test(head)) return "Filen ser ikke ut som tekst/CSV.";
    return "csv";
  }
  return "Bare PDF, Excel (.xlsx, .ods) og CSV kan leses. Eksporter resultatrapporten fra regnskapssystemet i et av disse formatene.";
}

export const PL_MIME: Record<PlFileKind, string> = { pdf: "application/pdf", sheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv" };

function decodeText(buf: Buffer): string {
  const utf = buf.toString("utf8");
  // Feil tegnsett (Excel lagrer ofte CSV som Windows-1252): mange erstatningstegn → les som latin1
  return (utf.match(/�/g)?.length ?? 0) > 3 ? buf.toString("latin1") : utf.replace(/^﻿/, "");
}

const MAX_CHARS = 300_000;
async function toContent(kind: PlFileKind, buf: Buffer, name: string): Promise<unknown[]> {
  if (kind === "pdf") return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }];
  let text: string;
  if (kind === "csv") text = `CSV-fil «${name}»:\n` + decodeText(buf);
  else {
    const sheets = await readSheets(buf, undefined, 3000);
    if (!sheets.length) throw new Error("Fant ingen rader med innhold i regnearket.");
    text = sheets.slice(0, 8).map((s) => `### Ark «${s.name}» (${s.rows.length} rader, kolonner skilt med |)\n` + s.rows.map((r, i) => `${i + 1}: ${r.join(" | ")}`).join("\n")).join("\n\n");
  }
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + "\n[… resten av filen er kuttet]";
  return [{ type: "text", text }];
}

const nullNum = { type: ["number", "null"] };
const SCHEMA = {
  type: "object",
  properties: {
    company: { type: "string", description: "Selskapets navn hvis det står i dokumentet, ellers tom tekst" },
    currency: { type: "string", description: "Valuta, normalt NOK" },
    scale: { type: "number", enum: [1, 1000, 1000000], description: "1 hvis beløpene er i kroner, 1000 hvis rapporten er i hele tusen (TNOK, «i 1 000 kr»), 1000000 i millioner" },
    periods: {
      type: "array",
      description: "Én periode per beløpskolonne, i samme rekkefølge som i dokumentet. Ikke ta med kolonner for avvik, endring eller prosent.",
      items: {
        type: "object",
        properties: {
          key: { type: "string", description: "Kort unik nøkkel, f.eks. 2025-01, 2025, 2025-hia" },
          label: { type: "string", description: "Navnet på kolonnen slik den står, f.eks. «Januar 2025», «2024», «Hittil i år»" },
          from: { type: ["string", "null"], description: "Første dag i perioden (ÅÅÅÅ-MM-DD) hvis den kan fastslås, ellers null" },
          to: { type: ["string", "null"], description: "Siste dag i perioden (ÅÅÅÅ-MM-DD) hvis den kan fastslås, ellers null" },
          kind: { type: "string", enum: ["actual", "budget", "total"], description: "actual = regnskapstall (også fjorårstall), budget = budsjett/prognose, total = sumkolonne av andre kolonner i samme dokument" },
        },
        required: ["key", "label", "from", "to", "kind"], additionalProperties: false,
      },
    },
    lines: {
      type: "array",
      description: "Alle konto- og postlinjer med beløp i resultatregnskapet. Ikke sumlinjer.",
      items: {
        type: "object",
        properties: {
          account: { type: ["string", "null"], description: "Kontonummer slik det står (f.eks. «4300»), eller null hvis linjen ikke har kontonummer" },
          name: { type: "string", description: "Navnet på kontoen/posten slik det står" },
          group: { type: "string", enum: GROUPS.map((g) => g.id) },
          sub: { type: "string", enum: ["mat", "drikke", "annet", "ukjent"], description: "For salg og varekostnad: mat eller drikke hvis navnet sier det (øl, vin, brennevin, mineralvann, kaffe = drikke). Ellers ukjent." },
          amounts: { type: "array", items: nullNum, description: "Ett beløp per periode i samme rekkefølge som periods. null hvis cellen er tom." },
        },
        required: ["account", "name", "group", "sub", "amounts"], additionalProperties: false,
      },
    },
    printed: {
      type: "array",
      description: "Summer som står i dokumentet (brukes til kontroll). Bare de som finnes.",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...PRINTED_KINDS], description: "driftsinntekter = sum driftsinntekter; varekost = sum varekostnad; lonn = sum lønnskostnader; driftskostnader = sum driftskostnader; driftsresultat; resultat_for_skatt = (ordinært) resultat før skatt; resultat = årsresultat/resultat etter skatt (eller «resultat» når skatt ikke er med)" },
          label: { type: "string" },
          amounts: { type: "array", items: nullNum },
        },
        required: ["kind", "label", "amounts"], additionalProperties: false,
      },
    },
    notes: { type: "array", items: { type: "string" }, description: "Korte merknader om det som var uklart: uleselige tall, usikre fortegn, kolonner som er hoppet over" },
  },
  required: ["company", "currency", "scale", "periods", "lines", "printed", "notes"],
  additionalProperties: false,
};

const SYSTEM = [
  "Du leser et resultatregnskap (P/L, resultatrapport) for en norsk restaurant, kafé eller bar og gjør det om til strukturerte data. Du skal ikke analysere – bare hente ut tallene nøyaktig slik de står.",
  "Regler:",
  "- Ta med hver linje med beløp i resultatregnskapet (kontoklasse 3–8: inntekter, varekostnad, lønn, andre driftskostnader, av- og nedskrivninger, finansposter og skattekostnad). Ikke ta med balanseposter (klasse 1–2), disponering av årsresultatet (overføring til/fra egenkapital, utbytte, konsernbidrag) eller sum- og delsumlinjer. Sumlinjer legges i printed.",
  "- Fortegn: skriv beløpene slik de leses i et vanlig resultatregnskap – inntekter positive og kostnader positive. Mange regnskapssystemer (f.eks. Tripletex) viser inntekter med minus; snu da fortegnet konsekvent for hele dokumentet. En post som reduserer en kostnad (f.eks. refusjon av sykepenger, varelagerøkning) er negativ, en post som reduserer en inntekt (rabatt) er negativ.",
  "- Bruk samme fortegnsregel i printed: sum driftsinntekter og sum kostnader positive; driftsresultat og resultat positive ved overskudd og negative ved underskudd.",
  "- Skriv beløpene uten å gange dem opp, og sett scale til 1000 hvis rapporten er i hele tusen. Tall med mellomrom som tusenskille og komma som desimaltegn (12 345,50) er 12345.5.",
  "- Perioder: én per beløpskolonne (måned, kvartal, år, hittil i år, budsjett). Hopp over kolonner for avvik, endring i kroner eller prosent og andel av omsetning.",
  "- group: velg gruppen ut fra kontonummeret etter Norsk Standard kontoplan (NS 4102) når det finnes. Uten kontonummer, velg ut fra navnet. Grupper: " + GROUPS.map((g) => `${g.id} = ${g.name} (${g.ranges.map(([a, b]) => `${a}–${b}`).join(", ")})`).join("; ") + ".",
  "- Ikke gjett tall. Er en verdi uleselig, bruk null og skriv det i notes.",
  "Lever svaret med verktøyet save_statement.",
].join("\n");

type RawOut = { company: string; currency: string; scale: number; periods: Statement["periods"]; lines: { account: string | null; name: string; group: string; sub: string; amounts: (number | null)[] }[]; printed: Statement["printed"]; notes: string[] };

export async function extractStatement(kind: PlFileKind, buf: Buffer, name: string): Promise<Statement> {
  const content = await toContent(kind, buf, name);
  const out = await callTool<RawOut>({
    system: SYSTEM,
    content: [...content, { type: "text", text: `Filnavn: ${name}\nHent ut resultatregnskapet og lever det med verktøyet save_statement.` }],
    tool: "save_statement", schema: SCHEMA, maxTokens: 32000, timeoutMs: 240_000, what: "Lesingen av regnskapet",
  });
  const lines = (out.lines ?? []).map((l, i) => {
    // Kontonummeret avgjør gruppen når det følger standard kontoplan; ellers det Claude valgte ut fra navnet
    const byAcc = groupForAccount(l.account);
    return { id: `l${i + 1}`, account: l.account, name: l.name, group: (byAcc ?? l.group) as Statement["lines"][number]["group"], sub: (l.sub === "ukjent" ? null : l.sub) as Statement["lines"][number]["sub"], amounts: l.amounts, groupSource: byAcc ? ("konto" as const) : ("ai" as const) };
  });
  return cleanStatement({ ...out, lines });
}
