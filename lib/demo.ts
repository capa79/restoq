// Demokunde: fiktive leverandører, varer, ukesalg, tellinger, bestillinger, varemottak, avskrivninger, fakturaer og ansatte.
// Brukes til å vise Restoq/Dispo til nye kunder og partnere (f.eks. LetME). Alle tall og navn er oppdiktet.
// Datoene regnes fra dagen dataene lastes inn, så demoen ser «fersk» ut – last inn på nytt rett før en demo.
import { db, audit } from "./db";
import { createInvoice, putDoc, getDoc, type Invoice } from "./invoices";
import { addDays, dayMs, isoWeek, monday } from "./hr/rules";
import type { Employee } from "./hr/types";
import { seedEasytableDemo } from "./easytable";
import { encrypt } from "./crypto";
import { statementFromTripletex } from "./pl/tripletex";
import { computeStatement } from "./pl/compute";
import { newPlId, putPl, restoqContext, type PlDoc } from "./pl/store";
import { explainStatement } from "./pl/explain";
import { putBudget } from "./pl/budget";
import { demoBudget } from "./tripletex-demo";

const todayOslo = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
const weekday = (iso: string) => new Date(dayMs(iso)).getUTCDay();
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Enkel, fast tallrekke (samme demo hver gang for samme dato) */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

type Sup = { code: string; name: string; wd: number[]; days: string; interval: number; lead: number; safety: number; fees: string; notes: string; email: string; address: string; zip: string; city: string; everyOther?: boolean };
const SUPPLIERS: Sup[] = [
  { code: "FG", name: "Fjordgrossisten AS", wd: [2, 5], days: "Tirsdag og fredag", interval: 3.5, lead: 1, safety: 2, fees: "Frakt 150 kr per levering under 3 000 kr", notes: "Bestill innen kl. 12 dagen før levering.", email: "ordre@fjordgrossisten.example", address: "Lagerveien 12", zip: "0668", city: "Oslo" },
  { code: "GV", name: "Grønn Vei Frukt & Grønt AS", wd: [1, 4], days: "Mandag og torsdag", interval: 3.5, lead: 1, safety: 1, fees: "Småordregebyr 350 kr under 1 500 kr", notes: "Bestill før kl. 14 for levering neste dag.", email: "bestilling@gronnvei.example", address: "Grøntveien 4", zip: "1407", city: "Vinterbro" },
  { code: "HB", name: "Havbris Sjømat AS", wd: [3], days: "Onsdag", interval: 7, lead: 1, safety: 1, fees: "Frakt 250 kr per levering", notes: "Fersk fisk kun onsdag. Bestill innen tirsdag kl. 10.", email: "salg@havbris.example", address: "Kaia 7", zip: "0150", city: "Oslo" },
  { code: "NL", name: "Nordlys Drikke AS", wd: [4], days: "Torsdag, annenhver uke", interval: 14, lead: 2, safety: 7, fees: "Pant faktureres etter levering", notes: "Minstebestilling 3 000 kr.", email: "ordre@nordlysdrikke.example", address: "Bryggerigata 2", zip: "0458", city: "Oslo", everyOther: true },
];

// [leverandør, varenr, navn, enhet, hovedkategori, underkategori, lagertype, pris eks. mva, forbruk per uke ved 130 000 kr salg, pakning, holdbarhet i dager]
type Row = [string, string, string, string, string, string, string, number, number, number, number | null];
const ITEMS: Row[] = [
  ["FG", "10021", "KYLLINGFILET 2,5 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 119, 14, 2.5, 6],
  ["FG", "10034", "KJØTTDEIG STORFE 14 % 2 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 129, 10, 2, 5],
  ["FG", "10047", "ENTRECÔTE HEL CA 3 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 389, 6, 3, 10],
  ["FG", "10058", "BACON SKIVET 1 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 139, 4, 1, 14],
  ["FG", "20011", "MELK LETT 1 L", "stk", "Mat", "Meieri", "Kjøl", 22.5, 24, 1, 8],
  ["FG", "20024", "FLØTE 38 % 1 L", "stk", "Mat", "Meieri", "Kjøl", 48, 14, 1, 14],
  ["FG", "20031", "SMØR USALTET 500 G", "stk", "Mat", "Meieri", "Kjøl", 62, 10, 1, 60],
  ["FG", "20045", "PARMIGIANO REGGIANO 1 KG", "kg", "Mat", "Meieri", "Kjøl", 329, 1.5, 1, 60],
  ["FG", "20052", "MOZZARELLA FIOR DI LATTE 125 G", "stk", "Mat", "Meieri", "Kjøl", 18.9, 30, 1, 12],
  ["FG", "20068", "RØMME 18 % 1 L", "stk", "Mat", "Meieri", "Kjøl", 39, 6, 1, 21],
  ["FG", "20073", "EGG L 30 STK", "brett", "Mat", "Ferskt", "Kjøl", 89, 6, 1, 21],
  ["FG", "30012", "HVETEMEL TIPO 00 25 KG", "sekk", "Mat", "Tørrvarer", "Tørr", 389, 0.8, 1, 365],
  ["FG", "30027", "OLIVENOLJE EXTRA VIRGIN 5 L", "kanne", "Mat", "Tørrvarer", "Tørr", 549, 1.6, 1, 540],
  ["FG", "30033", "RIS ARBORIO 1 KG", "kg", "Mat", "Tørrvarer", "Tørr", 54, 4, 1, 365],
  ["FG", "30048", "PASTA RIGATONI 3 KG", "pk", "Mat", "Tørrvarer", "Tørr", 119, 2.5, 1, 540],
  ["FG", "30051", "TOMATER HERMETISKE 2,5 KG", "boks", "Mat", "Tørrvarer", "Tørr", 59, 6, 6, 730],
  ["FG", "30066", "HAVSALT FLAK 1,25 KG", "stk", "Mat", "Tørrvarer", "Tørr", 129, 0.4, 1, null],
  ["FG", "30079", "SUKKER 1 KG", "kg", "Mat", "Tørrvarer", "Tørr", 24, 2, 1, null],
  ["FG", "30084", "BALSAMICO 5 L", "kanne", "Mat", "Tørrvarer", "Tørr", 389, 0.3, 1, null],
  ["FG", "40015", "POMMES FRITES 4 X 2,5 KG", "kartong", "Mat", "Ferskt", "Frys", 329, 3, 1, 300],
  ["FG", "40022", "VANILJEIS 5 L", "stk", "Mat", "Ferskt", "Frys", 249, 1.2, 1, 270],
  ["FG", "40038", "BRIOCHE BURGERBRØD 12 STK", "pk", "Mat", "Brød og bakst", "Frys", 119, 6, 1, 180],
  ["FG", "50011", "KAFFE ESPRESSO HELE BØNNER 1 KG", "kg", "Drikke", "Kaffe og te", "Tørr", 289, 4, 1, 270],
  ["FG", "50027", "HAVREDRIKK BARISTA 1 L", "stk", "Drikke", "Alkoholfritt", "Romtemp.", 32, 12, 6, 180],
  ["FG", "60014", "SERVIETTER 2-LAG 33 CM 2000 STK", "kartong", "Driftsmateriell", "Engangsutstyr", "Tørr", 329, 0.5, 1, null],
  ["FG", "60023", "TAKE-AWAY BOKS KRAFT 1000 ML 300 STK", "kartong", "Emballasje", "Take-away", "Tørr", 459, 0.4, 1, null],
  ["FG", "60031", "OPPVASKMIDDEL MASKIN 10 L", "kanne", "Rengjøring og hygiene", "Renhold", "Tørr", 389, 0.6, 1, null],
  ["FG", "60045", "HANSKER NITRIL M 100 STK", "eske", "Driftsmateriell", "Engangsutstyr", "Tørr", 89, 2, 1, null],
  ["GV", "101", "POTETER MANDEL 10 KG", "sekk", "Mat", "Frukt og grønnsaker", "Kjøl", 229, 2, 1, 21],
  ["GV", "102", "LØK GUL 10 KG", "sekk", "Mat", "Frukt og grønnsaker", "Romtemp.", 129, 1.2, 1, 30],
  ["GV", "103", "HVITLØK 1 KG", "kg", "Mat", "Frukt og grønnsaker", "Romtemp.", 89, 1, 1, 30],
  ["GV", "104", "SITRON", "kg", "Mat", "Frukt og grønnsaker", "Kjøl", 39, 6, 1, 14],
  ["GV", "105", "LIME", "kg", "Mat", "Frukt og grønnsaker", "Kjøl", 59, 3, 1, 14],
  ["GV", "106", "TOMAT CHERRY 250 G", "kurv", "Mat", "Frukt og grønnsaker", "Kjøl", 24, 20, 1, 7],
  ["GV", "107", "ROMANOSALAT 3 PK", "pk", "Mat", "Frukt og grønnsaker", "Kjøl", 39, 15, 1, 6],
  ["GV", "108", "RUCCOLA 500 G", "pose", "Mat", "Frukt og grønnsaker", "Kjøl", 69, 5, 1, 5],
  ["GV", "109", "AVOKADO SPISEMODEN", "stk", "Mat", "Frukt og grønnsaker", "Kjøl", 14, 30, 1, 5],
  ["GV", "110", "GULROT 10 KG", "sekk", "Mat", "Frukt og grønnsaker", "Kjøl", 149, 0.8, 1, 30],
  ["GV", "111", "CHAMPIGNON 2 KG", "kurv", "Mat", "Frukt og grønnsaker", "Kjøl", 129, 2, 1, 6],
  ["GV", "112", "BASILIKUM POTTE", "stk", "Mat", "Garnityr", "Kjøl", 29, 12, 1, 7],
  ["GV", "113", "PERSILLE BUNT", "stk", "Mat", "Garnityr", "Kjøl", 19, 10, 1, 7],
  ["GV", "114", "RØDLØK 5 KG", "sekk", "Mat", "Frukt og grønnsaker", "Romtemp.", 99, 1, 1, 30],
  ["GV", "115", "AGURK", "stk", "Mat", "Frukt og grønnsaker", "Kjøl", 15, 12, 1, 10],
  ["GV", "116", "PAPRIKA RØD 5 KG", "kasse", "Mat", "Frukt og grønnsaker", "Kjøl", 249, 0.8, 1, 10],
  ["GV", "117", "MYNTE POTTE", "stk", "Mat", "Garnityr", "Kjøl", 29, 8, 1, 7],
  ["HB", "201", "LAKSEFILET FERSK CA 1,5 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 189, 9, 1.5, 4],
  ["HB", "202", "TORSKELOIN FERSK", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 249, 5, 1, 3],
  ["HB", "203", "REKER KOKTE 1 KG", "kg", "Mat", "Kjøtt og fisk", "Kjøl", 169, 3, 1, 4],
  ["HB", "204", "BLÅSKJELL 1 KG", "pose", "Mat", "Kjøtt og fisk", "Kjøl", 79, 6, 1, 3],
  ["HB", "205", "KAMSKJELL FRYST 1 KG", "kg", "Mat", "Kjøtt og fisk", "Frys", 449, 1, 1, 180],
  ["NL", "301", "PILS FAT 20 L", "fat", "Drikke", "Øl og cider", "Kjøl", 1290, 3, 1, 90],
  ["NL", "302", "IPA 0,33 L KASSE 24 STK", "kasse", "Drikke", "Øl og cider", "Kjøl", 659, 2, 1, 180],
  ["NL", "303", "CIDER TØRR 0,33 L KASSE 24 STK", "kasse", "Drikke", "Øl og cider", "Kjøl", 629, 1, 1, 180],
  ["NL", "304", "MINERALVANN 0,5 L KASSE 24 STK", "kasse", "Drikke", "Alkoholfritt", "Romtemp.", 249, 3, 1, 365],
  ["NL", "305", "TONIC 0,2 L KASSE 24 STK", "kasse", "Drikke", "Sirup & Mixers", "Romtemp.", 299, 1.5, 1, 365],
  ["NL", "306", "HUSETS HVITVIN 3 L BAG-IN-BOX", "stk", "Drikke", "Vin", "Romtemp.", 489, 6, 1, null],
  ["NL", "307", "HUSETS RØDVIN 3 L BAG-IN-BOX", "stk", "Drikke", "Vin", "Romtemp.", 469, 5, 1, null],
  ["NL", "308", "PROSECCO 0,75 L", "flaske", "Drikke", "Vin", "Romtemp.", 139, 10, 6, null],
  ["NL", "309", "GIN 0,7 L", "flaske", "Drikke", "Brennevin", "Romtemp.", 459, 2, 1, null],
];
const BASE_SALES = 130_000;
// Salg mat siste 13 uker (eldste først), som andel av basissalget – stigende mot jul
const WEEK_FACTORS = [0.92, 0.97, 1.03, 0.95, 1.08, 1.02, 0.99, 1.05, 1.1, 0.98, 1.12, 1.18, 1.21];

const WASTE: [string, number, string, string][] = [
  // [vare, antall, årsak, kommentar]
  ["GV-108", 2, "Utgått på dato", "Bestilt for mye før helgen"],
  ["HB-202", 1.2, "Bedervet / feil oppbevaring", "Kjøledisk 2 for varm natt til lørdag"],
  ["FG-20052", 6, "Utgått på dato", ""],
  ["GV-109", 8, "Bedervet / feil oppbevaring", "For moden ved levering"],
  ["FG-10021", 2.5, "Feil i produksjon", "Grillet for lenge"],
  ["GV-106", 4, "Overproduksjon", "Prep til lunsj som ikke ble solgt"],
  ["NL-308", 1, "Brekkasje", "Mistet flaske i baren"],
  ["FG-10047", 0.8, "Returnert av gjest", "Feil steking"],
  ["GV-112", 3, "Utgått på dato", ""],
  ["FG-20024", 2, "Personalmat", "Personalmiddag"],
  ["HB-204", 1, "Bedervet / feil oppbevaring", "Åpne skjell ved levering"],
  ["FG-40038", 2, "Personalmat", ""],
  ["NL-306", 1, "Representasjon", "Smaking med leverandør"],
  ["GV-107", 4, "Utgått på dato", ""],
  ["FG-20011", 3, "Utgått på dato", ""],
  ["GV-113", 4, "Overproduksjon", ""],
  ["FG-10034", 1, "Feil i produksjon", ""],
  ["HB-201", 0.6, "R&D (menytesting)", "Ny rett til julemenyen"],
];
const REASON_TYPE: Record<string, string> = { "Personalmat": "uttak", "Representasjon": "uttak", "R&D (menytesting)": "utvikling" };

// Varer som skal være lave i dag (dekning i dager), så Bestill viser forslag. Resten får god dekning.
const LOW: Record<string, number> = { "FG-10021": 1.2, "FG-20052": 1.5, "GV-106": 0.8, "GV-109": 1, "GV-112": 1.2, "HB-201": 0.5, "HB-202": 0.4, "HB-204": 0.6, "NL-308": 3, "FG-50011": 2.5, "GV-104": 1.5 };
// Tidligste utløp ved siste telling (dager etter tellingen) – noen varer går snart ut
const EXP_SOON: Record<string, number> = { "FG-20068": 9, "GV-108": 8, "FG-10058": 10, "HB-203": 8 };

const EMPLOYEES: Partial<Employee>[] = [
  { name: "Ingrid Solberg", position: "Daglig leder", department: "Ledelse", employment: "fast", percent: 100, hoursWeek: 37.5, payType: "maaned", pay: 58000, startDate: "2023-03-01" },
  { name: "Marius Dahl", position: "Kjøkkensjef", department: "Kjøkken", employment: "fast", percent: 100, hoursWeek: 37.5, payType: "maaned", pay: 52000, startDate: "2023-04-15" },
  { name: "Sofie Lien", position: "Kokk", department: "Kjøkken", employment: "fast", percent: 100, hoursWeek: 37.5, payType: "time", pay: 245, startDate: "2024-02-01" },
  { name: "Jonas Berg", position: "Kokk", department: "Kjøkken", employment: "fast", percent: 80, hoursWeek: 30, payType: "time", pay: 238, startDate: "2025-06-10" },
  { name: "Amalie Strand", position: "Servitør", department: "Sal", employment: "fast", percent: 60, hoursWeek: 22.5, payType: "time", pay: 215, startDate: "2024-09-01" },
  { name: "Henrik Moe", position: "Bartender", department: "Bar", employment: "fast", percent: 80, hoursWeek: 30, payType: "time", pay: 225, startDate: "2025-01-15" },
  { name: "Thea Nilsen", position: "Servitør", department: "Sal", employment: "midlertidig", tempGround: "a", tempReason: "Ekstra bemanning i julesesongen", percent: 50, hoursWeek: 18.75, payType: "time", pay: 205, startDate: "" },
  { name: "Emil Haugen", position: "Oppvasker", department: "Kjøkken", employment: "fast", percent: 40, hoursWeek: 15, payType: "time", pay: 195, startDate: "" },
];

/** Signatur til tellingen (en enkel strek som SVG) */
const SIGNATURE = "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90" viewBox="0 0 300 90"><path d="M12 62 C 30 20, 48 20, 54 58 S 80 80, 96 40 S 120 10, 134 56 S 170 74, 186 34 S 220 24, 236 54 S 270 66, 288 30" fill="none" stroke="#1B1726" stroke-width="3" stroke-linecap="round"/></svg>`).toString("base64");

function deliveries(s: Sup, from: string, to: string) {
  const out: string[] = [];
  let k = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (s.wd.includes(weekday(d))) { if (!s.everyOther || k++ % 2 === 0) out.push(d); }
  return out;
}
function nextDelivery(s: Sup, after: string) {
  for (let i = 1; i <= 21; i++) { const d = addDays(after, i); if (s.wd.includes(weekday(d))) return d; }
  return addDays(after, 7);
}
const roundQty = (q: number, unit: string, pack: number) => {
  if (pack > 1) return Math.max(pack, Math.round(q / pack) * pack);
  return unit === "kg" ? Math.max(0.5, Math.round(q * 2) / 2) : Math.max(1, Math.round(q));
};
const roundStock = (q: number, unit: string) => (unit === "kg" ? Math.round(Math.max(0, q) * 10) / 10 : Math.round(Math.max(0, q)));

export type DemoResult = { items: number; suppliers: number; orders: number; counts: number; waste: number; invoices: number; employees: number; salesDays: number; bookings: boolean; accounting: boolean };

// Andel av ukens omsetning per ukedag (søndag = 0)
const DAY_SHARE = [0.11, 0.09, 0.1, 0.12, 0.15, 0.2, 0.23];
// Sesong per måned (januar = 0): stille januar og juli, travel desember (julebord)
const SEASON = [0.82, 0.9, 0.97, 1.0, 1.04, 1.02, 0.8, 0.92, 1.0, 1.02, 1.06, 1.24];

/**
 * Fiktiv omsetning per dag fra kassen (docs pos/katria) for 13 måneder bakover, og planlagte timer per dag (docs hours/days)
 * fra samme tid til seks uker fram. De siste 13 ukene følger ukesalget i demoen. Begge merkes demo: true; har kunden
 * ekte tall (dokumenter uten merket), røres de ikke.
 */
async function seedSalesAndHours(orgId: number, today: string, weeks: { from: string; sales: number }[], byId: number | null) {
  const p = await db();
  const cur = async (col: string, id: string) => (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, col, id])).rows[0]?.data as { demo?: boolean; days?: object } | undefined;
  const pos = await cur("pos", "katria"), hrs = await cur("hours", "days");
  const realPos = pos && !pos.demo && Object.keys(pos.days ?? {}).length > 0;
  const realHrs = hrs && !hrs.demo && Object.keys(hrs.days ?? {}).length > 0;
  if (realPos && realHrs) return { days: 0 };

  const rand = rng(Number(today.replace(/-/g, "")) + 7);
  const jitter = (a: number) => 1 + (rand() * 2 - 1) * a;
  const weekOf = new Map(weeks.map((w) => [w.from, w.sales]));
  const avgWeek = weeks.reduce((s, w) => s + w.sales, 0) / Math.max(1, weeks.length);
  const recentSeason = SEASON[Number(today.slice(5, 7)) - 1];
  // Ukesalg for en vilkårlig uke: kjent uke fra demoen, ellers nivået i dag justert for sesong og 7 % vekst siste år
  const weekSales = (mon: string) => {
    const known = weekOf.get(mon);
    if (known != null) return known;
    const ageYears = (dayMs(today) - dayMs(mon)) / (365 * 864e5);
    return (avgWeek / recentSeason) * SEASON[Number(mon.slice(5, 7)) - 1] * Math.pow(1 / 1.07, Math.max(0, ageYears));
  };
  const nowIso = new Date().toISOString();
  const start = addDays(today, -400), end = addDays(today, 42);
  const posDays: Record<string, object> = {};
  const hourDays: Record<string, number> = {}, hourAt: Record<string, string> = {};
  const netOf: Record<string, number> = {}, planOf: Record<string, number> = {};
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const wd = weekday(d);
    const planned = Math.round(weekSales(monday(d)) * DAY_SHARE[wd]);
    // Planlagte timer: grunnbemanning + omtrent én time per 1 100 kr ventet omsetning
    hourDays[d] = Math.round((14 + planned / 1100) * jitter(0.06) * 4) * 15;
    hourAt[d] = "2999-01-01T00:00:00.000Z"; // aldri «gammel», så appen prøver ikke å hente fra Planday
    planOf[d] = Math.round(planned / 100) * 100;
    if (d > today) continue;
    // I dag: kassen har bare tatt imot en del av dagen
    const share = d === today ? 0.55 : 1;
    const net = Math.round(planned * jitter(0.09) * share);
    netOf[d] = net;
    const guests = Math.round(net / (395 * jitter(0.05)));
    const tickets = Math.max(1, Math.round(guests / 2.2));
    const discounts = Math.round(net * 0.012 * jitter(0.5));
    const vat = Math.round(net * 0.2);
    posDays[d] = { date: d, net, gross: net + vat, discounts, vat, tickets, guests, netLastYear: null, ticketsLastYear: null, fetchedAt: nowIso };
  }
  for (const [d, v] of Object.entries(posDays) as [string, { netLastYear: number | null; ticketsLastYear: number | null; tickets: number }][]) {
    const ly = netOf[addDays(d, -364)];
    if (ly != null) { v.netLastYear = ly; v.ticketsLastYear = Math.round(v.tickets / 1.07); }
  }
  const upsert = (col: string, id: string, data: object) => p.query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [orgId, col, id, JSON.stringify(data), byId],
  );
  if (!realPos) await upsert("pos", "katria", { demo: true, days: posDays, lastRun: nowIso, lastOk: nowIso, lastError: null });
  // Omsetningsplan (budsjett per dag) som fra Planday, til budsjettlinjen i grafen. Bare uten ekte Planday-kobling.
  const hasPlanday = (await p.query("SELECT 1 FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId])).rowCount;
  const pdCur = await cur("config", "planday");
  if (!hasPlanday && (!pdCur || pdCur.demo)) {
    const pd: Record<string, { plan: number; actual?: number }> = {};
    for (const [d, plan] of Object.entries(planOf)) pd[d] = netOf[d] != null && d < today ? { plan, actual: netOf[d] } : { plan };
    await upsert("config", "planday", { demo: true, from: start, to: end, days: pd, syncedAt: nowIso, histFrom: start });
  }
  // Dagsnotater som forklarer utslag i omsetningen
  const notesCur = await cur("notes", "days");
  if (!notesCur || notesCur.demo || !Object.keys(notesCur.days ?? {}).length) {
    const notes: Record<string, object> = {};
    const note = (n: number, text: string, tags: string[]) => { const d = addDays(today, -n); notes[d] = { text, tags, by: "Ingrid Solberg", at: new Date(dayMs(d) + 23 * 3600_000).toISOString() }; };
    note(2, "Julebord for Fjellvik Eiendom, 34 gjester i selskapsrommet.", ["selskap"]);
    note(6, "Kraftig snøfall hele ettermiddagen, mange avbestillinger til kvelden.", ["vær"]);
    note(9, "To kokker syke, kortere meny på kvelden.", ["fravær", "vikar"]);
    note(16, "Kassen var nede i en time ved lunsj, noe salg tatt manuelt.", ["teknisk feil"]);
    note(23, "Julemarked på torget, mye gjennomgang.", ["arrangement"]);
    note(37, "Vinsmaking med 28 gjester, egen meny.", ["arrangement", "selskap"]);
    await upsert("notes", "days", { demo: true, days: notes });
  }
  if (!realHrs) await upsert("hours", "days", { demo: true, days: hourDays, at: hourAt });
  return { days: realPos ? 0 : Object.keys(posDays).length };
}

/**
 * Holder demotallene oppdatert: omsetning (pos/katria), omsetningsplan med faktisk omsetning (config/planday) og planlagte
 * timer (hours/days) ble bare laget da demoen ble opprettet. Her fylles dagene etter det inn med samme modell, fram til i dag
 * (omsetning) og seks uker fram (plan og timer). Bare dokumenter merket demo: true røres. Kjøres høyst én gang per døgn
 * per kunde og serverinstans.
 */
const DEMO_TOPPED = new Map<number, string>();
export async function topUpDemoSeries(orgId: number): Promise<void> {
  const today = todayOslo();
  if (DEMO_TOPPED.get(orgId) === today) return;
  DEMO_TOPPED.set(orgId, today);
  const p = await db();
  const rows = (await p.query("SELECT col, id, data FROM docs WHERE org_id = $1 AND ((col = 'pos' AND id = 'katria') OR (col = 'hours' AND id = 'days') OR (col = 'config' AND id = 'planday'))", [orgId])).rows as { col: string; id: string; data: { demo?: boolean; days?: Record<string, unknown>; at?: Record<string, string> } }[];
  const get = (col: string) => rows.find((r) => r.col === col && r.data?.demo)?.data;
  const pos = get("pos") as { demo: true; days: Record<string, { date: string; net: number; gross: number; discounts: number; vat: number; tickets: number; guests: number; netLastYear: number | null; ticketsLastYear: number | null; fetchedAt: string }>; lastRun?: string; lastOk?: string } | undefined;
  const hrs = get("hours") as { demo: true; days: Record<string, number>; at: Record<string, string> } | undefined;
  const pd = get("config") as { demo: true; days: Record<string, { plan: number; actual?: number }>; from?: string; to?: string; syncedAt?: string } | undefined;
  if (!pos && !hrs && !pd) return;
  // Nivået: snitt av de siste 28 hele dagene i demoen, renset for sesong og ukedag
  const posDays = pos?.days ?? {};
  const keys = Object.keys(posDays).sort();
  const lastPos = keys[keys.length - 1] ?? addDays(today, -1);
  const ratios: number[] = [];
  for (let d = addDays(lastPos, -28); d < lastPos; d = addDays(d, 1)) {
    const x = posDays[d]; if (!x || !x.net) continue;
    ratios.push(x.net / (SEASON[Number(d.slice(5, 7)) - 1] * DAY_SHARE[weekday(d)]));
  }
  const base = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 560000 / 4.33 * 1.0;
  const growth = (d: string) => Math.pow(1.07, Math.max(0, (dayMs(d) - dayMs(lastPos)) / (365 * 864e5)));
  const plannedOf = (d: string) => base * SEASON[Number(d.slice(5, 7)) - 1] * DAY_SHARE[weekday(d)] * growth(d);
  const jit = (d: string, salt: number, a: number) => { const r = rng(Number(d.replace(/-/g, "")) * 31 + salt + orgId); return 1 + (r() * 2 - 1) * a; };
  const nowIso = new Date().toISOString(), end = addDays(today, 42);
  const upsert = (col: string, id: string, data: object) => p.query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, $2, $3, $4, NULL, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, col, id, JSON.stringify(data)]);
  // Omsetning fra kassen: fra siste dag (som kan ha vært «i dag så langt» da den ble laget) til i dag
  if (pos) {
    let changed = false;
    // Den siste dagen ble laget som «i dag» (hentet samme dag); er den over, gjøres den hel
    const startD = lastPos < today && posDays[lastPos] && String(posDays[lastPos].fetchedAt || "").slice(0, 10) <= lastPos ? lastPos : addDays(lastPos, 1);
    for (let d = startD; d <= today; d = addDays(d, 1)) {
      const share = d === today ? 0.55 : 1;
      const net = Math.round(plannedOf(d) * jit(d, 1, 0.09) * share);
      const guests = Math.round(net / (395 * jit(d, 2, 0.05))), tickets = Math.max(1, Math.round(guests / 2.2));
      const ly = posDays[addDays(d, -364)];
      posDays[d] = { date: d, net, gross: Math.round(net * 1.2), discounts: Math.round(net * 0.012 * jit(d, 3, 0.5)), vat: Math.round(net * 0.2), tickets, guests, netLastYear: ly ? ly.net : null, ticketsLastYear: ly ? ly.tickets : null, fetchedAt: d === today ? nowIso : `${d}T23:30:00.000Z` };
      changed = true;
    }
    if (changed) { pos.lastRun = nowIso; pos.lastOk = nowIso; await upsert("pos", "katria", { ...pos, days: posDays, lastError: null }); }
  }
  // Omsetningsplan (budsjett) med faktisk omsetning for dagene som er over, seks uker fram
  if (pd) {
    pd.days = pd.days ?? {};
    let changed = false;
    for (let d = addDays(today, -60); d <= end; d = addDays(d, 1)) {
      const cur = pd.days[d];
      const plan = cur?.plan ?? Math.round(plannedOf(d) / 100) * 100;
      const act = d < today && posDays[d] ? posDays[d].net : undefined;
      if (!cur || (act != null && cur.actual !== act)) { pd.days[d] = act != null ? { plan, actual: act } : { plan }; changed = true; }
    }
    if (changed) { pd.to = end; pd.syncedAt = nowIso; await upsert("config", "planday", pd); }
  }
  // Planlagte timer: grunnbemanning + omtrent én time per 1 100 kr ventet omsetning
  if (hrs) {
    hrs.days = hrs.days ?? {}; hrs.at = hrs.at ?? {};
    let changed = false;
    for (let d = addDays(today, -60); d <= end; d = addDays(d, 1)) {
      if (hrs.days[d] != null) continue;
      hrs.days[d] = Math.round((14 + plannedOf(d) / 1100) * jit(d, 4, 0.06) * 4) * 15;
      hrs.at[d] = "2999-01-01T00:00:00.000Z"; changed = true;
    }
    if (changed) await upsert("hours", "days", hrs);
  }
}

/** Sletter kundens lager-, innkjøps- og fakturadata og demo-ansatte, og legger inn en fiktiv demo. Logo/farger og brukere beholdes. */
export async function seedDemo(orgId: number, by: { id: number | null; label: string }): Promise<DemoResult> {
  const p = await db();
  const today = todayOslo();
  const rand = rng(Number(today.replace(/-/g, "")));
  const jitter = (a: number) => 1 + (rand() * 2 - 1) * a;

  await p.query("DELETE FROM docs WHERE org_id = $1 AND col IN ('waste','orders','counts','slips','invoices','adjust','audits','expiry')", [orgId]);
  // Kunder laget som demokunde (notatet fra «+ Demokunde») merkes som demo, så Restoq-admin kan vise Personal med de fiktive ansatte
  await p.query("UPDATE orgs SET modules = jsonb_set(COALESCE(modules, '{}'::jsonb), '{demo}', 'true'::jsonb) WHERE id = $1 AND note LIKE 'Demokunde med fiktive data%'", [orgId]);
  await p.query("DELETE FROM docs WHERE org_id = $1 AND col = 'config' AND id IN ('settings','items','kapasitet')", [orgId]);
  await p.query("DELETE FROM docs WHERE org_id = $1 AND col = 'hr' AND id LIKE 'emp:demo-%'", [orgId]);

  // Ukesalg: 13 hele uker til og med forrige uke
  const thisMon = monday(today);
  const weeks = WEEK_FACTORS.map((f, i) => {
    const from = addDays(thisMon, -7 * (WEEK_FACTORS.length - i));
    return { wk: isoWeek(from), from, sales: Math.round((BASE_SALES * f * jitter(0.02)) / 100) * 100 };
  });
  const expSales = weeks.slice(-4).reduce((s, w) => s + w.sales, 0) / 4;

  // To signerte tellinger: forrige for 5 uker siden, siste for en uke siden
  const prevDate = addDays(today, -35), curDate = addDays(today, -7);
  // Salg mellom tellingene (hele uker), som appen foreslår ved signering
  const curSales = Math.round(weeks.filter((w) => w.from >= prevDate && addDays(w.from, 6) <= curDate).reduce((s, w) => s + w.sales, 0)) || Math.round(expSales * 4);

  // Leverandører
  const suppliers: Record<string, object> = {};
  for (const s of SUPPLIERS) suppliers[s.code] = {
    name: s.name, orgnr: "", address: s.address, zip: s.zip, city: s.city, email: s.email, phone: "", web: "", bank: "", customerNo: "DEMO-" + s.code,
    wd: s.wd, days: s.days, interval: s.interval, lead: s.lead, safety: s.safety, fees: s.fees, notes: s.notes, contacts: [], pay: "faktura",
  };

  // Varer
  const supOf = (code: string) => SUPPLIERS.find((s) => s.code === code)!;
  const items = ITEMS.map(([sup, no, name, unit, group, cat, stor, price, use, pack, shelf]) => {
    const id = `${sup}-${no}`;
    const h100 = Math.round((use / (BASE_SALES / 1e5)) * jitter(0.05) * 1e4) / 1e4;
    return { id, sup, no, name, unit, group, cat, stor, price, use, pack, shelf, h100, a100: h100 * jitter(0.12) };
  });

  // Bestillinger og varemottak fra 6 uker tilbake til i dag
  type OL = { id: string; qty: number; recv?: number; price: number };
  type Ord = { id: string; sup: string; orderDate: string; deliveryDate: string; status: string; lines: OL[]; total: number; ts: number; receivedTs?: number; slipNo?: string };
  const orders: Ord[] = [];
  let n = 0;
  const startOrders = addDays(prevDate, -7);
  for (const s of SUPPLIERS) {
    const dates = deliveries(s, startOrders, today);
    const span = s.everyOther ? 14 : s.interval;
    for (const d of dates) {
      const lines: OL[] = items.filter((it) => it.sup === s.code && rand() > (it.use < 1 ? 0.6 : 0.15)).map((it) => {
        const qty = roundQty((it.a100 * BASE_SALES / 1e5 / 7) * span * jitter(0.2), it.unit, it.pack);
        return { id: it.id, qty, recv: qty, price: it.price };
      });
      if (!lines.length) continue;
      // Ett par avvik i mottaket: én vare levert med mindre enn bestilt
      if (d <= curDate && rand() < 0.3) { const l = lines[Math.floor(rand() * lines.length)]; l.recv = Math.max(0, roundQty(l.qty * 0.5, items.find((i) => i.id === l.id)!.unit, 1)); }
      const total = r2(lines.reduce((a, l) => a + (l.recv ?? l.qty) * l.price, 0));
      const t = dayMs(d) + 9 * 3600_000;
      orders.push({ id: `demo-o${++n}`, sup: s.code, orderDate: addDays(d, -Math.ceil(s.lead)), deliveryDate: d, status: "mottatt", lines, total, ts: t - 86400_000, receivedTs: t, slipNo: `PS-${s.code}-${1000 + n}` });
    }
  }
  // Åpne bestillinger som kommer de neste dagene
  for (const code of ["GV", "HB"]) {
    const s = supOf(code);
    const d = nextDelivery(s, today);
    const lines: OL[] = items.filter((it) => it.sup === code && (LOW[it.id] || rand() > 0.6)).map((it) => ({ id: it.id, qty: roundQty((it.a100 * expSales / 1e5 / 7) * s.interval * 1.1, it.unit, it.pack), price: it.price }));
    orders.push({ id: `demo-o${++n}`, sup: code, orderDate: today, deliveryDate: d, status: "bestilt", lines, total: r2(lines.reduce((a, l) => a + l.qty * l.price, 0)), ts: Date.now() });
  }

  // Avskrivninger spredt over perioden
  const waste = WASTE.map(([itemId, qty, reason, comment], i) => {
    const it = items.find((x) => x.id === itemId)!;
    const date = addDays(today, -Math.round(2 + (i * 31) / WASTE.length));
    return { date, itemId, qty, reason, type: REASON_TYPE[reason] ?? "kassert", comment, value: r2(qty * it.price), by: i % 3 === 0 ? "Marius Dahl" : i % 3 === 1 ? "Sofie Lien" : "Henrik Moe", ts: dayMs(date) + 15 * 3600_000 };
  });

  // Tellinger: baklengs fra ønsket beholdning i dag
  const rcvBetween = (id: string, a: string, b: string) => orders.filter((o) => o.status === "mottatt" && o.deliveryDate > a && o.deliveryDate <= b).reduce((s, o) => s + o.lines.filter((l) => l.id === id).reduce((x, l) => x + (l.recv ?? l.qty), 0), 0);
  const wasteBetween = (id: string, a: string, b: string) => waste.filter((w) => w.itemId === id && w.date > a && w.date <= b).reduce((s, w) => s + w.qty, 0);
  const curLines: Record<string, object> = {}, prevLines: Record<string, object> = {};
  let theoCur = 0, actCur = 0, theoPrev = 0, actPrev = 0;
  for (const it of items) {
    const sp = supOf(it.sup);
    const dailyNow = it.a100 * expSales / 1e5 / 7;
    const cover = LOW[it.id] ?? sp.interval + sp.lead + sp.safety + 3 + rand() * 8;
    const stockNow = dailyNow * cover;
    // Saktegående varer (salt, servietter o.l.) har alltid minst én pakning på lager
    const raw = stockNow + dailyNow * 7 + wasteBetween(it.id, curDate, today) - rcvBetween(it.id, curDate, today);
    const curQ = LOW[it.id] ? roundStock(raw, it.unit) : Math.max(it.pack, it.unit === "kg" ? Math.ceil(raw * 2) / 2 : Math.ceil(raw));
    const usedBetween = it.a100 * curSales / 1e5;
    const prevQ = roundStock(curQ + usedBetween + wasteBetween(it.id, prevDate, curDate) - rcvBetween(it.id, prevDate, curDate), it.unit);
    const theo = (q: number) => roundStock(q * jitter(0.06), it.unit);
    const exp = EXP_SOON[it.id] ? addDays(curDate, EXP_SOON[it.id]) : it.shelf && it.shelf < 30 ? addDays(curDate, Math.max(2, Math.round(it.shelf * 0.7))) : undefined;
    const tC = theo(curQ), tP = theo(prevQ);
    curLines[it.id] = { q: curQ, t: tC, p: it.price, ...(exp ? { exp } : {}) };
    prevLines[it.id] = { q: prevQ, t: tP, p: it.price };
    theoCur += tC * it.price; actCur += curQ * it.price; theoPrev += tP * it.price; actPrev += prevQ * it.price;
  }
  const signed = (name: string, role: string, date: string, theo: number, act: number) => ({ name, role, by: by.label, at: new Date(dayMs(date) + 22 * 3600_000).toISOString(), signature: SIGNATURE, theoValue: Math.round(theo), actualValue: Math.round(act), diff: Math.round(act - theo), counted: items.length, items: items.length });
  const counts = [
    { id: "demo-c1", date: prevDate, status: "fullført", lines: prevLines, sales: null, ts: dayMs(prevDate) + 21 * 3600_000, doneTs: dayMs(prevDate) + 22 * 3600_000, elapsedMs: 52 * 60_000, signed: signed("Marius Dahl", "Kjøkkensjef", prevDate, theoPrev, actPrev) },
    { id: "demo-c2", date: curDate, status: "fullført", lines: curLines, sales: curSales, ts: dayMs(curDate) + 21 * 3600_000, doneTs: dayMs(curDate) + 22 * 3600_000, elapsedMs: 41 * 60_000, signed: signed("Marius Dahl", "Kjøkkensjef", curDate, theoCur, actCur) },
  ];

  // Lagre varer, innstillinger, tellinger, bestillinger og avskrivninger
  const ov: Record<string, object> = {};
  for (const it of items) {
    const bought = orders.filter((o) => o.status === "mottatt" && o.deliveryDate > addDays(today, -91)).flatMap((o) => o.lines.filter((l) => l.id === it.id));
    const b13 = r2(bought.reduce((s, l) => s + (l.recv ?? l.qty), 0) * (91 / 42));
    const lastO = orders.filter((o) => o.status === "mottatt" && o.lines.some((l) => l.id === it.id)).map((o) => o.deliveryDate).sort().pop() ?? null;
    ov[it.id] = {
      id: it.id, custom: true, removed: false, sup: it.sup, no: it.no, name: it.name, unit: it.unit, group: it.group, cat: it.cat, stor: it.stor, area: it.group === "Drikke" ? "Bar" : "Kjøkken",
      price: it.price, pack: it.pack, shelf: it.shelf, manual: null, active: it.group !== "Inventar", h100: it.h100, b13, b6: r2(b13 * 6 / 13), nok13: Math.round(b13 * it.price), ndel: Math.round(bought.length * 91 / 42), last: lastO, gtin: "", source: "demo", priceHist: [],
    };
  }
  await putDoc(orgId, "config", "items", { ov }, by.id);
  await putDoc(orgId, "config", "settings", { suppliers, expectedSales: null, freq: { "Kjøl": 3.5, "Frys": 7, "Tørr": 14, "Romtemp.": 14 }, weeks }, by.id);
  await putDoc(orgId, "config", "kapasitet", { seatsIn: 64, seatsOut: 0, outFrom: null, outTo: null, days: { 1: { open: "11:00", close: "22:00" }, 2: { open: "11:00", close: "22:00" }, 3: { open: "11:00", close: "22:00" }, 4: { open: "11:00", close: "23:00" }, 5: { open: "11:00", close: "23:59" }, 6: { open: "12:00", close: "23:59" }, 7: { open: "12:00", close: "21:00" } } }, by.id);
  for (const c of counts) { const { id, ...data } = c; await putDoc(orgId, "counts", id, data, by.id); }
  for (const o of orders) { const { id, ...data } = o; await putDoc(orgId, "orders", id, data, by.id); }
  for (let i = 0; i < waste.length; i++) await putDoc(orgId, "waste", `demo-w${i + 1}`, waste[i], by.id);

  // Fakturaer for tre av de siste mottakene: én stemmer, én med prisavvik, én med frakt
  const recent = orders.filter((o) => o.status === "mottatt" && o.deliveryDate > curDate).sort((a, b) => (a.deliveryDate < b.deliveryDate ? 1 : -1));
  const pick = ["FG", "GV", "HB"].map((c) => recent.find((o) => o.sup === c)).filter(Boolean) as Ord[];
  let nInv = 0;
  for (const [k, o] of pick.entries()) {
    const lines = o.lines.map((l, j) => {
      const it = items.find((i) => i.id === l.id)!;
      const price = k === 1 && j === 0 ? r2(l.price * 1.08) : l.price;
      return { itemNo: it.no, description: it.name, qty: l.recv ?? l.qty, unitPrice: price, total: r2((l.recv ?? l.qty) * price), vat: it.group === "Drikke" && it.sup === "NL" ? 25 : 15 };
    });
    if (k === 2) lines.push({ itemNo: "FRAKT", description: "Frakt", qty: 1, unitPrice: 250, total: 250, vat: 25 });
    const ex = r2(lines.reduce((a, l) => a + l.total, 0));
    const vat = r2(lines.reduce((a, l) => a + l.total * (l.vat / 100), 0));
    try {
      const inv = await createInvoice(orgId, { supplier: o.sup, invoiceNo: `${o.sup}-${24000 + Number(o.id.replace(/\D/g, ""))}`, invoiceDate: o.deliveryDate, dueDate: addDays(o.deliveryDate, 14), amountExVat: ex, vat, amount: r2(ex + vat), orderId: o.id, lines }, by, "app");
      nInv++;
      if (k === 0 && inv.id && inv.status === "matchet") {
        const cur = await getDoc<Invoice>(orgId, "invoices", inv.id);
        if (cur) await putDoc(orgId, "invoices", inv.id, { ...cur, status: "godkjent", history: [...cur.history, { ts: new Date().toISOString(), by: "Ingrid Solberg", action: "godkjent" }] }, by.id);
      }
    } catch (e) { console.error("demofaktura feilet", e); }
  }

  // Ansatte i personalregisteret (fiktive)
  const nowIso = new Date().toISOString();
  for (const [i, e] of EMPLOYEES.entries()) {
    const start = e.startDate || (i === 6 ? addDays(today, -40) : addDays(today, -5));
    const emp: Employee = {
      id: `demo-${i + 1}`, name: e.name!, email: `${e.name!.split(" ")[0].toLowerCase()}@demo.example`, status: "aktiv",
      position: e.position, department: e.department, startDate: start, employment: e.employment!, tempGround: e.tempGround, tempReason: e.tempReason,
      endDate: e.employment === "midlertidig" ? addDays(today, 30) : undefined, percent: e.percent, hoursWeek: e.hoursWeek, payType: e.payType, pay: e.pay,
      probationMonths: 6, noticeMonths: 1,
      // Emil (nylig ansatt) mangler signert arbeidsavtale, så Personal viser et funn
      contract: i === 7 ? {} : { generatedAt: start, signedAt: addDays(start, 2) },
      appraisals: i < 3 ? [{ id: `demo-a${i}`, date: addDays(today, -120 - i * 30), note: "Medarbeidersamtale gjennomført" }] : [],
      createdAt: nowIso, updatedAt: nowIso, updatedBy: by.label,
    };
    await p.query(
      `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'hr', $2, $3, $4, now())
       ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [orgId, `emp:${emp.id}`, JSON.stringify(emp), by.id],
    );
  }

  // Omsetning (kassen) og timer (vakter) per dag, så Oversikt og Økonomi har tall. Bare når kunden ikke har ekte tall.
  const sales = await seedSalesAndHours(orgId, today, weeks, by.id);
  // Vær som hos stedet demoen er kopiert fra (samme by), simulert regnskap (Tripletex) med P/L, balanse og budsjett
  await copyWeatherForDemo(orgId).catch((e) => console.error("demovær feilet", e));
  let accounting = false;
  try { accounting = await seedAccountingDemo(orgId, today, by); } catch (e) { console.error("demoregnskap feilet", e); }
  // Fiktive bookinger (Easytable) og bookingmodulen slått på
  let bookings = false;
  try { bookings = await seedEasytableDemo(orgId); } catch (e) { console.error("demobookinger feilet", e); }

  await audit(by.label, "lastet inn demodata", `${items.length} varer, ${orders.length} bestillinger, ${sales.days} dager med omsetning`, orgId);
  return { items: items.length, suppliers: SUPPLIERS.length, orders: orders.length, counts: counts.length, waste: waste.length, invoices: nInv, employees: EMPLOYEES.length, salesDays: sales.days, bookings, accounting };
}

const DEMO_BY = "Restoq demo";

/** Stedet demoen er kopiert fra (config/demo), ellers About Contrasts */
async function demoSource(orgId: number): Promise<number | null> {
  const p = await db();
  const from = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'demo'", [orgId])).rows[0]?.data?.from;
  if (from) return Number(from);
  const r = (await p.query("SELECT id FROM orgs WHERE name ILIKE 'About Contrasts%' AND archived_at IS NULL AND id <> $1 ORDER BY id LIMIT 1", [orgId])).rows[0];
  return r ? Number(r.id) : null;
}

/** Været (målt vær, sted og værvarsel) kopieres fra stedet demoen er laget fra, så værikonene i grafene og ved klokka vises */
async function copyWeatherForDemo(orgId: number) {
  const from = await demoSource(orgId);
  if (!from) return;
  const p = await db();
  const r = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'weather' AND id = 'days'", [from])).rows[0]?.data;
  if (!r?.days) return;
  // Stedet merkes som nytt, så værvarselet hentes for de samme koordinatene uten oppslag på org.nr.
  const data = { ...r, place: r.place ? { ...r.place, at: new Date().toISOString() } : r.place, forecast: undefined, demoFrom: from };
  await p.query(
    `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'weather', 'days', $2, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, JSON.stringify(data)]);
}

/**
 * Simulert regnskap: kobler demokunden til det simulerte Tripletex (tripletex-demo.ts), leser inn resultatregnskapet
 * per måned for i fjor og i år (P/L), og legger inn budsjett for i år og neste år. Forklaringen fra Claude lages i
 * bakgrunnen. Kunder med en ekte Tripletex-kobling røres ikke.
 */
async function seedAccountingDemo(orgId: number, today: string, by: { id: number | null; label: string }) {
  const p = await db();
  const cur = (await p.query("SELECT info FROM integrations WHERE org_id = $1 AND provider = 'tripletex'", [orgId])).rows[0];
  if (cur && !cur.info?.demo) return false;
  const name = String((await p.query("SELECT name FROM orgs WHERE id = $1", [orgId])).rows[0]?.name ?? "Demo");
  const info = { demo: true, tokenType: "demo", env: "prod", companyId: null, companyName: `${name} (simulert regnskap)`, employee: null, connectedAt: new Date().toISOString() };
  await p.query(
    `INSERT INTO integrations (org_id, provider, secret, info) VALUES ($1, 'tripletex', $2, $3)
     ON CONFLICT (org_id, provider) DO UPDATE SET secret = EXCLUDED.secret, info = EXCLUDED.info, session_token = NULL, session_expires = NULL`,
    [orgId, encrypt("demo"), JSON.stringify(info)]);
  await p.query("DELETE FROM docs WHERE org_id = $1 AND col = 'pl' AND data->>'by' = $2", [orgId, DEMO_BY]);
  const y = Number(today.slice(0, 4));
  const statement = await statementFromTripletex(orgId, `${y - 1}-01`, today.slice(0, 7), name);
  const calc = computeStatement(statement);
  const id = newPlId();
  const doc: PlDoc = { at: new Date().toISOString(), by: DEMO_BY, name: `P/L ${statement.periods[0].label} – ${statement.periods[statement.periods.length - 1].label}`, source: { type: "tripletex", from: `${y - 1}-01`, to: today.slice(0, 7) }, statement, calc, explanation: null, explainedAt: null, stale: false, qa: [] };
  await putPl(orgId, id, doc, by.id ?? 0);
  for (const [year, sales, cost, comment] of [[y, 1.06, 1.04, "Budsjett for i år: 6 % salgsvekst og 4 % kostnadsvekst mot i fjor."], [y + 1, 1.05, 1.035, "Budsjett for neste år: 5 % salgsvekst, 3,5 % lønns- og prisvekst."]] as const) {
    await putBudget(orgId, { year, lines: await demoBudget(orgId, year, sales, cost), source: "manuell", comment, assumptions: ["Sesong som i fjor, med travel desember (julebord) og rolig januar og juli.", "Husleie og faste kostnader justert for prisvekst.", "Varekost og lønn følger salget."], input: { growth: Math.round((sales - 1) * 1000) / 10, costGrowth: Math.round((cost - 1) * 1000) / 10 }, updatedAt: new Date().toISOString(), updatedBy: DEMO_BY }, by.id ?? 0);
  }
  // Forklaringen fra Claude tar et par minutter: lages i bakgrunnen og lagres når den er ferdig
  void (async () => {
    try {
      const explanation = await explainStatement(statement, calc, await restoqContext(orgId, statement), "nb");
      await putPl(orgId, id, { ...doc, explanation, explainedAt: new Date().toISOString(), explanationLang: "nb" }, by.id ?? 0);
    } catch (e) { console.error("demoforklaring feilet", e); }
  })();
  return true;
}

/** Kopierer logo, farger og forsidebilde fra en annen kunde (f.eks. About Contrasts) til demokunden, med demokundens navn. */
export async function copyBrand(fromOrgId: number, toOrgId: number, name: string, byId: number | null) {
  const p = await db();
  const b = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'brand'", [fromOrgId])).rows[0]?.data;
  if (b) await putDoc(toOrgId, "config", "brand", { ...b, name, tagline: b.tagline ?? "", website: "" }, byId);
  await putDoc(toOrgId, "config", "demo", { from: fromOrgId }, byId);
  await p.query(
    "INSERT INTO files (org_id, id, name, mime, size, data, created_by) SELECT $2, id, name, mime, size, data, $3 FROM files WHERE org_id = $1 AND id = 'brand-hero' ON CONFLICT (org_id, id) DO UPDATE SET data = EXCLUDED.data, mime = EXCLUDED.mime, size = EXCLUDED.size",
    [fromOrgId, toOrgId, byId],
  );
  return !!b;
}
