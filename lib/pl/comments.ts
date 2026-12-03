// Kommentarene (forklaringen med administratorens rettelser og oppfølgingsspørsmål) som en enkel liste,
// til utskrift/PDF og Excel-eksport.
import type { PlDoc } from "./store";
import { applyEdits, type Flag } from "./edits";
import { GROUP_BY_ID, KPIS, TOTALS, type GroupId } from "./groups";

export type CommentEntry = { label?: string; text: string; sub?: string; flag?: Flag; followUps: { q: string; a: string; by: string; at: string }[] };
export type CommentSection = { title: string; entries: CommentEntry[] };

const DERIVED: Record<string, string> = { other_opex: "Sum andre driftskostnader", opex: "Sum driftskostnader (lønn, lokaler og andre)" };
export const itemName = (k: string) => DERIVED[k] ?? GROUP_BY_ID[k as GroupId]?.name ?? (TOTALS as Record<string, { name: string }>)[k]?.name ?? (KPIS as Record<string, { name: string }>)[k]?.name ?? k;

/** Rekkefølgen postene står i oppstillingen, så kommentarene kommer i samme rekkefølge */
const ORDER = ["salg", "annen_inntekt", "driftsinntekter", "varekost", "varekost_pst", "bruttofortjeneste", "lonn", "lonn_pst", "prime_pst", "lokaler", "lokaler_pst", "other_opex", "annen_drift", "opex", "driftskostnader", "ebitda", "ebitda_pst", "avskrivning", "driftsresultat", "drift_pst", "finansinntekt", "finanskostnad", "netto_finans", "resultat_for_skatt", "skatt", "resultat"];
const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? 100 : i; };

export function commentSections(doc: PlDoc, opts: { followUps?: boolean } = {}): CommentSection[] {
  const v = applyEdits(doc.explanation, doc.edits);
  const qa = doc.qa ?? [];
  const fu = (path: string) => (opts.followUps === false ? [] : qa.filter((x) => x.about === path).map((x) => ({ q: x.q, a: x.a, by: x.by, at: x.at })));
  const out: CommentSection[] = [];
  if (!v) return out;
  if (v.summary) out.push({ title: "Hva tallene viser", entries: [{ text: v.summary, flag: v.flags.summary, followUps: fu("summary") }] });
  if (v.highlights.length) out.push({ title: "Viktigste funn", entries: v.highlights.map((h, i) => ({ label: h.title, text: h.detail, flag: v.flags[v.paths.highlights[i]], followUps: fu(v.paths.highlights[i]) })) });
  const items = [...v.items].sort((a, b) => rank(a.key) - rank(b.key));
  if (items.length) out.push({ title: "Forklaring per post", entries: items.map((x) => ({ label: itemName(x.key), text: x.explanation, sub: x.watch ? `Følg med: ${x.watch}` : undefined, flag: v.flags[`items.${x.key}`], followUps: fu(`items.${x.key}`) })) });
  const lines = new Map(doc.statement.lines.map((l) => [l.id, l]));
  const acc = v.accounts.filter((a) => lines.has(a.lineId)).sort((a, b) => (lines.get(a.lineId)!.account ?? "9999").localeCompare(lines.get(b.lineId)!.account ?? "9999", "nb", { numeric: true }));
  if (acc.length) out.push({ title: "Kommentarer til kontoer", entries: acc.map((a) => { const l = lines.get(a.lineId)!; return { label: `${l.account ?? ""} ${l.name}`.trim(), text: a.note, flag: v.flags[`accounts.${a.lineId}`], followUps: fu(`accounts.${a.lineId}`) }; }) });
  if (v.actions.length) out.push({ title: "Forslag til tiltak", entries: v.actions.map((a, i) => ({ label: a.title, text: a.detail, sub: a.effect || undefined, flag: v.flags[v.paths.actions[i]], followUps: fu(v.paths.actions[i]) })) });
  if (v.questions.length) out.push({ title: "Spørsmål til regnskapsføreren", entries: v.questions.map((q, i) => ({ text: q, flag: v.flags[v.paths.questions[i]], followUps: fu(v.paths.questions[i]) })) });
  if (v.dataQuality.length) out.push({ title: "Usikkerhet i tallgrunnlaget", entries: v.dataQuality.map((q, i) => ({ text: q, flag: v.flags[v.paths.dataQuality[i]], followUps: fu(v.paths.dataQuality[i]) })) });
  const free = qa.filter((x) => !x.about);
  if (free.length && opts.followUps !== false) out.push({ title: "Spørsmål om tallene", entries: free.map((x) => ({ label: x.q, text: x.a, sub: `${x.by} · ${x.at.slice(0, 10)}`, followUps: [] })) });
  return out;
}

export const flagText = (f?: Flag) => (f?.edited && !f.deleted ? `${f.added ? "Lagt til" : "Rettet"} av ${f.by ?? "administrator"}${f.at ? ` ${new Date(f.at).toLocaleDateString("nb-NO")}` : ""}` : "");
