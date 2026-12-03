import { apiUser, json } from "@/lib/api-auth";
import { logError } from "@/lib/error-log";
import { SheetFormatError } from "@/lib/xlsx-lite";
import { readSheets, sheetFormatProblem } from "@/lib/sheets";

// Leser arkene i en Excel-fil (.xlsx/.xlsm) eller et OpenDocument-regneark (.ods) og returnerer radene som tekst.
// Brukes av «Kom i gang», vareimport og import av beholdning i varetellingen. CSV leses i nettleseren.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const fd = await req.formData().catch(() => null);
  const f = fd?.get("file");
  if (!f || typeof f === "string") return json({ error: "Ingen fil." }, 400);
  if (f.size > 5 * 1024 * 1024) return json({ error: "Filen er større enn 5 MB." }, 413);
  const buf = Buffer.from(await f.arrayBuffer());
  const problem = sheetFormatProblem(buf);
  if (problem) return json({ error: problem }, 400);
  try {
    const sheets = await readSheets(buf, (where, e) => {
      logError({ source: "server", message: `${where}: ${(e as Error)?.message ?? e} (${f.name})`, path: "/api/import/sheet", orgId: u.org_id, userId: u.id }).catch(() => {});
    });
    if (!sheets.length) return json({ error: "Fant ingen rader med innhold i Excel-filen." }, 400);
    return json({ sheets: sheets.slice(0, 10) });
  } catch (e) {
    if (e instanceof SheetFormatError) return json({ error: e.message }, 400);
    return json({ error: "Kunne ikke lese Excel-filen. Prøv å lagre den på nytt som .xlsx eller CSV." }, 400);
  }
}
