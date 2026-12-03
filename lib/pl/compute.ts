// Regner ut summer, nøkkeltall og kontrollsummer for et resultatregnskap. Ren aritmetikk – ingen AI.
// Beløpene lagres «slik de vises i et vanlig resultatregnskap»: inntekter og kostnader som positive tall.
// En negativ kostnad (f.eks. refusjon av sykepenger) reduserer kostnaden.
import { GROUP_BY_ID, GROUPS, isGroupId, type GroupId, type KpiId, type TotalId } from "./groups";

export type PeriodKind = "actual" | "budget" | "prior" | "total";
export type Period = { key: string; label: string; from: string | null; to: string | null; kind: PeriodKind };
export type Sub = "mat" | "drikke" | "annet" | null;
export type Line = { id: string; account: string | null; name: string; group: GroupId; sub: Sub; amounts: (number | null)[]; groupSource: "konto" | "ai" | "bruker" };
export const PRINTED_KINDS = ["driftsinntekter", "varekost", "lonn", "driftskostnader", "driftsresultat", "resultat_for_skatt", "resultat"] as const;
export type PrintedKind = (typeof PRINTED_KINDS)[number];
export type Printed = { kind: PrintedKind; label: string; amounts: (number | null)[] };
/** scale: enheten i kildedokumentet (1 = kroner, 1000 = hele tusen). Beløpene i lines/printed er alltid i kroner. */
export type Statement = { company: string; currency: string; scale: number; periods: Period[]; lines: Line[]; printed: Printed[]; notes: string[] };

export type PeriodCalc = {
  groups: Record<GroupId, number>;
  totals: Record<TotalId, number>;
  kpis: Record<KpiId, number | null>;
  split: { salgMat: number; salgDrikke: number; vkMat: number; vkDrikke: number };
  empty: boolean;
};
export type Check = { kind: PrintedKind; label: string; period: string; printed: number; computed: number; diff: number; ok: boolean };
export type Calc = { periods: PeriodCalc[]; checks: Check[]; warnings: string[] };

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 100 : null);

export function computeStatement(st: Statement): Calc {
  const warnings: string[] = [];
  const periods: PeriodCalc[] = st.periods.map((_, pi) => {
    const groups = Object.fromEntries(GROUPS.map((g) => [g.id, 0])) as Record<GroupId, number>;
    const split = { salgMat: 0, salgDrikke: 0, vkMat: 0, vkDrikke: 0 };
    let any = false;
    for (const l of st.lines) {
      const v = l.amounts[pi];
      if (v == null || !Number.isFinite(v)) continue;
      any = true;
      groups[l.group] += v;
      if (l.group === "salg" && l.sub === "mat") split.salgMat += v;
      if (l.group === "salg" && l.sub === "drikke") split.salgDrikke += v;
      if (l.group === "varekost" && l.sub === "mat") split.vkMat += v;
      if (l.group === "varekost" && l.sub === "drikke") split.vkDrikke += v;
    }
    for (const k of Object.keys(groups) as GroupId[]) groups[k] = r2(groups[k]);
    const sumSection = (sec: string) => GROUPS.filter((g) => g.section === sec).reduce((s, g) => s + groups[g.id], 0);
    const driftsinntekter = sumSection("drift_inntekt");
    const annen_drift = sumSection("annen_drift");
    const driftskostnader = groups.varekost + groups.lonn + annen_drift + groups.avskrivning;
    const driftsresultat = driftsinntekter - driftskostnader;
    const netto_finans = groups.finansinntekt - groups.finanskostnad;
    const resultat_for_skatt = driftsresultat + netto_finans;
    const totals: Record<TotalId, number> = {
      driftsinntekter: r2(driftsinntekter),
      bruttofortjeneste: r2(driftsinntekter - groups.varekost),
      annen_drift: r2(annen_drift),
      driftskostnader: r2(driftskostnader),
      ebitda: r2(driftsresultat + groups.avskrivning),
      driftsresultat: r2(driftsresultat),
      netto_finans: r2(netto_finans),
      resultat_for_skatt: r2(resultat_for_skatt),
      resultat: r2(resultat_for_skatt - groups.skatt),
    };
    const salg = groups.salg;
    // Mat/drikke-andeler gir bare mening når nesten hele salget og varekostnaden er delt i mat og drikke
    const splitOk = salg > 0 && groups.varekost > 0 && split.salgMat + split.salgDrikke >= salg * 0.9 && split.vkMat + split.vkDrikke >= groups.varekost * 0.9;
    const kpis: Record<KpiId, number | null> = {
      varekost_pst: pct(groups.varekost, salg),
      varekost_mat_pst: splitOk && split.salgMat > 0 && split.vkMat > 0 ? pct(split.vkMat, split.salgMat) : null,
      varekost_drikke_pst: splitOk && split.salgDrikke > 0 && split.vkDrikke > 0 ? pct(split.vkDrikke, split.salgDrikke) : null,
      lonn_pst: pct(groups.lonn, salg),
      prime_pst: pct(groups.varekost + groups.lonn, salg),
      lokaler_pst: pct(groups.lokaler, salg),
      ebitda_pst: pct(totals.ebitda, driftsinntekter),
      drift_pst: pct(totals.driftsresultat, driftsinntekter),
    };
    return { groups, totals, kpis, split: { salgMat: r2(split.salgMat), salgDrikke: r2(split.salgDrikke), vkMat: r2(split.vkMat), vkDrikke: r2(split.vkDrikke) }, empty: !any };
  });

  // Kontrollsummer: summene som står i dokumentet mot det vi regner ut fra linjene
  const checks: Check[] = [];
  const tolFor = (x: number) => Math.max(2, Math.abs(x) * 0.002, st.scale > 1 ? st.scale * 5 : 0);
  for (const p of st.printed) {
    p.amounts.forEach((printed, pi) => {
      if (printed == null || !Number.isFinite(printed) || !periods[pi] || periods[pi].empty) return;
      const c = periods[pi];
      const computed = p.kind === "varekost" ? c.groups.varekost : p.kind === "lonn" ? c.groups.lonn : c.totals[p.kind as TotalId];
      const diff = r2(computed - printed);
      checks.push({ kind: p.kind, label: p.label, period: st.periods[pi].label, printed, computed, diff, ok: Math.abs(diff) <= tolFor(printed) });
    });
  }
  const bad = checks.filter((c) => !c.ok);
  if (bad.length) warnings.push(`${bad.length} av ${checks.length} summer i dokumentet stemmer ikke med summen av linjene. Se kontrollsummene – en linje kan mangle, være lest feil eller ha feil fortegn.`);
  st.periods.forEach((p, pi) => {
    const c = periods[pi];
    if (c.empty || p.kind === "budget") return;
    if (c.groups.salg < 0) warnings.push(`${p.label}: salgsinntektene er negative. Fortegnet kan være snudd (inntekter står ofte med minus i regnskapssystemet).`);
    if (c.groups.varekost < 0) warnings.push(`${p.label}: varekostnaden er negativ. Sjekk varebeholdningsendringen og fortegnet.`);
  });
  if (!st.lines.some((l) => l.group === "salg")) warnings.push("Fant ingen salgsinntekter. Nøkkeltall i prosent av salg kan ikke regnes ut.");
  return { periods, checks, warnings };
}

/** Rydder opp i det som kommer fra Claude, Tripletex eller brukeren før lagring og beregning. */
export function cleanStatement(raw: Partial<Statement> & { lines?: Partial<Line>[] }, applyScale = true): Statement {
  const periods: Period[] = (raw.periods ?? []).slice(0, 36).map((p, i) => ({
    key: String(p?.key || `p${i + 1}`).slice(0, 40),
    label: String(p?.label || `Periode ${i + 1}`).slice(0, 60),
    from: /^\d{4}-\d{2}-\d{2}$/.test(String(p?.from ?? "")) ? String(p!.from) : null,
    to: /^\d{4}-\d{2}-\d{2}$/.test(String(p?.to ?? "")) ? String(p!.to) : null,
    kind: (["actual", "budget", "prior", "total"] as const).includes(p?.kind as PeriodKind) ? (p!.kind as PeriodKind) : "actual",
  }));
  if (!periods.length) throw new Error("Fant ingen perioder (kolonner med beløp) i regnskapet.");
  const scale = raw.scale === 1000 || raw.scale === 1_000_000 ? raw.scale : 1;
  const n = periods.length;
  const amt = (a: unknown[] | undefined) => Array.from({ length: n }, (_, i) => { const v = a?.[i]; return typeof v === "number" && Number.isFinite(v) ? r2(v * (applyScale ? scale : 1)) : null; });
  const lines: Line[] = [];
  for (const l of (raw.lines ?? []).slice(0, 600)) {
    const name = String(l?.name ?? "").trim().slice(0, 120);
    const account = l?.account ? String(l.account).trim().slice(0, 20) : null;
    if (!name && !account) continue;
    const group = isGroupId(l?.group) ? l!.group : null;
    if (!group) continue;
    lines.push({
      id: String(l?.id || `l${lines.length + 1}`).slice(0, 20),
      account, name: name || account || "",
      group, sub: l?.sub === "mat" || l?.sub === "drikke" || l?.sub === "annet" ? l.sub : null,
      amounts: amt(l?.amounts as unknown[]),
      groupSource: l?.groupSource === "bruker" || l?.groupSource === "konto" ? l.groupSource : "ai",
    });
  }
  if (!lines.length) throw new Error("Fant ingen linjer i resultatregnskapet.");
  const printed: Printed[] = (raw.printed ?? []).filter((p) => (PRINTED_KINDS as readonly string[]).includes(String(p?.kind))).slice(0, 40)
    .map((p) => ({ kind: p.kind, label: String(p.label || p.kind).slice(0, 80), amounts: amt(p.amounts as unknown[]) }));
  return {
    company: String(raw.company ?? "").slice(0, 120),
    currency: String(raw.currency || "NOK").slice(0, 3).toUpperCase(),
    scale, // beløpene er allerede ganget opp til kroner; scale brukes bare til avrundingstoleransen i kontrollsummene
    periods, lines, printed,
    notes: (raw.notes ?? []).map((x) => String(x).slice(0, 300)).slice(0, 15),
  };
}

export const groupName = (g: GroupId) => GROUP_BY_ID[g]?.name ?? g;
