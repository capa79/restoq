// Tilgang og lagring for P/L-modulen (tilleggsmodul, på som standard, kan slås av per kunde i /admin).
// Bare kundens administrator (rolle owner) har tilgang – ikke ansatte, og ikke Restoq-admin som har åpnet kunden.
// Analysene lagres i docs (col «pl») og originalfilene i files (id «pl-…»). Begge er holdt utenfor /api/data og /api/files,
// så de aldri sendes til andre brukere hos kunden.
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { apiUser, json } from "../api-auth";
import { db } from "../db";
import type { CurrentUser } from "../session";
import { computeStatement, type Calc, type Statement } from "./compute";
import type { Explanation } from "./explain";
import { buildReport, applyYoY, monthlySales } from "./report";
import { applyEdits, type Edits } from "./edits";
import { stockByPeriod, type Stock } from "./stock";

export const PL_COL = "pl";
export const PL_FILE_PREFIX = "pl-";

export type PlDoc = {
  at: string;
  by: string;
  name: string;
  source: { type: "fil" | "tripletex"; fileId?: string; fileName?: string; from?: string; to?: string };
  statement: Statement;
  calc: Calc;
  explanation: Explanation | null;
  explainedAt: string | null;
  /** Språket forklaringen er skrevet på (mangler = norsk) */
  explanationLang?: string;
  /** Grupper er endret etter at forklaringen ble laget */
  stale: boolean;
  /** about: stien til kommentaren spørsmålet følger opp (f.eks. «items.varekost»), ellers et fritt spørsmål */
  qa: { q: string; a: string; at: string; by: string; about?: string }[];
  /** Administratorens rettelser av kommentarene (edits.ts) */
  edits?: Edits;
  /** Varelager per periode (stock.ts) */
  stock?: Stock;
};

export async function plEnabled(orgId: number): Promise<boolean> {
  const r = (await (await db()).query("SELECT modules FROM orgs WHERE id = $1", [orgId])).rows[0];
  // På som standard; Restoq-admin kan slå modulen av per kunde (modules.pl = false)
  return !!r && r.modules?.pl !== false;
}

/** Brukeren har tilgang til P/L-modulen: administrator hos kunden, og modulen er slått på for kunden. */
export async function canUsePl(u: Pick<CurrentUser, "role" | "org_id" | "perms">): Promise<boolean> {
  return (u.perms.admin || u.perms.pl) && !!u.org_id && (await plEnabled(u.org_id));
}

export async function plUser(req: Request, write = false): Promise<CurrentUser | NextResponse> {
  const u = await apiUser(req, write);
  if (u instanceof Response) return u;
  if (!(await canUsePl(u))) return json({ error: "Fant ikke siden." }, 404);
  // Brukere med bare P/L-tilgang kan lese, ikke endre (apiUser stopper også alt annet enn GET)
  if (write && u.role !== "owner") return json({ error: "Bare administrator kan endre resultatregnskapet." }, 403);
  return u;
}

export const newPlId = () => "pl" + Date.now().toString(36) + randomBytes(3).toString("hex");

export async function savePlFile(orgId: number, name: string, mime: string, data: Buffer, by: number) {
  const id = PL_FILE_PREFIX + Date.now().toString(36) + randomBytes(4).toString("hex");
  const safe = name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "resultatregnskap";
  await (await db()).query("INSERT INTO files (org_id, id, name, mime, size, data, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)", [orgId, id, safe, mime, data.length, data, by]);
  return { id, name: safe };
}

export async function getPl(orgId: number, id: string): Promise<PlDoc | null> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, PL_COL, id])).rows[0];
  return r ? (r.data as PlDoc) : null;
}

export async function putPl(orgId: number, id: string, doc: PlDoc, userId: number) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [orgId, PL_COL, id, JSON.stringify(doc), userId]
  );
}

export async function listPl(orgId: number) {
  const { rows } = await (await db()).query("SELECT id, data FROM docs WHERE org_id = $1 AND col = $2 ORDER BY updated_at DESC", [orgId, PL_COL]);
  const items = rows.map((r) => withReport(r.id as string, r.data as PlDoc));
  // Salgsvekst mot samme måned i fjor, med fjorårets tall fra de andre innleste regnskapene
  const sales: Record<string, number> = {};
  for (const it of [...items].reverse()) Object.assign(sales, monthlySales(it.report));
  return items.map((it) => ({ ...it, report: applyYoY(it.report, sales) }));
}

/** Salg per måned fra alle innleste regnskap (til eksport og utskrift) */
export async function salesAllMonths(orgId: number) {
  const { rows } = await (await db()).query("SELECT id, data FROM docs WHERE org_id = $1 AND col = $2 ORDER BY updated_at ASC", [orgId, PL_COL]);
  const sales: Record<string, number> = {};
  for (const r of rows) { const d = r.data as PlDoc; Object.assign(sales, monthlySales(buildReport(d.statement, computeStatement(d.statement), d.stock))); }
  return sales;
}

/** Restoq-tall for samme perioder, så varekostnaden kan sammenlignes med registrerte leverandørfakturaer. */
export async function restoqContext(orgId: number, st: Statement) {
  const { rows } = await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'invoices'", [orgId]);
  const invs = rows.map((r) => r.data as { invoiceDate?: string; amountExVat?: number | null; amount?: number | null; supplier?: string });
  if (!invs.length) return { invoicesRegisteredInRestoq: "ingen" };
  const perPeriod = st.periods.map((p) => {
    if (!p.from || !p.to) return { period: p.label, invoicesExVat: null };
    const inP = invs.filter((i) => i.invoiceDate && i.invoiceDate >= p.from! && i.invoiceDate <= p.to!);
    const withEx = inP.filter((i) => typeof i.amountExVat === "number");
    return { period: p.label, invoices: inP.length, invoicesExVat: Math.round(withEx.reduce((s, i) => s + (i.amountExVat ?? 0), 0)), invoicesWithoutExVatAmount: inP.length - withEx.length };
  });
  return { note: "Leverandørfakturaer registrert i Restoq (alle leverandører, beløp eks. mva, etter fakturadato).", perPeriod };
}

/** Svar til appen: regnskapet med summer regnet ut på nytt (samme kode som nå) og oppstillingen (report.ts). */
export function withReport(id: string, doc: PlDoc) {
  const calc = computeStatement(doc.statement);
  // Regnskap hentet fra Tripletex heter «P/L …» i visningen (kilden står i source)
  return { id, ...doc, name: doc.name.replace(/^Tripletex(?= )/, "P/L"), calc, report: buildReport(doc.statement, calc, doc.stock), view: applyEdits(doc.explanation, doc.edits) };
}

/** Som withReport, med salgsvekst mot samme måned i fjor fra alle innleste regnskap */
export async function withReportYoY(orgId: number, id: string, doc: PlDoc) {
  const r = withReport(id, doc);
  return { ...r, report: applyYoY(r.report, await salesAllMonths(orgId)) };
}

/** Kontekst til Claude: Restoq-fakturaer og varelageret (start, slutt, korrigert varekostnad og lagerdager per periode) */
export async function aiContext(orgId: number, doc: Pick<PlDoc, "statement" | "stock">) {
  const restoq = await restoqContext(orgId, doc.statement);
  if (!doc.stock) return restoq;
  const sc = stockByPeriod(doc.statement, doc.stock);
  return { ...restoq, varelager: { note: "Varelagerets verdi ved periodeslutt (fra lagerliste, varetelling i Restoq eller skrevet inn). Korrigert varekostnad = innkjøp + varelager ved start − varelager ved slutt.", perPeriod: doc.statement.periods.map((p, i) => ({ period: p.label, ...sc[i], source: doc.stock!.periods[p.key]?.source ?? null, date: doc.stock!.periods[p.key]?.date ?? null })), opening: doc.stock.opening ? { value: doc.stock.opening.value, date: doc.stock.opening.date } : null } };
}

export function recalc(doc: PlDoc): PlDoc {
  return { ...doc, calc: computeStatement(doc.statement) };
}

/** Innstillinger for P/L-modulen per kunde (docs «plset»/«oppsett»): åpningsmåned («ÅÅÅÅ-MM») når stedet åpnet nylig */
export type PlSettings = { opened?: string | null };
export async function getPlSettings(orgId: number): Promise<PlSettings> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'plset' AND id = 'oppsett'", [orgId])).rows[0];
  return (r?.data as PlSettings) ?? {};
}
export async function putPlSettings(orgId: number, s: PlSettings, userId: number) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, 'plset', 'oppsett', $2, $3, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`, [orgId, JSON.stringify(s), userId]);
}
