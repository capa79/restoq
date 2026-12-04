// Balansen (eiendeler, egenkapital og gjeld) hentet fra Tripletex: GET /balanceSheet for kontoklasse 1–2.
// To tidspunkter: valgt dato i inneværende år (standard i dag) og 31.12. året før.
// Tripletex lukker ikke resultatkontoene før årsoppgjøret, så resultatet som ikke er overført til egenkapitalen ennå
// tas med som «Udisponert resultat» (= det som mangler for at balansen går opp, dvs. summen av klasse 3–8).
import { ttx } from "../tripletex";

type Row = { account?: { number?: number; name?: string }; balanceOut?: number };
export type BalanceLine = { account: string; name: string; values: [number | null, number | null] };
export type BalanceGroup = { id: string; label: string; side: "assets" | "equity_liab"; lines: BalanceLine[]; total: [number, number] };
export type Balance = { dates: [string, string]; groups: BalanceGroup[]; totals: Record<string, [number, number]>; fetchedAt: string };

/** Grupper etter Norsk Standard kontoplan (NS 4102) */
const GROUPS: { id: string; label: string; side: BalanceGroup["side"]; from: number; to: number; cat: string }[] = [
  { id: "immaterielle", label: "Immaterielle eiendeler", side: "assets", from: 1000, to: 1099, cat: "anlegg" },
  { id: "varige", label: "Varige driftsmidler", side: "assets", from: 1100, to: 1299, cat: "anlegg" },
  { id: "finansielle", label: "Finansielle anleggsmidler", side: "assets", from: 1300, to: 1399, cat: "anlegg" },
  { id: "varer", label: "Varelager", side: "assets", from: 1400, to: 1499, cat: "omlop" },
  { id: "kundefordringer", label: "Kundefordringer", side: "assets", from: 1500, to: 1599, cat: "omlop" },
  { id: "andre_fordringer", label: "Andre fordringer", side: "assets", from: 1600, to: 1799, cat: "omlop" },
  { id: "investeringer", label: "Kortsiktige investeringer", side: "assets", from: 1800, to: 1899, cat: "omlop" },
  { id: "bank", label: "Bankinnskudd og kontanter", side: "assets", from: 1900, to: 1999, cat: "omlop" },
  { id: "egenkapital", label: "Egenkapital", side: "equity_liab", from: 2000, to: 2099, cat: "ek" },
  { id: "avsetninger", label: "Avsetninger for forpliktelser", side: "equity_liab", from: 2100, to: 2199, cat: "langsiktig" },
  { id: "langsiktig", label: "Annen langsiktig gjeld", side: "equity_liab", from: 2200, to: 2399, cat: "langsiktig" },
  { id: "leverandorgjeld", label: "Leverandørgjeld", side: "equity_liab", from: 2400, to: 2499, cat: "kortsiktig" },
  { id: "skatt", label: "Betalbar skatt", side: "equity_liab", from: 2500, to: 2599, cat: "kortsiktig" },
  { id: "offentlig", label: "Skyldige offentlige avgifter (skattetrekk, mva, arbeidsgiveravgift)", side: "equity_liab", from: 2600, to: 2799, cat: "kortsiktig" },
  { id: "utbytte", label: "Utbytte", side: "equity_liab", from: 2800, to: 2899, cat: "kortsiktig" },
  { id: "annen_kortsiktig", label: "Annen kortsiktig gjeld (lønn, feriepenger, påløpte kostnader)", side: "equity_liab", from: 2900, to: 2999, cat: "kortsiktig" },
];

const dayAfter = (d: string) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

export async function balanceAt(orgId: number, date: string): Promise<Map<number, { name: string; out: number }>> {
  const q = new URLSearchParams({ dateFrom: `${date.slice(0, 4)}-01-01`, dateTo: dayAfter(date), accountNumberFrom: "1000", accountNumberTo: "3000", count: "3000", fields: "account(number,name),balanceOut" });
  const j = await ttx(orgId, "GET", `/balanceSheet?${q}`);
  const m = new Map<number, { name: string; out: number }>();
  for (const r of (j?.values ?? []) as Row[]) {
    const no = Number(r.account?.number);
    if (!Number.isFinite(no) || no < 1000 || no > 2999) continue;
    const cur = m.get(no) ?? { name: r.account?.name ?? String(no), out: 0 };
    cur.out += Number(r.balanceOut) || 0;
    m.set(no, cur);
  }
  return m;
}

/** Balansen per `date` (inneværende år) og per 31.12. året før */
export async function balanceFromTripletex(orgId: number, date: string): Promise<Balance> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error("Ugyldig dato.");
  const prev = `${Number(date.slice(0, 4)) - 1}-12-31`;
  const a = await balanceAt(orgId, date);
  const b = await balanceAt(orgId, prev);
  if (!a.size && !b.size) throw new Error("Tripletex har ingen saldoer på balansekontoer (klasse 1–2).");
  const accounts = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y);
  // Eiendeler står med pluss (debet); egenkapital og gjeld snus så de også vises med pluss (kredit)
  const sign = (no: number) => (no < 2000 ? 1 : -1);
  const groups: BalanceGroup[] = GROUPS.map((g) => {
    const lines = accounts.filter((no) => no >= g.from && no <= g.to).map((no) => {
      const va = a.get(no), vb = b.get(no);
      return { account: String(no), name: (va ?? vb)!.name, values: [va ? Math.round(va.out * sign(no)) : null, vb ? Math.round(vb.out * sign(no)) : null] as [number | null, number | null] };
    }).filter((l) => (l.values[0] ?? 0) !== 0 || (l.values[1] ?? 0) !== 0);
    const total: [number, number] = [lines.reduce((t, l) => t + (l.values[0] ?? 0), 0), lines.reduce((t, l) => t + (l.values[1] ?? 0), 0)];
    return { id: g.id, label: g.label, side: g.side, lines, total };
  });
  // Udisponert resultat: det som gjør at eiendeler = egenkapital + gjeld (resultatkontoene er ikke lukket ennå)
  const sumOut = (m: Map<number, { out: number }>) => [...m.values()].reduce((t, x) => t + x.out, 0);
  const undisp: [number, number] = [Math.round(sumOut(a)), Math.round(sumOut(b))];
  const ek = groups.find((g) => g.id === "egenkapital")!;
  if (undisp[0] !== 0 || undisp[1] !== 0) {
    ek.lines.push({ account: "", name: "Udisponert resultat (ikke overført til egenkapitalen ennå)", values: [undisp[0] || null, undisp[1] || null] });
    ek.total = [ek.total[0] + undisp[0], ek.total[1] + undisp[1]];
  }
  const cat = (c: string) => GROUPS.filter((g) => g.cat === c).map((g) => g.id);
  const sumCat = (ids: string[]): [number, number] => [0, 1].map((i) => groups.filter((g) => ids.includes(g.id)).reduce((t, g) => t + g.total[i], 0)) as [number, number];
  const anlegg = sumCat(cat("anlegg")), omlop = sumCat(cat("omlop")), ekT = sumCat(cat("ek")), lang = sumCat(cat("langsiktig")), kort = sumCat(cat("kortsiktig"));
  const totals = {
    anlegg, omlop, eiendeler: [anlegg[0] + omlop[0], anlegg[1] + omlop[1]] as [number, number],
    egenkapital: ekT, langsiktig: lang, kortsiktig: kort, gjeld: [lang[0] + kort[0], lang[1] + kort[1]] as [number, number],
    ek_og_gjeld: [ekT[0] + lang[0] + kort[0], ekT[1] + lang[1] + kort[1]] as [number, number],
  };
  return { dates: [date, prev], groups, totals, fetchedAt: new Date().toISOString() };
}
