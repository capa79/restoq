// Søn- og helgedager i Norge og tidsrommet der arbeid regnes som søn- og helgedagsarbeid.
// Aml. § 10-10 (1): arbeidsfri fra kl. 18 dagen før en søn- eller helgedag til kl. 22 dagen før neste virkedag;
// på jul-, påske- og pinseaften fra kl. 15. Helgedager etter helligdagsloven, og 1. og 17. mai, som etter
// lov om 1. og 17. mai som høgtidsdager er likestilt med søndager.

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addD = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };

/** 1. påskedag (gregoriansk, «anonym» algoritme) */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad(month)}-${pad(day)}`;
}

/** Helgedager (ikke vanlige søndager) med navn for et år */
export function holidays(y: number): Record<string, string> {
  const e = easter(y);
  return {
    [`${y}-01-01`]: "1. nyttårsdag",
    [addD(e, -3)]: "Skjærtorsdag",
    [addD(e, -2)]: "Langfredag",
    [e]: "1. påskedag",
    [addD(e, 1)]: "2. påskedag",
    [`${y}-05-01`]: "1. mai",
    [`${y}-05-17`]: "17. mai",
    [addD(e, 39)]: "Kristi himmelfartsdag",
    [addD(e, 49)]: "1. pinsedag",
    [addD(e, 50)]: "2. pinsedag",
    [`${y}-12-25`]: "1. juledag",
    [`${y}-12-26`]: "2. juledag",
  };
}

export type RedDay = { date: string; name: string; sunday: boolean; /** Tidsrom (ms, lokal tid tolket som UTC) */ start: number; end: number };

const ms = (date: string, hh: number) => Date.parse(`${date}T${pad(hh)}:00:00Z`);

/** Alle søn- og helgedager mellom from og to (inkl.), med tidsrommet der arbeid regnes som søn- og helgedagsarbeid. */
export function redDays(from: string, to: string): RedDay[] {
  const out: RedDay[] = [];
  const years = new Set<number>();
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.add(y);
  const hol: Record<string, string> = {};
  for (const y of years) Object.assign(hol, holidays(y));
  for (let d = from; d <= to; d = addD(d, 1)) {
    const sunday = new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
    if (!sunday && !hol[d]) continue;
    const name = hol[d] ?? "Søndag";
    // Aftnene før 1. juledag, 1. påskedag og 1. pinsedag: fra kl. 15
    const eve = name === "1. juledag" || name === "1. påskedag" || name === "1. pinsedag";
    out.push({ date: d, name, sunday, start: ms(addD(d, -1), eve ? 15 : 18), end: ms(d, 22) });
  }
  return out;
}
