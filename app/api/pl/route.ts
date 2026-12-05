import { json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";
import { tripletexStatus } from "@/lib/tripletex";
import { computeStatement, type Statement } from "@/lib/pl/compute";
import { GROUPS, KPIS, TOTALS } from "@/lib/pl/groups";
import { explainStatement } from "@/lib/pl/explain";
import { extractStatement, PL_MAX_FILE, PL_MIME, plFileKind, type PlFileKind } from "@/lib/pl/extract";
import { listPl, newPlId, plUser, putPl, restoqContext, savePlFile, withReportYoY, type PlDoc } from "@/lib/pl/store";
import { statementFromTripletex } from "@/lib/pl/tripletex";

export const maxDuration = 600;
const DAILY_LIMIT = 10; // innlesinger per kunde per døgn
const ACTION = "leste inn resultatregnskap";

// P/L-modulen: liste over innleste resultatregnskap (bare kundens administrator)
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const tt = await tripletexStatus(u.org_id!).catch(() => null);
  return json({ items: await listPl(u.org_id!), ai: invoiceReaderEnabled(), tripletex: !!tt?.connected, meta: { groups: GROUPS, totals: TOTALS, kpis: KPIS } });
}

// Les inn et resultatregnskap fra fil (multipart «file») eller fra Tripletex (JSON { tripletex: { from: "ÅÅÅÅ-MM", to: "ÅÅÅÅ-MM" } })
export async function POST(req: Request) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = $2 AND created_at > now() - interval '24 hours'", [u.org_id, ACTION])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} innlesinger per døgn er nådd. Prøv igjen i morgen.` }, 429);
  const lang = await getUiLang();
  let statement: Statement; let source: PlDoc["source"]; let name: string; let savedFile: string | null = null;
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      if (!invoiceReaderEnabled()) return json({ error: "AI-lesing er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
      const fd = await req.formData().catch(() => null);
      const f = fd?.get("file");
      if (!f || typeof f === "string") return json({ error: "Ingen fil." }, 400);
      if (f.size > PL_MAX_FILE) return json({ error: "Filen er større enn 10 MB." }, 413);
      const buf = Buffer.from(await f.arrayBuffer());
      if (!buf.length) return json({ error: "Filen er tom." }, 400);
      const kind = plFileKind(buf, f.name);
      if (!["pdf", "sheet", "csv"].includes(kind)) return json({ error: kind }, 400);
      const saved = await savePlFile(u.org_id!, f.name, PL_MIME[kind as PlFileKind], buf, u.id);
      savedFile = saved.id;
      statement = await withJob(u.org_id, `Resultatregnskap ${f.name}`, buf.length, () => extractStatement(kind as PlFileKind, buf, f.name));
      source = { type: "fil", fileId: saved.id, fileName: saved.name };
      name = String(fd?.get("name") ?? "").trim().slice(0, 80) || f.name.replace(/\.[a-z0-9]+$/i, "");
    } else {
      const b = await req.json().catch(() => null);
      const from = String(b?.tripletex?.from ?? ""), to = String(b?.tripletex?.to ?? "");
      const tt = await tripletexStatus(u.org_id!).catch(() => null);
      if (!tt?.connected) return json({ error: "Tripletex er ikke koblet til. Koble til under Innstillinger → Regnskap." }, 400);
      statement = await withJob(u.org_id, `Resultatregnskap fra Tripletex ${from}–${to}`, null, () => statementFromTripletex(u.org_id!, from, to, u.org_name ?? ""));
      source = { type: "tripletex", from, to };
      name = String(b?.name ?? "").trim().slice(0, 80) || `Tripletex ${statement.periods[0].label} – ${statement.periods[statement.periods.length - 1].label}`;
    }
  } catch (e) {
    // Originalfilen beholdes bare når regnskapet faktisk ble lest
    if (savedFile) await p.query("DELETE FROM files WHERE org_id = $1 AND id = $2", [u.org_id, savedFile]).catch(() => {});
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    return json({ error: e instanceof Error ? e.message : "Kunne ikke lese regnskapet." }, 502);
  }
  const calc = computeStatement(statement);
  const doc: PlDoc = { at: new Date().toISOString(), by: u.email, name, source, statement, calc, explanation: null, explainedAt: null, stale: false, qa: [] };
  let explainError: string | null = null;
  if (invoiceReaderEnabled()) {
    try {
      doc.explanation = await withJob(u.org_id, `Forklaring av resultatregnskap (${statement.lines.length} linjer)`, null, async () => explainStatement(statement, calc, await restoqContext(u.org_id!, statement), lang));
      doc.explainedAt = new Date().toISOString(); doc.explanationLang = lang;
    } catch (e) {
      explainError = e instanceof AiCreditError ? e.message : e instanceof Error ? e.message : "Forklaringen feilet.";
    }
  }
  const id = newPlId();
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, ACTION, `${name} · ${statement.periods.length} perioder · ${statement.lines.length} linjer`, u.org_id);
  return json({ ...await withReportYoY(u.org_id!, id, doc), explainError });
}
