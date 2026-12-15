// Kontroll av arbeidstid mot arbeidsmiljøloven kapittel 10 og 11. Ingen AI: alt regnes ut her, så funnene alltid
// bygger på vaktene og lovens tall. Vaktene er planlagte vakter fra Planday (start–slutt, inkludert pauser), ikke
// faktisk stemplet tid. Pauser regnes som arbeidstid (aml. § 10-9 (1) når arbeidstaker ikke fritt kan forlate
// arbeidsplassen) – det gir en forsiktig kontroll.
//
// Tidspunktene tolkes som lokal tid (Planday sender lokal tid), og regnes i millisekunder som om de var UTC,
// slik at sommertid ikke forskyver noe.
import { redDays } from "./holidays";
import type { Finding, HrSettings } from "./types";

export type Shift = { id: number; date: string; start: number; end: number; minutes: number };
export type EmpShifts = {
  key: string;
  name: string;
  shifts: Shift[];
  birthDate?: string;
  agreements?: { sunday?: boolean; averaging?: boolean; sundayFrom?: string | null };
  hoursWeek?: number;
  percent?: number;
};

const H = 3_600_000;
const D = 24 * H;
const pad = (n: number) => String(n).padStart(2, "0");
export const isoOfMs = (t: number) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => isoOfMs(dayMs(iso) + n * D);
const hm = (t: number) => { const d = new Date(t); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const dm = (t: number) => { const d = new Date(t); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`; };
const when = (t: number) => `${dm(t)} kl. ${hm(t)}`;
const h1 = (ms: number) => (Math.round((ms / H) * 10) / 10).toLocaleString("nb-NO");
/** «1 time» / «2,5 timer» */
const ht = (ms: number) => `${h1(ms)} ${Math.round((ms / H) * 10) / 10 === 1 ? "time" : "timer"}`;
/** Mandag i uka (ISO) */
export const monday = (iso: string) => { const t = dayMs(iso); const wd = (new Date(t).getUTCDay() + 6) % 7; return isoOfMs(t - wd * D); };
export const isoWeek = (iso: string) => {
  const d = new Date(dayMs(iso)); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - first.getTime()) / D - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
};
export const ageAt = (birth: string, iso: string) => {
  const [by, bm, bd] = birth.split("-").map(Number); const [y, m, d] = iso.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
};

/** Tid i [a, b) som overlapper vaktene */
const overlap = (shifts: Shift[], a: number, b: number) => shifts.reduce((t, s) => t + Math.max(0, Math.min(b, s.end) - Math.max(a, s.start)), 0);

type Ctx = {
  /** Første dag funn skal rapporteres for (dagene før er bare kontekst) */
  from: string;
  to: string;
  /** Dagene vaktene er hentet for (for ukentlig fri vurderes bare hele uker innenfor) */
  dataFrom: string;
  dataTo: string;
  today: string;
  settings: HrSettings;
};

export function checkWorkTime(emps: EmpShifts[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const add = (f: Omit<Finding, "id"> & { key: string }) => {
    const id = `${f.rule}|${f.emp}|${f.key}`;
    if (seen.has(id)) return;
    seen.add(id);
    const { key: _k, ...rest } = f; void _k;
    out.push({ id, ...rest });
  };
  const s = ctx.settings;
  const inRange = (iso: string) => iso >= ctx.from && iso <= ctx.to;
  const planned = (iso: string) => iso > ctx.today;
  const restD = Math.max(8, Math.min(11, s.dailyRest || 11));
  const restW = Math.max(28, Math.min(35, s.weeklyRest || 35));
  const ot = s.overtime === "tillitsvalgt" ? { w: 20, m4: 50, y: 300, rule: "aml. § 10-6 (5)" } : { w: 10, m4: 25, y: 200, rule: "aml. § 10-6 (4)" };
  const red = redDays(addDays(ctx.dataFrom, -1), addDays(ctx.dataTo, 1));
  const nights = new Set<string>();

  for (const e of emps) {
    const sh = [...e.shifts].filter((x) => x.end > x.start).sort((a, b) => a.start - b.start);
    if (!sh.length) continue;
    const base = { emp: e.key, name: e.name };
    const minorOn = (iso: string) => !!e.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(e.birthDate) && ageAt(e.birthDate, iso) < 18;

    // ── Samlet arbeidstid over 13 timer i løpet av 24 timer (aml. § 10-6 (8))
    for (const x of sh) {
      const iso = isoOfMs(x.start);
      if (!inRange(iso)) continue;
      const w = overlap(sh, x.start, x.start + D);
      if (w > 13 * H) add({ ...base, key: iso, kind: "arbeidstid", severity: "brudd", rule: "aml. § 10-6 (8)", date: iso, planned: planned(iso),
        title: "Over 13 timer arbeid i løpet av 24 timer",
        detail: `${h1(w)} timer fra ${when(x.start)}. Samlet arbeidstid (inkludert overtid) må ikke overstige 13 timer i løpet av 24 timer.` });
    }

    // ── Daglig arbeidsfri (aml. § 10-8 (1), ev. (3) ved avtale med tillitsvalgte)
    {
      let blockStart = sh[0].start;
      for (let i = 1; i < sh.length; i++) {
        const prev = sh[i - 1], cur = sh[i];
        const gap = cur.start - prev.end;
        if (gap >= restD * H) { blockStart = cur.start; continue; }
        // Vaktene henger sammen uten nok hvile: blokken kan ikke vare lenger enn 24 − hviletiden
        if (cur.end - blockStart > (24 - restD) * H) {
          const iso = isoOfMs(cur.start);
          if (inRange(iso)) add({ ...base, key: iso, kind: "arbeidstid", severity: "brudd", rule: restD < 11 ? "aml. § 10-8 (1) og (3)" : "aml. § 10-8 (1)", date: iso, planned: planned(iso),
            title: `Mindre enn ${restD} timer fri mellom vaktene`,
            detail: `Bare ${ht(Math.max(0, gap))} fri mellom vakt slutt ${when(prev.end)} og neste vakt ${when(cur.start)}. Arbeidstaker skal ha minst ${restD} timer sammenhengende arbeidsfri i løpet av 24 timer${restD < 11 ? " (redusert etter avtale med tillitsvalgte)" : ""}.` });
          blockStart = cur.start;
        }
      }
    }

    // ── Per uke (mandag–søndag): ukentlig arbeidsfri, overtid og samlet arbeidstid
    const weeks = new Map<string, Shift[]>();
    for (const x of sh) { const m = monday(isoOfMs(x.start)); if (!weeks.has(m)) weeks.set(m, []); weeks.get(m)!.push(x); }
    const avg = !!e.agreements?.averaging;
    const limDay = avg ? 10 : 9, limWeek = avg ? 48 : 40;
    const otByWeek: { mon: string; ot: number; hours: number }[] = [];
    for (const [mon, list] of [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const a = dayMs(mon), b = a + 7 * D;
      const sun = addDays(mon, 6);
      const total = overlap(sh, a, b);
      // Overtid: det største av timer over ukegrensen og summen av timer over dagsgrensen
      let dayExcess = 0;
      for (let d = 0; d < 7; d++) dayExcess += Math.max(0, overlap(sh, a + d * D, a + (d + 1) * D) - limDay * H);
      const otW = Math.max(0, total - limWeek * H, dayExcess);
      otByWeek.push({ mon, ot: otW, hours: total });
      const rep = sun >= ctx.from && mon <= ctx.to;
      if (!rep) continue;
      const wk = isoWeek(mon);
      // Ukentlig arbeidsfri: bare hele uker der vi har alle vaktene
      if (mon >= ctx.dataFrom && sun <= ctx.dataTo && list.length) {
        let longest = 0, t = a;
        for (const x of sh) { if (x.end <= a || x.start >= b) continue; longest = Math.max(longest, Math.max(a, x.start) - t); t = Math.max(t, Math.min(b, x.end)); }
        longest = Math.max(longest, b - t);
        if (longest < restW * H) add({ ...base, key: mon, kind: "arbeidstid", severity: "brudd", rule: restW < 35 ? "aml. § 10-8 (2) og (3)" : "aml. § 10-8 (2)", date: mon, planned: planned(sun),
          title: `Mindre enn ${restW} timer sammenhengende fri i uke ${wk}`,
          detail: `Lengste sammenhengende fri i uke ${wk} (${dm(a)}–${dm(b - D)}) er ${h1(longest)} timer. Arbeidstaker skal ha minst ${restW} timer sammenhengende arbeidsfri i løpet av sju dager.` });
      }
      if (!ctx.settings.tariffBound && total > 48 * H) add({ ...base, key: mon, kind: "arbeidstid", severity: "brudd", rule: "aml. § 10-6 (8)", date: mon, planned: planned(sun),
        title: `${h1(total)} timer i uke ${wk}`,
        detail: `Samlet arbeidstid må ikke overstige 48 timer i løpet av sju dager. Grensen kan bare gjennomsnittsberegnes over åtte uker etter skriftlig avtale med tillitsvalgte i virksomhet bundet av tariffavtale.` });
      if (otW > ot.w * H) add({ ...base, key: mon, kind: "arbeidstid", severity: "brudd", rule: ot.rule, date: mon, planned: planned(sun),
        title: `${ht(otW)} overtid i uke ${wk}`,
        detail: `Overtid er arbeid utover ${limDay} timer per døgn eller ${limWeek} timer per uke${avg ? " (gjennomsnittsberegnet arbeidstid etter skriftlig avtale, aml. § 10-5 (1))" : " (aml. § 10-4)"}. Grensen er ${ot.w} timer i løpet av sju dager.` });
    }
    // Overtid over fire sammenhengende uker og hele perioden
    for (let i = 0; i + 3 < otByWeek.length; i++) {
      const four = otByWeek.slice(i, i + 4);
      if (dayMs(four[3].mon) - dayMs(four[0].mon) !== 21 * D) continue; // bare sammenhengende uker
      const sum = four.reduce((t, x) => t + x.ot, 0);
      const last = addDays(four[3].mon, 6);
      if (sum > ot.m4 * H && last >= ctx.from) add({ ...base, key: four[0].mon, kind: "arbeidstid", severity: "brudd", rule: ot.rule, date: four[0].mon, planned: planned(last),
        title: `${ht(sum)} overtid på fire uker`,
        detail: `Uke ${isoWeek(four[0].mon)}–${isoWeek(four[3].mon)}: overtiden må ikke overstige ${ot.m4} timer i løpet av fire sammenhengende uker.` });
    }
    const otRep = otByWeek.filter((x) => addDays(x.mon, 6) >= ctx.from && x.mon <= ctx.to);
    const otSum = otRep.reduce((t, x) => t + x.ot, 0);
    if (otSum > ot.y * H) add({ ...base, key: "sum", kind: "arbeidstid", severity: "brudd", rule: ot.rule, date: ctx.from,
      title: `${ht(otSum)} overtid i perioden`, detail: `Overtiden må ikke overstige ${ot.y} timer innenfor en periode på 52 uker.` });
    else if (otSum > 0) add({ ...base, key: "sum", kind: "arbeidstid", severity: "info", rule: "aml. § 10-6", date: ctx.from,
      title: `${ht(otSum)} overtid i perioden`,
      detail: `${otRep.filter((x) => x.ot > 0).map((x) => `uke ${isoWeek(x.mon)}: ${h1(x.ot)} t`).join(", ")}. Overtid er bare tillatt ved særlig og tidsavgrenset behov (aml. § 10-6 (1)) og gir minst 40 % tillegg (aml. § 10-6 (11)). Grensen er ${ot.y} timer per 52 uker.` });
    if (avg && otRep.length >= 4) {
      const mean = otRep.reduce((t, x) => t + x.hours, 0) / otRep.length;
      if (mean > 40 * H) add({ ...base, key: "snitt", kind: "arbeidstid", severity: "varsel", rule: "aml. § 10-5 (1)", date: ctx.from,
        title: `Snitt ${h1(mean)} timer per uke med gjennomsnittsberegning`,
        detail: `Med gjennomsnittsberegnet arbeidstid må den alminnelige arbeidstiden i snitt ikke bli lenger enn 40 timer per uke over avtaleperioden (høyst 52 uker). Snittet i den kontrollerte perioden (${otRep.length} uker) er over dette.` });
    }
    if (ctx.settings.tariffBound) {
      // Gjennomsnittsberegning av 48-timersgrensen over åtte uker (avtale med tillitsvalgte)
      for (let i = 0; i + 7 < otByWeek.length; i++) {
        const eight = otByWeek.slice(i, i + 8);
        if (dayMs(eight[7].mon) - dayMs(eight[0].mon) !== 49 * D) continue;
        const mean = eight.reduce((t, x) => t + x.hours, 0) / 8;
        if (mean > 48 * H && addDays(eight[7].mon, 6) >= ctx.from) add({ ...base, key: eight[0].mon, kind: "arbeidstid", severity: "brudd", rule: "aml. § 10-6 (8)", date: eight[0].mon,
          title: `Snitt ${h1(mean)} timer per uke over åtte uker`, detail: `Samlet arbeidstid kan gjennomsnittsberegnes over åtte uker, men snittet må ikke overstige 48 timer per uke.` });
      }
    }

    // ── Søn- og helgedager (aml. § 10-8 (4) og § 10-10)
    {
      const days = red.filter((r) => isoOfMs(r.start) >= ctx.dataFrom && r.date <= ctx.dataTo).map((r) => ({ ...r, worked: overlap(sh, r.start, r.end) > 0 }));
      // Søndagsavtalen gjelder fra den ble signert (sundayFrom); før det gjelder hovedregelen
      const agreedFrom = e.agreements?.sunday ? (e.agreements.sundayFrom || "0000-00-00") : null;
      {
        for (let i = 1; i < days.length; i++) {
          const a = days[i - 1], b = days[i];
          if (agreedFrom && b.date >= agreedFrom) continue;
          if (a.worked && b.worked && inRange(b.date)) add({ ...base, key: b.date, kind: "arbeidstid", severity: "brudd", rule: "aml. § 10-8 (4)", date: b.date, planned: planned(b.date),
            title: `Arbeid på to søn-/helgedager etter hverandre (${dm(dayMs(a.date))} og ${dm(dayMs(b.date))})`,
            detail: `Den som har arbeidet på en søn- eller helgedag (${a.name.toLowerCase()} ${dm(dayMs(a.date))}), skal ha fri følgende søn- og helgedagsdøgn (${b.name.toLowerCase()} ${dm(dayMs(b.date))}). Arbeid fra kl. 18 dagen før til kl. 22 regnes som søn- og helgedagsarbeid (aml. § 10-10 (1)). Unntak krever skriftlig avtale med arbeidstakeren om fri i snitt annenhver søn-/helgedag over 26 uker.` });
        }
      }
      if (agreedFrom) {
        for (let i = 3; i < days.length; i++) {
          const four = days.slice(i - 3, i + 1);
          if (four[0].date < agreedFrom) continue;
          if (four.every((x) => x.worked) && inRange(four[3].date)) add({ ...base, key: four[3].date, kind: "arbeidstid", severity: "brudd", rule: "aml. § 10-8 (4)", date: four[3].date, planned: planned(four[3].date),
            title: "Arbeid på fire søn-/helgedager på rad",
            detail: `Selv med skriftlig avtale om gjennomsnittsberegning skal det ukentlige fridøgnet minst hver fjerde uke falle på en søn- eller helgedag (${four.map((x) => dm(dayMs(x.date))).join(", ")}).` });
        }
        const rep = days.filter((x) => inRange(x.date) && x.date >= agreedFrom);
        const w = rep.filter((x) => x.worked).length;
        if (rep.length >= 4 && w / rep.length > 0.5) add({ ...base, key: "snitt", kind: "arbeidstid", severity: "varsel", rule: "aml. § 10-8 (4)", date: ctx.from,
          title: `Arbeid på ${w} av ${rep.length} søn-/helgedager`,
          detail: `Avtalen om gjennomsnittsberegning krever fri i snitt annenhver søn- og helgedag over 26 uker. I den kontrollerte perioden er mer enn halvparten arbeidet – følg med på resten av 26-ukersperioden.` });
      }
    }

    // ── Arbeidstakere under 18 år (aml. kapittel 11)
    for (const [mon, list] of weeks) {
      void list;
      const a = dayMs(mon);
      for (let d = 0; d < 7; d++) {
        const iso = addDays(mon, d);
        if (!inRange(iso) || !minorOn(iso)) continue;
        const day = overlap(sh, a + d * D, a + (d + 1) * D);
        if (day > 8 * H) add({ ...base, key: iso, kind: "ungdom", severity: "brudd", rule: "aml. § 11-2 (3)", date: iso, planned: planned(iso),
          title: `Under 18 år: ${h1(day)} timer på én dag`, detail: "For arbeidstakere under 18 år må arbeidstiden ikke overstige 8 timer i døgnet og 40 timer i uken." });
        const late = overlap(sh, a + d * D + 23 * H, a + d * D + 30 * H);
        const evening = overlap(sh, a + d * D + 21 * H, a + d * D + 23 * H);
        if (late > 0) add({ ...base, key: iso + "n", kind: "ungdom", severity: "brudd", rule: "aml. § 11-3", date: iso, planned: planned(iso),
          title: "Under 18 år: arbeid mellom kl. 23 og 06", detail: "Ungdom under 18 år som ikke er opplæringspliktig, skal ha arbeidsfri mellom kl. 23 og 06 (opplæringspliktige mellom kl. 20 og 06)." });
        else if (evening > 0) add({ ...base, key: iso + "k", kind: "ungdom", severity: "varsel", rule: "aml. § 11-3", date: iso, planned: planned(iso),
          title: "Under 18 år: arbeid etter kl. 21", detail: "Arbeid mellom kl. 21 og 23 er nattarbeid og bare tillatt for ungdom over 15 år som ikke er opplæringspliktige, på vilkårene i forskrift om organisering, ledelse og medvirkning § 12-9. Opplæringspliktige skal ha fri fra kl. 20." });
      }
      const sun = addDays(mon, 6);
      if (minorOn(sun) && sun >= ctx.from && mon <= ctx.to) {
        const tot = overlap(sh, a, a + 7 * D);
        if (tot > 40 * H) add({ ...base, key: mon, kind: "ungdom", severity: "brudd", rule: "aml. § 11-2 (3)", date: mon, planned: planned(sun),
          title: `Under 18 år: ${h1(tot)} timer i uke ${isoWeek(mon)}`, detail: "For arbeidstakere under 18 år må arbeidstiden ikke overstige 40 timer i uken." });
      }
    }

    // Nattarbeid for voksne (kl. 21–06) – bare til orientering
    if (sh.some((x) => inRange(isoOfMs(x.start)) && !minorOn(isoOfMs(x.start)) && overlap([x], dayMs(isoOfMs(x.start)) + 21 * H, dayMs(isoOfMs(x.start)) + 30 * H) > 0)) nights.add(e.name);
  }
  if (nights.size) out.push({ id: "aml. § 10-11|org|natt", kind: "arbeidstid", severity: "info", rule: "aml. § 10-11", emp: null, name: "", date: ctx.from,
    title: `${nights.size} ${nights.size === 1 ? "ansatt har" : "ansatte har"} vakter etter kl. 21 (nattarbeid)`,
    detail: "Arbeid mellom kl. 21 og 06 er nattarbeid. Det er bare tillatt når arbeidets art gjør det nødvendig (aml. § 10-11). Kontroller at nattarbeidet er nødvendig og at de særlige reglene for nattarbeid følges." });
  return out;
}
