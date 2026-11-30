// Oppstart fra Tripletex: henter leverandørfakturaene for de siste ukene, grupperer dem per leverandør
// (så kunden kan velge de relevante), og henter dokumentet for hver valgt faktura slik at det kan leses med Claude.
// Kilder: bokførte leverandørfakturaer (GET /supplierInvoice) og bilag i bilagsmottaket (GET /ledger/voucher/>voucherReception).
import { listSupplierInvoices, listVoucherReception, ttx, ttxBinary, type TtxSupplierInvoice } from "./tripletex";

export type OnbDoc = { kind: "si" | "doc"; id: number; invoiceNo: string; date: string; amount: number | null; booked: boolean };
export type OnbGroup = {
  key: string; name: string; orgnr: string;
  /** Kostnadskontoer fakturaene er bokført på (nummer og navn). Tom for bilag som ikke er bokført ennå. */
  accounts: { number: number; name: string }[];
  /** true: bokført på kontoklasse 4 (varekostnad). null: ikke bokført, ukjent. */
  goods: boolean | null;
  count: number; sum: number; last: string; docs: OnbDoc[];
};

const digits = (s?: string) => String(s ?? "").replace(/\D/g, "");
const norm = (s?: string) => String(s ?? "").toLowerCase().replace(/\b(as|asa|ab|da|ans)\b/g, "").replace(/[^a-zæøå0-9]/g, "");
const iso = (d: Date) => d.toISOString().slice(0, 10);

type SiWithPostings = TtxSupplierInvoice & { voucher?: { id: number; postings?: { account?: { number?: number; name?: string } | null }[] } };

/** Bokførte leverandørfakturaer, med kontoene de er bokført på hvis Tripletex gir oss dem. */
async function supplierInvoicesWithAccounts(orgId: number, from: string, to: string): Promise<SiWithPostings[]> {
  const fields = "id,invoiceNumber,invoiceDate,amount,amountExcludingVat,supplier(id,name,organizationNumber),voucher(id,postings(account(number,name)))";
  try {
    const out: SiWithPostings[] = [];
    for (let start = 0; start < 3000; start += 500) {
      const q = new URLSearchParams({ invoiceDateFrom: from, invoiceDateTo: to, from: String(start), count: "500", fields });
      const j = await ttx(orgId, "GET", `/supplierInvoice?${q}`);
      const vals = (j?.values ?? []) as SiWithPostings[];
      out.push(...vals);
      if (vals.length < 500) break;
    }
    return out;
  } catch {
    // Nøstede felter (bilagslinjer) er ikke tillatt for alle nøkler: hent uten kontoer.
    return listSupplierInvoices(orgId, from, to);
  }
}

export async function onboardingOverview(orgId: number, weeks: number) {
  const today = new Date();
  const from = iso(new Date(today.getTime() - weeks * 7 * 864e5));
  const to = iso(new Date(today.getTime() + 864e5)); // invoiceDateTo er «til, ikke med»
  const [sis, rec] = await Promise.all([
    supplierInvoicesWithAccounts(orgId, from, to),
    listVoucherReception(orgId, from, to).catch(() => []),
  ]);
  const groups = new Map<string, OnbGroup>();
  const groupFor = (name?: string, orgnr?: string) => {
    const o = digits(orgnr), n = norm(name);
    const key = o ? "o:" + o : n ? "n:" + n : "ukjent";
    let g = groups.get(key);
    if (!g) {
      g = { key, name: name || "Leverandør står ikke på bilaget", orgnr: o, accounts: [], goods: null, count: 0, sum: 0, last: "", docs: [] };
      groups.set(key, g);
    }
    if (!g.orgnr && o) g.orgnr = o;
    return g;
  };
  for (const si of sis) {
    const g = groupFor(si.supplier?.name, si.supplier?.organizationNumber);
    const doc: OnbDoc = { kind: "si", id: si.id, invoiceNo: si.invoiceNumber ?? "", date: si.invoiceDate ?? "", amount: si.amount ?? null, booked: true };
    g.docs.push(doc);
    for (const ps of si.voucher?.postings ?? []) {
      const nr = Number(ps.account?.number);
      // Kostnadskontoer (kontoklasse 4–7). Leverandørgjeld (24xx) og mva (27xx) tas ikke med.
      if (nr >= 4000 && nr < 8000 && !g.accounts.some((a) => a.number === nr)) g.accounts.push({ number: nr, name: ps.account?.name ?? "" });
    }
  }
  let noFile = 0;
  for (const v of rec) {
    const docId = v.ediDocument?.id ?? v.attachment?.id;
    if (!docId) { noFile++; continue; }
    const ps = (v.postings ?? []).map((x) => x.supplier).find((x) => x && (x.name || x.organizationNumber));
    const g = groupFor(ps?.name ?? undefined, ps?.organizationNumber ?? undefined);
    g.docs.push({ kind: "doc", id: docId, invoiceNo: v.vendorInvoiceNumber ?? "", date: v.date ?? "", amount: null, booked: false });
  }
  for (const g of groups.values()) {
    g.accounts.sort((a, b) => a.number - b.number);
    g.goods = g.accounts.length ? g.accounts.some((a) => a.number >= 4000 && a.number < 5000) : null;
    g.count = g.docs.length;
    g.sum = Math.round(g.docs.reduce((s, d) => s + (d.amount ?? 0), 0));
    g.last = g.docs.map((d) => d.date).sort().pop() ?? "";
    g.docs.sort((a, b) => b.date.localeCompare(a.date));
  }
  const list = [...groups.values()].sort((a, b) => Number(b.goods === true) - Number(a.goods === true) || (a.key === "ukjent" ? 1 : 0) - (b.key === "ukjent" ? 1 : 0) || b.sum - a.sum || b.count - a.count);
  return { from, to: iso(today), weeks, groups: list, noFile };
}

/**
 * Henter dokumentet til én faktura fra Tripletex. For bokførte fakturaer brukes EHF hvis den finnes
 * (best for lesing), ellers vedlegget på bilaget, ellers PDF-en Tripletex lager av fakturaen.
 */
export async function onboardingDocument(orgId: number, kind: "si" | "doc", id: number): Promise<{ data: Buffer; mime: string; name: string }> {
  if (kind === "doc") {
    const f = await ttxBinary(orgId, `/document/${id}/content`);
    return { ...f, name: `tripletex-dokument-${id}` };
  }
  try {
    const j = await ttx(orgId, "GET", `/supplierInvoice/${id}?fields=invoiceNumber,voucher(id,attachment(id),ediDocument(id))`);
    const v = j?.value?.voucher;
    const docId = v?.ediDocument?.id ?? v?.attachment?.id;
    if (docId) {
      const f = await ttxBinary(orgId, `/document/${docId}/content`);
      return { ...f, name: `faktura-${j?.value?.invoiceNumber ?? id}` };
    }
  } catch {}
  const f = await ttxBinary(orgId, `/supplierInvoice/${id}/pdf`);
  return { ...f, mime: f.mime === "application/octet-stream" ? "application/pdf" : f.mime, name: `faktura-${id}.pdf` };
}
