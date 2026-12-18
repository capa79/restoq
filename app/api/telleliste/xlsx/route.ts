import ExcelJS from "exceljs";
import { apiUser, json } from "@/lib/api-auth";

// Telleliste som Excel: kolonner fra klienten, lager som grupper, tomme felt å skrive i. Lagrer ingenting.
type Body = { title?: unknown; head?: unknown; rows?: unknown };
const cell = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : String(v ?? "").slice(0, 300));

export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as Body;
  const head = Array.isArray(b.head) ? b.head.slice(0, 20).map((h) => String(h ?? "").slice(0, 60)) : [];
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 10000).filter(Array.isArray).map((r) => (r as unknown[]).slice(0, head.length).map(cell)) : [];
  if (!head.length) return json({ error: "Mangler kolonner." }, 400);
  const title = String(b.title ?? "Telleliste").slice(0, 120);

  const wb = new ExcelJS.Workbook(); wb.creator = "Restoq"; wb.created = new Date();
  const ws = wb.addWorksheet("Telleliste", { views: [{ state: "frozen", ySplit: 3 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  ws.mergeCells(1, 1, 1, head.length);
  const t = ws.getCell(1, 1); t.value = title; t.font = { bold: true, size: 14 };
  ws.getRow(2).height = 4;
  const hr = ws.getRow(3); head.forEach((h, i) => { const c = hr.getCell(i + 1); c.value = h; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF141A18" } }; c.alignment = { vertical: "middle" }; });
  hr.height = 22;
  const writeCols = head.map((h, i) => (/^(antall|talt|tidligste utløpsdato|utløpsdato)/i.test(h) ? i + 1 : 0)).filter(Boolean);
  rows.forEach((r, ri) => {
    const row = ws.addRow(r);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.border = { bottom: { style: "hair", color: { argb: "FFC9CFCC" } } };
      if (writeCols.includes(col)) c.border = { ...c.border, left: { style: "thin", color: { argb: "FF8A9590" } }, right: { style: "thin", color: { argb: "FF8A9590" } } };
      else if (ri % 2) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF6F7F6" } };
    });
  });
  head.forEach((h, i) => { const max = Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length)); ws.getColumn(i + 1).width = Math.min(48, Math.max(writeCols.includes(i + 1) ? 14 : 8, max + 2)); });
  ws.pageSetup.printTitlesRow = "3:3";
  const buf = await wb.xlsx.writeBuffer();
  const name = String(title).replace(/[^\wæøåÆØÅ.-]+/g, "-").slice(0, 80) || "telleliste";
  return new Response(buf as ArrayBuffer, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${encodeURIComponent(name)}.xlsx"`, "Cache-Control": "no-store" } });
}
