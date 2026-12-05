// Henter resultatregnskapet per måned rett fra Tripletex: GET /balanceSheet (saldobalanse) for kontoklasse 3–8.
// dateTo og accountNumberTo er «til og med ikke» (excluding) i Tripletex. balanceChange er periodens bevegelse:
// inntekter står med minus (kredit), kostnader med pluss (debet). Vi snur inntektene så alt leses som i et vanlig resultatregnskap.
// Feltnavnene må verifiseres i testmiljøet (api-test.tripletex.tech) før kunder tar det i bruk.
import { ttx } from "../tripletex";
import { cleanStatement, type Statement, type Sub } from "./compute";
import { GROUP_BY_ID, groupForAccount, type GroupId } from "./groups";

type Row = { account?: { number?: number; name?: string }; balanceChange?: number };

const ym = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const MONTHS = ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "desember"];

export function monthsBetween(from: string, to: string): string[] {
  if (!ym(from) || !ym(to) || from > to) throw new Error("Velg gyldig fra- og til-måned.");
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  while (true) {
    const k = `${y}-${String(m).padStart(2, "0")}`;
    out.push(k);
    if (k === to) break;
    if (out.length >= 24) throw new Error("Hent maks 24 måneder om gangen.");
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
const lastDay = (k: string) => { const [y, m] = k.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const nextFirst = (k: string) => { const [y, m] = k.split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };

/**
 * Tips som er utbetalt gjennom lønnskjøringen (lønnsart 2030 «Tips» eller en lønnsart som heter tips/driks), per måned.
 * Tipsen er de ansattes penger: den kommer inn på en gjeldskonto (ofte 2915) og skal ut igjen mot samme konto. Føres
 * utbetalingen i stedet mot konto 5000, blir den en lønnskostnad den ikke er. Vi trekker den derfor ut av lønnskostnadene.
 * Arbeidsgiveravgiften av tipsen er en ekte kostnad for arbeidsgiver og blir stående.
 * Bruker lønnsslippenes bilagsdato (date), slik at beløpet havner i samme måned som posteringen på 5000.
 * Feltnavnene må verifiseres i testmiljøet. Feiler hentingen (f.eks. uten tilgang til lønn), returneres null.
 */
type Spec = { amount?: number; salaryType?: { number?: string; name?: string } };
type Slip = { date?: string; year?: number; month?: number; specifications?: Spec[] };
export const isTipsType = (t?: { number?: string; name?: string }) => !!t && (String(t.number ?? "").trim() === "2030" || /(^|[^\p{L}])(tips|driks|drikkepenger)([^\p{L}]|$)/iu.test(String(t.name ?? "")));
async function tipsPerMonth(orgId: number, months: string[]): Promise<number[] | null> {
  const out = months.map(() => 0);
  try {
    for (let from = 0; from < 20000; from += 1000) {
      const q = new URLSearchParams({ voucherDateFrom: `${months[0]}-01`, voucherDateTo: nextFirst(months[months.length - 1]), from: String(from), count: "1000", fields: "date,year,month,specifications(amount,salaryType(number,name))" });
      const j = await ttx(orgId, "GET", `/salary/payslip?${q}`);
      const vals = (j?.values ?? []) as Slip[];
      for (const sl of vals) {
        const k = /^\d{4}-\d{2}/.test(String(sl.date ?? "")) ? String(sl.date).slice(0, 7) : sl.year && sl.month ? `${sl.year}-${String(sl.month).padStart(2, "0")}` : "";
        const i = months.indexOf(k);
        if (i < 0) continue;
        for (const sp of sl.specifications ?? []) if (isTipsType(sp.salaryType) && Number.isFinite(sp.amount)) out[i] += Number(sp.amount);
      }
      if (vals.length < 1000) break;
    }
    return out.map((v) => Math.round(v * 100) / 100);
  } catch {
    return null;
  }
}

export async function statementFromTripletex(orgId: number, from: string, to: string, company: string): Promise<Statement> {
  const months = monthsBetween(from, to);
  const byAcc = new Map<number, { name: string; amounts: (number | null)[] }>();
  for (let i = 0; i < months.length; i++) {
    const k = months[i];
    const q = new URLSearchParams({ dateFrom: `${k}-01`, dateTo: nextFirst(k), accountNumberFrom: "3000", accountNumberTo: "8800", count: "2000", fields: "account(number,name),balanceChange" });
    const j = await ttx(orgId, "GET", `/balanceSheet?${q}`);
    for (const r of (j?.values ?? []) as Row[]) {
      const no = Number(r.account?.number);
      if (!Number.isFinite(no) || !r.balanceChange) continue;
      const g = groupForAccount(String(no));
      if (!g) continue;
      const v = GROUP_BY_ID[g].kind === "inc" ? -r.balanceChange : r.balanceChange;
      const cur = byAcc.get(no) ?? { name: r.account?.name ?? String(no), amounts: months.map(() => null) };
      cur.amounts[i] = (cur.amounts[i] ?? 0) + v;
      byAcc.set(no, cur);
    }
  }
  if (!byAcc.size) throw new Error("Tripletex har ingen posteringer på resultatkontoer (klasse 3–8) i perioden.");
  const lines: { id: string; account: string | null; name: string; group: GroupId; sub: Sub; amounts: (number | null)[]; groupSource: "konto" }[] = [...byAcc.entries()].sort((a, b) => a[0] - b[0]).map(([no, x], i) => {
    const name = x.name.toLowerCase();
    const g = groupForAccount(String(no))!;
    const sub: Sub = g === "salg" || g === "varekost" ? (/(^|[^\p{L}])(øl|vin|brennevin|drikke|drikkevarer|mineralvann|brus|kaffe|alkohol|cider|bar)([^\p{L}]|$)/u.test(name) ? "drikke" : /(^|[^\p{L}])(mat|matvarer|kjøkken|food|råvarer?)([^\p{L}]|$)/u.test(name) ? "mat" : null) : null;
    return { id: `l${i + 1}`, account: String(no), name: x.name, group: g, sub, amounts: x.amounts, groupSource: "konto" as const };
  });
  // Tips utbetalt via lønn (ført mot 5000 i stedet for mot gjeldskontoen for tips) holdes utenfor lønnskostnadene
  const notes = ["Hentet fra Tripletex (saldobalanse per måned, kontoklasse 3–8). Ikke bokførte bilag og periodiseringer som ikke er ført ennå, er ikke med."];
  const tips = await tipsPerMonth(orgId, months);
  if (tips && tips.some((v) => v)) {
    lines.push({ id: `l${lines.length + 1}`, account: null, name: "Tips utbetalt via lønn – holdt utenfor (lønnsart 2030)", group: "lonn", sub: null, amounts: tips.map((v) => (v ? -v : null)), groupSource: "konto" as const });
    const sum = tips.reduce((a, b) => a + b, 0);
    notes.push(`Tips utbetalt gjennom lønnskjøringen (${Math.round(sum).toLocaleString("nb-NO")} kr i perioden) er trukket ut av lønnskostnadene. Tipsen er de ansattes penger og skal føres mot gjeldskontoen for tips (f.eks. 2915), ikke som lønnskostnad. Arbeidsgiveravgiften av tipsen er med.`);
  } else if (!tips) notes.push("Fant ikke tips i lønnskjøringene (Restoq har kanskje ikke tilgang til lønn i Tripletex). Er tips ført som lønn på 5000, er den med i lønnskostnadene.");
  return cleanStatement({
    company, currency: "NOK", scale: 1,
    periods: months.map((k) => ({ key: k, label: `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`, from: `${k}-01`, to: lastDay(k), kind: "actual" as const })),
    lines, printed: [],
    notes,
  }, false);
}
