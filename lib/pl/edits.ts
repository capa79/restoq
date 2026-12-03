// Kundens administrator kan rette, slette eller legge til kommentarer i forklaringen fra Claude.
// Rettelsene lagres for seg (doc.edits) og legges oppå forklaringen når den vises, så originalteksten fra Claude
// alltid kan vises igjen og rettelsen kan tilbakestilles. Når forklaringen lages på nytt, beholdes rettelser av
// faste nøkler (oppsummering, poster, kontoer) og egne tillegg; rettelser av nummererte AI-punkter følger ikke med,
// fordi den nye forklaringen har andre punkter.
import type { Explanation } from "./explain";

export type EditValue = Record<string, string>;
export type Edit = { value: EditValue | null; by: string; at: string };
export type Edits = Record<string, Edit>;

/** Feltene som kan rettes per type kommentar */
const FIELDS: Record<string, string[]> = {
  summary: ["text"],
  highlights: ["title", "detail", "tone"],
  items: ["explanation", "watch"],
  accounts: ["note"],
  actions: ["title", "detail", "effect"],
  questions: ["text"],
  dataQuality: ["text"],
};
/** Hovedteksten i hver type – den som kan erstattes med et svar fra Claude */
export const MAIN_FIELD: Record<string, string> = { summary: "text", highlights: "detail", items: "explanation", accounts: "note", actions: "detail", questions: "text", dataQuality: "text" };

/** «summary», «items.varekost», «accounts.l12», «actions.2» eller «actions.n…» (eget tillegg) */
export function parsePath(path: string): { kind: string; id: string | null } | null {
  const m = String(path ?? "").match(/^(summary|highlights|items|accounts|actions|questions|dataQuality)(?:\.([A-Za-z0-9_-]{1,40}))?$/);
  if (!m) return null;
  if (m[1] === "summary") return m[2] ? null : { kind: "summary", id: null };
  if (!m[2]) return null;
  return { kind: m[1], id: m[2] };
}
export const isAdded = (id: string | null) => !!id && /^n[a-z0-9]+$/.test(id);

export function cleanValue(kind: string, v: unknown): EditValue | null {
  if (v === null) return null;
  if (!v || typeof v !== "object") throw new Error("Ugyldig verdi.");
  const out: EditValue = {};
  for (const f of FIELDS[kind]) {
    const x = (v as Record<string, unknown>)[f];
    if (x == null) continue;
    out[f] = f === "tone" ? (["positiv", "negativ", "noytral"].includes(String(x)) ? String(x) : "noytral") : String(x).trim().slice(0, 3000);
  }
  if (!out[MAIN_FIELD[kind]] && !(kind === "highlights" && out.title) && !(kind === "actions" && out.title)) throw new Error("Teksten kan ikke være tom. Bruk «Slett» for å fjerne kommentaren.");
  return out;
}

export type Flag = { edited: boolean; by?: string; at?: string; deleted?: boolean; added?: boolean; original?: EditValue | null };
export type ViewExplanation = Explanation & {
  /** Per sti: om teksten er rettet, av hvem, og originalen fra Claude */
  flags: Record<string, Flag>;
  /** Stien til hvert punkt i listene, i samme rekkefølge som de vises */
  paths: Record<"highlights" | "actions" | "questions" | "dataQuality", string[]>;
};

const asVal = (kind: string, x: unknown): EditValue => {
  if (typeof x === "string") return { [MAIN_FIELD[kind]]: x };
  return Object.fromEntries(Object.entries((x ?? {}) as Record<string, unknown>).filter(([k]) => FIELDS[kind].includes(k)).map(([k, v]) => [k, String(v ?? "")]));
};

/** Forklaringen slik den vises: Claude sin tekst med administratorens rettelser lagt oppå. */
export function applyEdits(ex: Explanation | null, edits: Edits | undefined): ViewExplanation | null {
  const E = edits ?? {};
  if (!ex && !Object.keys(E).length) return null;
  const base: Explanation = ex ?? { summary: "", highlights: [], items: [], accounts: [], questions: [], actions: [], dataQuality: [] };
  const flags: Record<string, Flag> = {};
  const flag = (path: string, kind: string, original: unknown) => {
    const e = E[path];
    if (!e) return null;
    flags[path] = { edited: true, by: e.by, at: e.at, deleted: e.value === null, added: original == null, original: original == null ? null : asVal(kind, original) };
    return e;
  };
  // Oppsummering
  let summary = base.summary;
  const se = flag("summary", "summary", base.summary || null);
  if (se) summary = se.value ? se.value.text : "";
  // Poster og kontoer (faste nøkler)
  const keyed = <T extends Record<string, unknown>>(kind: "items" | "accounts", list: T[], idField: "key" | "lineId", make: (id: string, v: EditValue) => T) => {
    const out: T[] = [];
    const seen = new Set<string>();
    for (const x of list) {
      const id = String(x[idField]); seen.add(id);
      const e = flag(`${kind}.${id}`, kind, x);
      if (!e) out.push(x); else if (e.value) out.push({ ...x, ...e.value });
    }
    for (const [path, e] of Object.entries(E)) {
      const p = parsePath(path);
      if (p?.kind !== kind || seen.has(p.id!) || !e.value) continue;
      flag(path, kind, null); out.push(make(p.id!, e.value));
    }
    return out;
  };
  const items = keyed("items", base.items, "key", (key, v) => ({ key, explanation: v.explanation ?? "", watch: v.watch ?? "" }));
  const accounts = keyed("accounts", base.accounts, "lineId", (lineId, v) => ({ lineId, note: v.note ?? "" }));
  // Lister (nummererte punkter + egne tillegg)
  const paths = { highlights: [] as string[], actions: [] as string[], questions: [] as string[], dataQuality: [] as string[] };
  const listed = <T,>(kind: keyof typeof paths, list: T[], fromVal: (v: EditValue, orig?: T) => T) => {
    const out: T[] = [];
    list.forEach((x, i) => {
      const path = `${kind}.${i}`; const e = flag(path, kind, x);
      if (e && !e.value) return;
      out.push(e ? fromVal(e.value!, x) : x); paths[kind].push(path);
    });
    for (const [path, e] of Object.entries(E).sort((a, b) => a[1].at.localeCompare(b[1].at))) {
      const p = parsePath(path);
      if (p?.kind !== kind || !isAdded(p.id) || !e.value) continue;
      flag(path, kind, null); out.push(fromVal(e.value)); paths[kind].push(path);
    }
    return out;
  };
  const highlights = listed("highlights", base.highlights, (v, o) => ({ title: v.title ?? o?.title ?? "", detail: v.detail ?? o?.detail ?? "", tone: (v.tone ?? o?.tone ?? "noytral") as "positiv" | "negativ" | "noytral" }));
  const actions = listed("actions", base.actions, (v, o) => ({ title: v.title ?? o?.title ?? "", detail: v.detail ?? o?.detail ?? "", effect: v.effect ?? o?.effect ?? "" }));
  const questions = listed("questions", base.questions, (v) => v.text ?? "");
  const dataQuality = listed("dataQuality", base.dataQuality, (v) => v.text ?? "");
  return { summary, highlights, items, accounts, questions, actions, dataQuality, flags, paths };
}

/** Rettelser som skal følge med når forklaringen lages på nytt (faste nøkler og egne tillegg) */
export function keepOnRegenerate(edits: Edits | undefined): Edits {
  return Object.fromEntries(Object.entries(edits ?? {}).filter(([path]) => { const p = parsePath(path); return !!p && (p.kind === "summary" || p.kind === "items" || p.kind === "accounts" || isAdded(p.id)); }));
}

/** Administratorens rettelser som tekst til Claude, så nye svar tar hensyn til dem */
export function correctionsForClaude(ex: Explanation | null, edits: Edits | undefined) {
  const v = applyEdits(ex, edits);
  if (!v) return [];
  return Object.entries(v.flags).map(([path, f]) => ({ comment: path, change: f.deleted ? "slettet av administrator" : f.added ? "lagt til av administrator" : "rettet av administrator", original: f.original, now: (edits ?? {})[path]?.value ?? null }));
}

/** Tekst og navn på en kommentar, til oppfølgingsspørsmål */
export function commentText(view: ViewExplanation | null, path: string, names: { item: (key: string) => string; line: (lineId: string) => string }): { label: string; text: string } | null {
  const p = parsePath(path);
  if (!p || !view) return null;
  if (p.kind === "summary") return view.summary ? { label: "Oppsummeringen", text: view.summary } : null;
  if (p.kind === "items") { const x = view.items.find((i) => i.key === p.id); return x ? { label: `Forklaringen av «${names.item(p.id!)}»`, text: [x.explanation, x.watch && `Følg med: ${x.watch}`].filter(Boolean).join(" ") } : null; }
  if (p.kind === "accounts") { const x = view.accounts.find((a) => a.lineId === p.id); return x ? { label: `Kommentaren til konto ${names.line(p.id!)}`, text: x.note } : null; }
  const kind = p.kind as keyof ViewExplanation["paths"];
  const i = view.paths[kind].indexOf(path);
  if (i < 0) return null;
  const x = (view[kind] as unknown[])[i];
  const label = { highlights: "Funnet", actions: "Tiltaket", questions: "Spørsmålet til regnskapsføreren", dataQuality: "Merknaden om tallgrunnlaget" }[kind];
  return { label, text: typeof x === "string" ? x : Object.values(x as Record<string, string>).filter(Boolean).join(" – ") };
}
