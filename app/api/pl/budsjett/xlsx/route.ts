import ExcelJS from "exceljs";
import { json } from "@/lib/api-auth";
import { getBrand } from "@/lib/brand";
import { plSafe, PL_NEUTRAL_HEAD, PL_NEUTRAL_ACCENT } from "@/lib/pl/colors";
import { plUser } from "@/lib/pl/store";
import { MONTHS_SHORT, budgetRows, getBudget, monthlyActuals } from "@/lib/pl/budget";

// Budsjettet som Excel i samme utseende som P/L-eksporten (kundens farger). ?ar=2027, ?k=1000.
const hex = (c: string, fb: string) => (/^#?[0-9a-f]{6}$/i.test(c ?? "") ? c.replace("#", "").toUpperCase() : fb);
const ink = (h: string) => { const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16); return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "141A18" : "FFFFFF"; };
const tint = (h: string, share: number) => [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * share + 255 * (1 - share)).toString(16).padStart(2, "0")).join("").toUpperCase();
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + argb } });

export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const year = Number(sp.get("ar"));
  const b = Number.isInteger(year) ? await getBudget(u.org_id!, year) : null;
  if (!b) return json({ error: "Fant ikke budsjettet." }, 404);
  const k = sp.get("k") === "1000" ? 1000 : 1;
  const { rows, lastYearMonths, changeMonths, cmpYear, vsActual } = budgetRows(b.lines, await monthlyActuals(u.org_id!), year);
  const brand = await getBrand(u.org_id!);
  // Ikke rødt i regnskapet (lib/pl/colors.ts)
  const HEAD = plSafe("#" + hex(brand.head, "141A18"), PL_NEUTRAL_HEAD).slice(1), ACC = plSafe("#" + hex(brand.accent, "3D5A73"), PL_NEUTRAL_ACCENT).slice(1), HI = ink(HEAD), AI = ink(ACC);
  const wb = new ExcelJS.Workbook(); wb.creator = "Restoq"; wb.created = new Date();
  const ws = wb.addWorksheet(`Budsjett ${year}`, { views: [{ state: "frozen", xSplit: 1, ySplit: 5, showGridLines: false }] });
  const N = 16;
  const amt = k === 1000 ? '#,##0,;(#,##0,);"–"' : '#,##0;(#,##0);"–"', pct = '0.0%;(0.0%);"–"';
  ws.getColumn(1).width = 44; for (let i = 2; i <= N; i++) ws.getColumn(i).width = i >= 14 ? 15 : 11;
  const chgLbl = changeMonths.length && changeMonths.length < 12 ? `${MONTHS_SHORT[changeMonths[0]]}–${MONTHS_SHORT[changeMonths[changeMonths.length - 1]]}` : vsActual ? "" : `${year} mot ${cmpYear}`;
  const span = (r: number) => { ws.mergeCells(r, 1, r, N); return ws.getCell(r, 1); };
  const t = span(1); t.value = `BUDSJETT ${year}`; t.font = { bold: true, size: 16, color: { argb: "FF" + HI } }; t.fill = fill(HEAD); ws.getRow(1).height = 28; t.alignment = { vertical: "middle", indent: 1 };
  const s2 = span(2); s2.value = `${u.org_name || ""}  ·  ${k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr"}  ·  ${b.source === "ai" ? "Forslag fra Claude, justert av administrator" : "Lagt inn av administrator"}  ·  Laget i Restoq ${new Date().toLocaleDateString("nb-NO")}`;
  s2.font = { size: 10, color: { argb: "FF" + (HI === "FFFFFF" ? tint(ACC, 0.55) : ACC) } }; s2.fill = fill(HEAD); s2.alignment = { indent: 1 };
  ws.getRow(3).height = 6; span(4).fill = fill(ACC); ws.getRow(4).height = 4;
  const hr = ws.getRow(5); hr.height = 30;
  [k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr", ...MONTHS_SHORT, `Sum ${year}`, `Faktisk ${cmpYear}${lastYearMonths && lastYearMonths < 12 ? `\n(${lastYearMonths} mnd)` : ""}`, `${vsActual ? "Avvik faktisk\nmot budsjett" : "Endring"}${chgLbl ? `\n${chgLbl}` : ""}`].forEach((v, i) => {
    const c = hr.getCell(i + 1); c.value = v; const y = i === 13;
    c.font = { bold: true, size: 10, color: { argb: "FF" + (y ? AI : HI) } }; c.fill = fill(y ? ACC : HEAD);
    c.alignment = { horizontal: i === 0 ? "left" : "right", vertical: "middle", wrapText: true, indent: i === 0 ? 1 : 0 };
  });
  let r = 6;
  for (const row of rows) {
    const x = ws.getRow(r++);
    if (row.kind === "section") { x.getCell(1).value = row.label.toUpperCase(); for (let i = 1; i <= N; i++) x.getCell(i).fill = fill(tint(ACC, 0.18)); x.getCell(1).font = { bold: true, size: 9 }; continue; }
    const isPct = row.kind === "pct";
    x.getCell(1).value = row.label; x.getCell(1).alignment = { indent: isPct ? 2 : 1 };
    [...row.values, row.total, row.lastYear].forEach((v, i) => { const c = x.getCell(i + 2); c.value = v == null ? null : isPct ? v / 100 : v; c.numFmt = isPct ? pct : amt; });
    // Endring mot fjoråret: % for beløp, prosentpoeng for andeler
    const cc = x.getCell(16); cc.value = row.change == null ? null : isPct ? row.change : row.change / 100; cc.numFmt = isPct ? '+0.0" pp";-0.0" pp";0.0" pp"' : '+0.0%;-0.0%;0.0%';
    const dark = row.kind === "res" || row.kind === "fin";
    for (let i = 1; i <= N; i++) {
      const c = x.getCell(i);
      if (dark) { c.fill = fill(i === 14 ? tint(ACC, 0.6) : HEAD); c.font = { bold: true, color: { argb: "FF" + HI } }; }
      else if (row.kind === "tot") { c.fill = fill(tint(HEAD, 0.1)); c.font = { bold: true }; }
      else if (row.kind === "sub") { c.fill = fill(i === 14 ? tint(ACC, 0.1) : "F2F2F0"); c.font = { bold: true }; }
      else { c.font = { italic: true, size: 9, color: { argb: "FF666666" } }; }
    }
    if (row.change != null && Math.abs(row.change) >= 0.05) { const good = row.cost ? row.change < 0 : row.change > 0; const dark = row.kind === "res" || row.kind === "fin"; cc.font = { ...(cc.font ?? {}), bold: true, color: { argb: "FF" + (dark ? (good ? "8FE3B0" : "FFB4AB") : good ? "1A7F45" : "C0392B") } }; }
  }
  if (b.assumptions?.length || b.comment) {
    r++; ws.getCell(r, 1).value = "FORUTSETNINGER"; ws.getCell(r, 1).font = { bold: true }; r++;
    if (b.comment) { ws.mergeCells(r, 1, r, N); ws.getCell(r, 1).value = b.comment; ws.getCell(r, 1).alignment = { wrapText: true }; ws.getRow(r).height = 30; r++; }
    for (const a of b.assumptions ?? []) { ws.mergeCells(r, 1, r, N); ws.getCell(r, 1).value = "• " + a; ws.getCell(r, 1).alignment = { wrapText: true }; r++; }
  }
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  const buf = await wb.xlsx.writeBuffer();
  const fname = `Budsjett ${year} ${u.org_name || ""}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100) + ".xlsx";
  return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
