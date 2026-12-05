import { ID_RE, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { getPl, plUser, putPl, withReportYoY } from "@/lib/pl/store";
import { parseNum, readStockFile, stockFromRows, type StockEntry, type StockMapping } from "@/lib/pl/stock";

// Varelager per periode i P/L-analysen (bare kundens administrator).
// POST multipart «file»: leser en lagerliste (Excel/CSV) og returnerer arkene med gjettede kolonner – lagrer ingenting.
// POST JSON { period, source: "fil" | "manuell" | "restoq", … }: lagrer varelageret ved slutten av perioden
//   (period = periodens nøkkel, eller «opening» for varelageret ved start av første periode).
// DELETE JSON { period }: fjerner varelageret for perioden.
type Ctx = { params: Promise<{ id: string }> };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: Request, ctx: Ctx) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);

  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    const f = fd?.get("file");
    if (!f || typeof f === "string") return json({ error: "Ingen fil." }, 400);
    if (f.size > 5 * 1024 * 1024) return json({ error: "Filen er større enn 5 MB." }, 413);
    try { return json({ fileName: f.name, sheets: await readStockFile(Buffer.from(await f.arrayBuffer()), f.name) }); }
    catch (e) { return json({ error: (e as Error).message || "Kunne ikke lese filen." }, 400); }
  }

  const b = await req.json().catch(() => null);
  const period = String(b?.period ?? "");
  const per = doc.statement.periods.find((p) => p.key === period);
  if (period !== "opening" && !per) return json({ error: "Ukjent periode." }, 400);
  const date = DATE.test(String(b?.date ?? "")) ? String(b.date) : period === "opening" ? null : per!.to;
  const base = { date, by: u.name || u.email, at: new Date().toISOString(), note: b?.note ? String(b.note).slice(0, 300) : undefined };
  let entry: StockEntry;
  const num = (x: unknown) => { const n = parseNum(x); return n == null ? null : Math.round(n * 100) / 100; };
  if (b?.source === "fil") {
    const rows = Array.isArray(b.rows) ? (b.rows as unknown[]).slice(0, 5000).map((r) => (Array.isArray(r) ? r.slice(0, 40).map((x) => String(x ?? "").slice(0, 120)) : [])) : [];
    const m = b.mapping as StockMapping;
    const col = (x: unknown) => (typeof x === "number" && x >= 0 && x < 40 ? x : null);
    const mapping: StockMapping = { header: typeof m?.header === "number" ? m.header : -1, name: col(m?.name), qty: col(m?.qty), price: col(m?.price), value: col(m?.value), cat: col(m?.cat) };
    if (mapping.value == null && (mapping.qty == null || mapping.price == null)) return json({ error: "Velg kolonnen for verdi, eller både antall og pris." }, 400);
    const r = stockFromRows(rows, mapping);
    if (!r.lines) return json({ error: "Fant ingen varer med verdi i filen med de valgte kolonnene." }, 400);
    entry = { ...base, source: "fil", value: r.value, mat: r.mat, drikke: r.drikke, lines: r.lines, fileName: String(b.fileName ?? "").slice(0, 120) || undefined };
  } else if (b?.source === "manuell") {
    const value = num(b.value);
    if (value == null || value < 0) return json({ error: "Skriv inn varelagerets verdi i kroner." }, 400);
    entry = { ...base, source: "manuell", value, mat: num(b.mat), drikke: num(b.drikke) };
  } else if (b?.source === "restoq") {
    const countId = String(b.countId ?? "");
    if (!ID_RE.test(countId)) return json({ error: "Velg en varetelling." }, 400);
    const c = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'counts' AND id = $2", [u.org_id, countId])).rows[0]?.data as { status?: string; date?: string; signed?: { actualValue?: number } } | undefined;
    if (!c || c.status !== "fullført") return json({ error: "Fant ikke en fullført varetelling." }, 400);
    // Signert verdi fra tellingen brukes når den finnes; ellers verdien appen regnet ut (antall × pris)
    const value = typeof c.signed?.actualValue === "number" ? Math.round(c.signed.actualValue * 100) / 100 : num(b.value);
    if (value == null) return json({ error: "Tellingen har ingen verdi." }, 400);
    entry = { ...base, date: DATE.test(String(c.date ?? "")) ? c.date! : base.date, source: "restoq", value, mat: num(b.mat), drikke: num(b.drikke), countId, lines: typeof b.lines === "number" ? b.lines : undefined };
  } else return json({ error: "Ukjent kilde." }, 400);

  const stock = doc.stock ?? { opening: null, periods: {} };
  if (period === "opening") stock.opening = entry; else stock.periods = { ...stock.periods, [period]: entry };
  doc.stock = stock;
  if (doc.explanation) doc.stale = true; // forklaringen ble laget uten dette varelageret
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, "la inn varelager i resultatregnskap", `${doc.name} · ${period === "opening" ? "inngående" : per!.label} · ${Math.round(entry.value)} kr (${entry.source})`, u.org_id);
  return json(await withReportYoY(u.org_id!, id, doc));
}

export async function DELETE(req: Request, ctx: Ctx) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const b = await req.json().catch(() => null);
  const period = String(b?.period ?? "");
  if (!doc.stock) return json(await withReportYoY(u.org_id!, id, doc));
  if (period === "opening") doc.stock.opening = null; else { const p = { ...doc.stock.periods }; delete p[period]; doc.stock.periods = p; }
  if (doc.explanation) doc.stale = true;
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, "fjernet varelager i resultatregnskap", `${doc.name} · ${period}`, u.org_id);
  return json(await withReportYoY(u.org_id!, id, doc));
}
