import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { DOCX_MIME, saveHrFile } from "@/lib/files";
import { blocksDocx } from "@/lib/hr/contract";
import { loadLogo } from "@/lib/hr/logo";
import { getEmployee, getSettings, hrUser, putEmployee } from "@/lib/hr/store";
import { sundayBlocks } from "@/lib/hr/sunday";

/** Lager avtale om søndagsarbeid (aml. § 10-8 (4)) i Word og lagrer den på den ansatte. Body: { reason?, allmenngjort? }.
 *  Avtalen gjelder først når den er signert: last opp den signerte (dokumenter, type=sondag) eller kryss av i ansattkortet. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["kontroll", "ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const s = await getSettings(u.org_id!);
  if (!s.employer.name) return json({ error: "Fyll inn arbeidsgiver under Personal → Kontroll → Innstillinger først." }, 400);
  const b = (await req.json().catch(() => ({}))) as { reason?: unknown; allmenngjort?: unknown };
  const reason = typeof b.reason === "string" ? b.reason.replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, 600) : "";
  const { title, subtitle, blocks } = sundayBlocks(e, s, { reason, allmenngjort: b.allmenngjort === true });
  const buf = await blocksDocx(title, blocks, e, s, "nb", await loadLogo(u.org_id!), subtitle);
  const safe = e.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\s+/g, " ") || "ansatt";
  const now = new Date().toISOString();
  const f = await saveHrFile(u.org_id!, `Avtale søndagsarbeid ${safe} ${now.slice(0, 10)}.docx`, DOCX_MIME, buf, u.id);
  const doc = { id: f.id, kind: "sondag" as const, name: f.name, mime: f.mime, size: f.size, at: now, by: u.email, lang: "nb", title: `Avtale om søndagsarbeid ${now.slice(0, 10)}` };
  e.documents = [doc, ...(e.documents ?? [])].slice(0, 50);
  e.agreements = { ...(e.agreements ?? {}), sundayDraftAt: now };
  await putEmployee(u.org_id!, e, u.id);
  await audit(u.email, "laget avtale om søndagsarbeid", e.name, u.org_id);
  return json({ doc, employee: e });
}
