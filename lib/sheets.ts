// Leser arkene i en Excel-fil (.xlsx/.xlsm) eller et OpenDocument-regneark (.ods) som tekstrader.
// Prøver exceljs først og den enkle leseren (lib/xlsx-lite.ts) hvis exceljs ikke klarer filen.
import ExcelJS from "exceljs";
import { readXlsxLite, SheetFormatError } from "./xlsx-lite";

export type Sheet = { name: string; rows: string[][] };

/** Feilmelding til brukeren hvis filen ikke er et regneark vi kan lese, ellers null. */
export function sheetFormatProblem(buf: Buffer): string | null {
  if (buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) return "Dette er en gammel Excel-fil (.xls). Åpne den i Excel og velg Lagre som → Excel-arbeidsbok (.xlsx), eller lagre som CSV, og last opp på nytt.";
  if (buf.subarray(0, 2).toString("latin1") !== "PK") return "Bare Excel (.xlsx), OpenDocument (.ods) og CSV kan leses her.";
  return null;
}

export async function readSheets(buf: Buffer, onError?: (where: string, e: unknown) => void, maxRows = 5000): Promise<Sheet[]> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheets = wb.worksheets.map((ws) => {
      const rows: string[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        if (rows.length >= maxRows) return;
        const vals = (row.values as unknown[]).slice(1).map((v) => {
          if (v == null) return "";
          if (typeof v === "object") {
            const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[]; hyperlink?: string };
            if (o.result != null) return String(o.result);
            if (o.richText) return o.richText.map((r) => r.text).join("");
            if (o.text != null) return String(o.text);
            if (v instanceof Date) return v.toISOString().slice(0, 10);
            return "";
          }
          return String(v);
        });
        rows.push(vals.map((s) => s.trim()));
      });
      return { name: ws.name, rows: rows.filter((r) => r.some((x) => x)) };
    }).filter((s) => s.rows.length);
    if (sheets.length) return sheets;
  } catch (e) {
    // exceljs klarer ikke alle filer (bilder, pivottabeller, filer fra andre programmer) – prøv den enkle leseren
    onError?.("exceljs", e);
  }
  try {
    return await readXlsxLite(buf);
  } catch (e) {
    if (e instanceof SheetFormatError) throw e;
    onError?.("xlsx-lite", e);
    throw new SheetFormatError("Kunne ikke lese Excel-filen. Prøv å lagre den på nytt som .xlsx eller CSV.");
  }
}
