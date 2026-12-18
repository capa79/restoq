import ExcelJS from "exceljs";
import { ID_RE, json } from "@/lib/api-auth";
import { getBrand } from "@/lib/brand";
import { plSafe, PL_NEUTRAL_HEAD, PL_NEUTRAL_ACCENT } from "@/lib/pl/colors";
import { buildReport, periodText, type ReportRow, applyYoY } from "@/lib/pl/report";
import { computeStatement } from "@/lib/pl/compute";
import { getPl, plUser, salesAllMonths } from "@/lib/pl/store";
import { commentSections, flagText } from "@/lib/pl/comments";

// Resultatregnskapet som Excel i samme oppstilling som i appen (P/L-malens linjer, disposisjon som About Contrasts sin P/L)
// og i kundens farger. Kontolinjene ligger i grupper som kan foldes sammen i Excel. Tallene er verdier, ikke formler.
const hex = (c: string, fb: string) => (/^#?[0-9a-f]{6}$/i.test(c ?? "") ? c.replace("#", "").toUpperCase() : fb);
const ink = (h: string) => { const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16); return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "141A18" : "FFFFFF"; };
/** Blander en farge med hvitt (andel = hvor mye av fargen som beholdes) */
const tint = (h: string, share: number) => [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * share + 255 * (1 - share)).toString(16).padStart(2, "0")).join("").toUpperCase();
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + argb } });

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const k = new URL(req.url).searchParams.get("k") === "1000" ? 1000 : 1;
  const st = doc.statement; const calc = computeStatement(st); const rep = applyYoY(buildReport(st, calc, doc.stock), await salesAllMonths(u.org_id!));
  const brand = await getBrand(u.org_id!);
  // Ikke rødt i regnskapet (lib/pl/colors.ts)
  const HEAD = plSafe("#" + hex(brand.head, "141A18"), PL_NEUTRAL_HEAD).slice(1), ACC = plSafe("#" + hex(brand.accent, "3D5A73"), PL_NEUTRAL_ACCENT).slice(1), HEADINK = ink(HEAD), ACCINK = ink(ACC);
  const SEC = tint(ACC, 0.18), YTD = tint(ACC, 0.1), TOT = tint(HEAD, 0.1), SUB = "F2F2F0";

  const wb = new ExcelJS.Workbook();
  wb.creator = "Restoq"; wb.created = new Date();
  const ws = wb.addWorksheet("Resultatregnskap", { views: [{ state: "frozen", xSplit: 1, ySplit: 5, showGridLines: false }], properties: { outlineLevelRow: 1 } });
  ws.properties.outlineProperties = { summaryBelow: true, summaryRight: false };
  const n = rep.cols.length;
  const amtFmt = k === 1000 ? '#,##0,;(#,##0,);"–"' : '#,##0;(#,##0);"–"';
  const pctFmt = '0.0%;(0.0%);"–"';
  ws.getColumn(1).width = 46;
  for (let i = 0; i < n; i++) ws.getColumn(i + 2).width = rep.cols[i].kind === "ytd" ? 16 : 13;
  const company = st.company || u.org_name || "";

  // Tittel og undertittel (som i About Contrasts sin P/L)
  const span = (r: number) => { ws.mergeCells(r, 1, r, n + 1); return ws.getCell(r, 1); };
  const t = span(1); t.value = `RESULTATREGNSKAP  —  ${periodText(st).toUpperCase()}`; t.font = { bold: true, size: 16, color: { argb: "FF" + HEADINK } }; t.fill = fill(HEAD); ws.getRow(1).height = 28; t.alignment = { vertical: "middle", indent: 1 };
  const s2 = span(2); s2.value = `${company}  ·  ${periodText(st)}  ·  ${k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr"}  ·  Kilde: ${doc.source.type === "tripletex" ? "Tripletex" : doc.source.fileName ?? "fil"}  ·  Laget i Restoq ${new Date().toLocaleDateString("nb-NO")}`;
  s2.font = { size: 10, color: { argb: "FF" + (ink(HEAD) === "FFFFFF" ? tint(ACC, 0.55) : ACC) } }; s2.fill = fill(HEAD); s2.alignment = { indent: 1 };
  ws.getRow(3).height = 6;
  span(4).fill = fill(ACC); ws.getRow(4).height = 4;

  // Kolonneoverskrifter
  const hr = ws.getRow(5); hr.height = 32;
  hr.getCell(1).value = k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr";
  rep.cols.forEach((c, i) => { hr.getCell(i + 2).value = c.label.replace(/ (\d{4})$/, "\n$1") + (c.kind === "budget" ? "\n(budsjett)" : ""); });
  for (let i = 1; i <= n + 1; i++) {
    const c = hr.getCell(i); const ytd = i > 1 && rep.cols[i - 2].kind === "ytd";
    c.font = { bold: true, size: 10, color: { argb: "FF" + (ytd ? ACCINK : HEADINK) } }; c.fill = fill(ytd ? ACC : HEAD);
    c.alignment = { horizontal: i === 1 ? "left" : "right", vertical: "middle", wrapText: true, indent: i === 1 ? 1 : 0 };
  }

  let r = 6;
  const write = (row: ReportRow, opts: { outline?: boolean } = {}) => {
    const x = ws.getRow(r);
    x.getCell(1).value = row.kind === "account" ? `${row.account ? row.account + "  " : ""}${row.label}` : row.label;
    row.values.forEach((v, i) => { const c = x.getCell(i + 2); c.value = v == null ? null : row.unit === "days" ? v : row.pct ? v / 100 : v; c.numFmt = row.unit === "days" ? '0.0 "d"' : row.pct ? pctFmt : amtFmt; });
    const style: Record<string, { bg?: string; color?: string; bold?: boolean; italic?: boolean; size?: number; indent?: number }> = {
      section: { bg: SEC, bold: true, size: 10 }, account: { color: "555555", indent: 2 }, subtotal: { bg: SUB, bold: true }, total: { bg: TOT, bold: true },
      result: { bg: HEAD, color: HEADINK, bold: true, size: 11 }, final: { bg: HEAD, color: HEADINK, bold: true, size: 13 }, pct: { color: "666666", italic: true, size: 9, indent: 2 }, share: { color: "666666", italic: true, size: 9, indent: 2 },
    };
    const s = style[row.kind];
    for (let i = 1; i <= n + 1; i++) {
      const c = x.getCell(i); const ytd = i > 1 && rep.cols[i - 2].kind === "ytd";
      let bg = s.bg; if (ytd && !["result", "final", "section"].includes(row.kind)) bg = row.kind === "subtotal" || row.kind === "total" ? tint(ACC, 0.18) : YTD;
      if (ytd && (row.kind === "result" || row.kind === "final")) bg = ACC;
      if (bg) c.fill = fill(bg);
      const color = ytd && (row.kind === "result" || row.kind === "final") ? ACCINK : s.color;
      c.font = { bold: s.bold || (ytd && row.kind !== "account" && !row.pct), italic: s.italic, size: s.size ?? 10, color: color ? { argb: "FF" + color } : undefined };
      if (i === 1) c.alignment = { indent: s.indent ?? 0 };
      c.border = row.kind === "final" ? { top: { style: "medium", color: { argb: "FF" + ACC } } } : { bottom: { style: "hair", color: { argb: "FFDDDDDD" } } };
    }
    if (row.kind === "section") x.getCell(1).value = row.label.toUpperCase();
    if (opts.outline) x.outlineLevel = 1;
    r++;
  };
  for (const row of rep.rows) {
    if (row.kind === "result" || row.kind === "final" || (row.kind === "section" && r > 6)) r++; // luft før resultater og nye seksjoner
    write(row, { outline: row.kind === "account" });
  }

  // Nøkkeltall
  r += 2;
  const kh = ws.getRow(r); kh.getCell(1).value = "NØKKELTALL (% AV SALGSINNTEKTENE)";
  kh.height = 30;
  for (let i = 1; i <= n + 1; i++) { const c = kh.getCell(i); const ytd = i > 1 && rep.cols[i - 2].kind === "ytd"; c.fill = fill(ytd ? ACC : HEAD); c.font = { bold: true, size: 10, color: { argb: "FF" + (ytd ? ACCINK : HEADINK) } }; c.alignment = { horizontal: i === 1 ? "left" : "right", vertical: "middle", wrapText: true }; if (i > 1) c.value = rep.cols[i - 2].label.replace(/ (\d{4})$/, "\n$1"); }
  r++;
  for (const row of rep.kpis) write({ ...row, kind: row.pct || row.unit ? "share" : "subtotal" });

  // Merknader og kontroll
  const notes = [...calc.warnings, ...calc.checks.filter((c) => !c.ok).map((c) => `${c.label} · ${c.period}: i dokumentet ${Math.round(c.printed).toLocaleString("nb-NO")}, sum av linjene ${Math.round(c.computed).toLocaleString("nb-NO")}.`), ...st.notes];
  r += 2;
  ws.getCell(r, 1).value = "Merknader"; ws.getCell(r, 1).font = { bold: true, size: 10 }; r++;
  const base = [
    "Salgsinntekter, kostnader og summer er regnet ut av Restoq fra kontolinjene. Prosenter er i % av salgsinntektene (netto). Negative tall står i parentes.",
    "Kontolinjene ligger i grupper – bruk + / − i venstre marg (eller Data → Vis detaljer) for å vise eller skjule dem.",
    ...(rep.hasYtd ? ["Sumkolonnen er summen av periodene i regnskapet."] : []),
    ...notes,
  ];
  for (const t of base) { ws.mergeCells(r, 1, r, Math.min(n + 1, 12)); const c = ws.getCell(r, 1); c.value = "• " + t; c.font = { size: 9, color: { argb: "FF555555" } }; c.alignment = { wrapText: true, vertical: "top" }; ws.getRow(r).height = t.length > 150 ? 26 : 14; r++; }

  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  ws.pageSetup.printTitlesRow = "5:5";

  // Kommentarer: forklaringen fra Claude med administratorens rettelser og oppfølgingsspørsmål
  const secs = commentSections(doc);
  if (secs.length) {
    const cs = wb.addWorksheet("Kommentarer", { views: [{ showGridLines: false }] });
    cs.getColumn(1).width = 34; cs.getColumn(2).width = 100; cs.getColumn(3).width = 26;
    cs.mergeCells(1, 1, 1, 3); const ct = cs.getCell(1, 1); ct.value = `KOMMENTARER  —  ${periodText(st).toUpperCase()}`; ct.font = { bold: true, size: 14, color: { argb: "FF" + HEADINK } }; ct.fill = fill(HEAD); cs.getRow(1).height = 24; ct.alignment = { vertical: "middle", indent: 1 };
    cs.mergeCells(2, 1, 2, 3); const c2 = cs.getCell(2, 1); c2.value = `${company} · Forklaringer laget av Claude ut fra tallene i regnskapet${doc.edits && Object.keys(doc.edits).length ? ", med rettelser fra administrator" : ""}. Sjekk viktige beslutninger med regnskapsføreren.`; c2.font = { size: 9, italic: true, color: { argb: "FF555555" } };
    let cr = 4;
    for (const sec of secs) {
      cs.mergeCells(cr, 1, cr, 3); const h = cs.getCell(cr, 1); h.value = sec.title.toUpperCase(); h.font = { bold: true, size: 10 }; h.fill = fill(SEC); cr++;
      for (const e of sec.entries) {
        const row = cs.getRow(cr);
        row.getCell(1).value = e.label ?? ""; row.getCell(1).font = { bold: true, size: 10 };
        row.getCell(2).value = [e.text, e.sub].filter(Boolean).join("\n"); row.getCell(2).font = { size: 10 };
        row.getCell(3).value = flagText(e.flag); row.getCell(3).font = { size: 9, italic: true, color: { argb: "FF" + ACC } };
        [1, 2, 3].forEach((c) => { row.getCell(c).alignment = { wrapText: true, vertical: "top" }; row.getCell(c).border = { bottom: { style: "hair", color: { argb: "FFDDDDDD" } } }; });
        row.height = Math.min(400, 15 * Math.max(1, Math.ceil(String(row.getCell(2).value).length / 95) + (e.sub ? 1 : 0)));
        cr++;
        for (const f of e.followUps) {
          const fr = cs.getRow(cr);
          fr.getCell(1).value = "Oppfølging"; fr.getCell(1).font = { size: 9, color: { argb: "FF777777" } }; fr.getCell(1).alignment = { indent: 2, vertical: "top" };
          fr.getCell(2).value = `Spørsmål (${f.by}): ${f.q}\nSvar: ${f.a}`; fr.getCell(2).font = { size: 9, color: { argb: "FF444444" } }; fr.getCell(2).alignment = { wrapText: true, vertical: "top" };
          fr.height = Math.min(400, 13 * (Math.ceil((f.q.length + f.a.length) / 100) + 2));
          cr++;
        }
      }
      cr++;
    }
    cs.pageSetup = { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  }

  const buf = await wb.xlsx.writeBuffer();
  const fname = `Resultatregnskap ${company} ${periodText(st)}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100) + ".xlsx";
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
