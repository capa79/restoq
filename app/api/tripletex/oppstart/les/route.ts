import { apiUser, canManage, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { saveFile } from "@/lib/files";
import { AiCreditError, invoiceReaderEnabled, readInvoice } from "@/lib/invoice-reader";
import { onboardingDocument } from "@/lib/ttx-onboard";
import { jobSize, withJob } from "@/lib/runtime";

const DAILY_LIMIT = 150; // samme grense som for opplastede fakturaer

// Kom i gang: henter én faktura fra Tripletex, lagrer dokumentet i Restoq og leser det med Claude.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan hente fra regnskap." }, 403);
  if (!invoiceReaderEnabled()) return json({ error: "Automatisk lesing er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
  const b = await req.json().catch(() => ({}));
  const kind = b?.kind === "doc" ? "doc" : b?.kind === "si" ? "si" : null;
  const id = Number(b?.id);
  if (!kind || !Number.isSafeInteger(id) || id <= 0) return json({ error: "Ugyldig faktura." }, 400);
  const p = await db();
  const used = Number((await p.query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = 'leste faktura med Claude' AND created_at > now() - interval '24 hours'", [u.org_id])).rows[0].n);
  if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} automatiske lesinger per døgn er nådd. Fortsett i morgen, eller velg færre leverandører.` }, 429);
  const what = `Tripletex-faktura ${kind}:${id}`;
  try {
    return await withJob(u.org_id, what, null, async () => {
      const f = await onboardingDocument(u.org_id!, kind, id);
      await jobSize(what, f.data.length);
      const saved = await saveFile(u.org_id!, f.name, f.mime, f.data, u.id);
      const inv = await readInvoice({ ...f, mime: saved.mime });
      await audit(u.email, "leste faktura med Claude", `Tripletex ${kind} ${id} · ${inv.lines.length} linjer`, u.org_id);
      return json({ invoice: inv, fileId: saved.id });
    });
  } catch (e) {
    if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
    console.error("oppstart/les", kind, id, e);
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente eller lese fakturaen." }, 502);
  }
}
