// Bestillingen som fil (PDF eller Excel) og som e-post til leverandøren.
// Innholdet kommer fra klienten (bestillingen slik den er lagt inn i Restoq) og valideres/kortes ned her.
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type OrderLine = { no: string; name: string; qty: number; unit: string; price: number };
export type OrderDoc = {
  venue: string; supplier: string; customerNo: string; orderDate: string; deliveryDate: string;
  orderedBy: string; orderedByEmail: string; note: string; lines: OrderLine[];
};

const str = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const numv = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isoDate = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : "");

export function cleanOrder(b: unknown, by: { name: string; email: string; org: string | null }): OrderDoc | string {
  const o = (b ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(o.lines) ? o.lines.slice(0, 1000).map((l) => { const x = (l ?? {}) as Record<string, unknown>; return { no: str(x.no, 40), name: str(x.name, 160), qty: Math.max(0, numv(x.qty)), unit: str(x.unit, 20), price: Math.max(0, numv(x.price)) }; }).filter((l) => l.name && l.qty > 0) : [];
  if (!lines.length) return "Bestillingen har ingen varer.";
  return {
    venue: str(o.venue, 120) || by.org || "", supplier: str(o.supplier, 120), customerNo: str(o.customerNo, 60),
    orderDate: isoDate(o.orderDate), deliveryDate: isoDate(o.deliveryDate),
    orderedBy: by.name, orderedByEmail: by.email, note: str(o.note, 1000), lines,
  };
}

const fmtDate = (d: string) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "–");
const fmtNum = (n: number, dec = 2) => n.toLocaleString("nb-NO", { minimumFractionDigits: 0, maximumFractionDigits: dec }).replace(/\u00a0|\u202f/g, " ");
const fmtKr = (n: number) => `${n.toLocaleString("nb-NO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u00a0|\u202f/g, " ")} kr`;
export const orderTotal = (d: OrderDoc) => d.lines.reduce((s, l) => s + l.qty * l.price, 0);
export const orderFileName = (d: OrderDoc, ext: string) => `bestilling-${(d.supplier || "leverandor").toLowerCase().replace(/[^a-z0-9æøå]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40)}-${d.deliveryDate || d.orderDate || "dato"}.${ext}`;

/** Tekst til e-posten (og som reserve hvis vedlegg ikke kan åpnes) */
export function orderText(d: OrderDoc) {
  const rows = d.lines.map((l) => `${l.no ? l.no + "  " : ""}${l.name}  –  ${fmtNum(l.qty)} ${l.unit}`).join("\n");
  return [
    `Hei,`, ``, `Vi ønsker å bestille følgende${d.deliveryDate ? ` med levering ${fmtDate(d.deliveryDate)}` : ""}:`, ``, rows, ``,
    ...(d.note ? [`Merknad: ${d.note}`, ``] : []),
    `Bestillingen er også vedlagt som PDF og Excel.`, ...(d.customerNo ? [`Vårt kundenummer: ${d.customerNo}`] : []),
    `Vennligst bekreft bestillingen ved å svare på denne e-posten.`, ``, `Med vennlig hilsen`, d.orderedBy, d.venue,
  ].join("\n");
}

export async function orderXlsx(d: OrderDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = "Restoq"; wb.created = new Date();
  const ws = wb.addWorksheet("Bestilling", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 14 }, { width: 48 }, { width: 11 }, { width: 9 }, { width: 13 }, { width: 14 }];
  ws.mergeCells("A1:F1"); ws.getCell("A1").value = `Bestilling – ${d.supplier}`; ws.getCell("A1").font = { bold: true, size: 15 };
  const info: [string, string][] = [["Fra", d.venue], ["Bestilt av", `${d.orderedBy} (${d.orderedByEmail})`], ["Bestillingsdato", fmtDate(d.orderDate)], ["Ønsket levering", fmtDate(d.deliveryDate)], ...(d.customerNo ? [["Kundenummer", d.customerNo] as [string, string]] : []), ...(d.note ? [["Merknad", d.note] as [string, string]] : [])];
  info.forEach(([k, v], i) => { const r = ws.getRow(3 + i); r.getCell(1).value = k; r.getCell(1).font = { bold: true }; ws.mergeCells(3 + i, 2, 3 + i, 6); r.getCell(2).value = v; });
  const h = 4 + info.length;
  const hr = ws.getRow(h); ["Varenr", "Vare", "Antall", "Enhet", "Pris/enhet", "Sum"].forEach((t, i) => { const c = hr.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF141A18" } }; if (i >= 2 && i !== 3) c.alignment = { horizontal: "right" }; });
  d.lines.forEach((l) => { const r = ws.addRow([l.no, l.name, l.qty, l.unit, l.price, Math.round(l.qty * l.price * 100) / 100]); r.getCell(3).numFmt = "#,##0.##"; r.getCell(5).numFmt = "#,##0.00"; r.getCell(6).numFmt = "#,##0.00"; r.eachCell((c) => { c.border = { bottom: { style: "hair", color: { argb: "FFC9CFCC" } } }; }); });
  const t = ws.addRow(["", "Sum eks. mva (veiledende)", "", "", "", Math.round(orderTotal(d) * 100) / 100]); t.font = { bold: true }; t.getCell(6).numFmt = "#,##0.00";
  ws.views = [{ state: "frozen", ySplit: h }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Bare tegn som standardskriften (WinAnsi) kan vise */
const safe = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\u0020-\u007e\u00a0-\u00ff€–—•…›‹]/g, "?");

export async function orderPdf(d: OrderDoc): Promise<Buffer> {
  const pdf = await PDFDocument.create(); pdf.setTitle(`Bestilling – ${d.supplier}`); pdf.setCreator("Restoq");
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 42; const ink = rgb(0.08, 0.1, 0.09), muted = rgb(0.36, 0.41, 0.4), line = rgb(0.8, 0.82, 0.81);
  let page = pdf.addPage([W, H]); let y = H - M;
  const text = (s: string, x: number, yy: number, f: PDFFont = font, size = 10, color = ink) => page.drawText(safe(s), { x, y: yy, size, font: f, color });
  const right = (s: string, xr: number, yy: number, f: PDFFont = font, size = 10) => text(s, xr - f.widthOfTextAtSize(safe(s), size), yy, f, size);
  const fit = (s: string, max: number, f: PDFFont, size: number) => { let t = safe(s); while (t.length > 1 && f.widthOfTextAtSize(t, size) > max) t = t.slice(0, -2) + "…"; return t; };
  text(`Bestilling – ${d.supplier}`, M, y - 6, bold, 18); y -= 34;
  const info: [string, string][] = [["Fra", d.venue], ["Bestilt av", `${d.orderedBy} · ${d.orderedByEmail}`], ["Bestillingsdato", fmtDate(d.orderDate)], ["Ønsket levering", fmtDate(d.deliveryDate)], ...(d.customerNo ? [["Kundenummer", d.customerNo] as [string, string]] : [])];
  info.forEach(([k, v]) => { text(k, M, y, bold, 10, muted); text(fit(v, W - M * 2 - 110, font, 10), M + 110, y); y -= 15; });
  if (d.note) { text("Merknad", M, y, bold, 10, muted); text(fit(d.note, W - M * 2 - 110, font, 10), M + 110, y); y -= 15; }
  y -= 10;
  const cols = { no: M, name: M + 70, qty: W - M - 190, unit: W - M - 182, price: W - M - 70, sum: W - M };
  const head = () => { page.drawRectangle({ x: M - 4, y: y - 6, width: W - 2 * M + 8, height: 20, color: ink }); const wt = rgb(1, 1, 1);
    text("Varenr", cols.no, y, bold, 9, wt); text("Vare", cols.name, y, bold, 9, wt); page.drawText("Antall", { x: cols.qty - bold.widthOfTextAtSize("Antall", 9), y, size: 9, font: bold, color: wt });
    text("Enhet", cols.unit, y, bold, 9, wt); page.drawText("Pris", { x: cols.price - bold.widthOfTextAtSize("Pris", 9), y, size: 9, font: bold, color: wt }); page.drawText("Sum", { x: cols.sum - bold.widthOfTextAtSize("Sum", 9), y, size: 9, font: bold, color: wt }); y -= 22; };
  head();
  for (const l of d.lines) {
    if (y < M + 40) { page = pdf.addPage([W, H]); y = H - M; head(); }
    text(fit(l.no, 64, font, 9.5), cols.no, y, font, 9.5); text(fit(l.name, cols.qty - cols.name - 50, font, 9.5), cols.name, y, font, 9.5);
    right(fmtNum(l.qty), cols.qty, y, bold, 9.5); text(fit(l.unit, 50, font, 9.5), cols.unit, y, font, 9.5);
    right(l.price ? fmtKr(l.price) : "–", cols.price, y, font, 9.5); right(l.price ? fmtKr(l.qty * l.price) : "–", cols.sum, y, font, 9.5);
    page.drawLine({ start: { x: M - 4, y: y - 5 }, end: { x: W - M + 4, y: y - 5 }, thickness: 0.4, color: line }); y -= 17;
  }
  y -= 6; right(`Sum eks. mva (veiledende): ${fmtKr(orderTotal(d))}`, cols.sum, y, bold, 10.5); y -= 18;
  text(`${d.lines.length} varelinjer · laget i Restoq ${new Date().toLocaleDateString("nb-NO")}`, M, y, font, 8.5, muted);
  return Buffer.from(await pdf.save());
}
