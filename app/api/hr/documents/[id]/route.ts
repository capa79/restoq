import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { deleteHrFiles, readFile, saveHrFile } from "@/lib/files";
import { getEmployee, hrUser, putEmployee } from "@/lib/hr/store";

// Arbeidsavtaler lagret på den ansatte: last ned (GET ?file=), last opp signert avtale (POST, multipart), fjern (DELETE ?file=).
// Filene har id «hr-…» og kan bare leses her, med tilgang til Ansatte eller Kontraktsautomat.
const disp = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, false, ["ansatte", "kontrakt", "kontroll"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const fid = new URL(req.url).searchParams.get("file") ?? "";
  const e = await getEmployee(u.org_id!, id);
  const d = e?.documents?.find((x) => x.id === fid);
  if (!e || !d) return json({ error: "Fant ikke dokumentet." }, 404);
  const f = await readFile(u.org_id!, d.id, { hr: true });
  if (!f) return json({ error: "Fant ikke filen." }, 404);
  return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Content-Disposition": disp(d.name), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" } });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["ansatte", "kontrakt", "kontroll"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!(file instanceof File)) return json({ error: "Velg en fil." }, 400);
  const signedAt = String(fd?.get("signedAt") ?? "");
  const okDate = /^\d{4}-\d{2}-\d{2}$/.test(signedAt);
  // type=sondag: signert avtale om søndagsarbeid (aml. § 10-8 (4)) – gjelder fra signert dato
  const sunday = fd?.get("type") === "sondag";
  if (sunday && !okDate) return json({ error: "Fyll inn datoen avtalen ble signert." }, 400);
  try {
    const f = await saveHrFile(u.org_id!, file.name, file.type, Buffer.from(await file.arrayBuffer()), u.id);
    const now = new Date().toISOString();
    const doc = sunday
      ? { id: f.id, kind: "sondag-signert" as const, name: f.name, mime: f.mime, size: f.size, at: now, by: u.email, title: `Signert avtale om søndagsarbeid ${signedAt}` }
      : { id: f.id, kind: "signert" as const, name: f.name, mime: f.mime, size: f.size, at: now, by: u.email, title: `Signert arbeidsavtale${okDate ? ` ${signedAt}` : ""}` };
    e.documents = [doc, ...(e.documents ?? [])].slice(0, 50);
    if (sunday) e.agreements = { ...(e.agreements ?? {}), sunday: true, sundayFrom: signedAt };
    else if (okDate) e.contract = { ...(e.contract ?? {}), signedAt };
    await putEmployee(u.org_id!, e, u.id);
    await audit(u.email, sunday ? "lastet opp signert avtale om søndagsarbeid" : "lastet opp signert arbeidsavtale", e.name, u.org_id);
    return json({ doc, employee: e });
  } catch (err) { return json({ error: err instanceof Error ? err.message : "Kunne ikke lagre filen." }, 400); }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["ansatte"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const fid = new URL(req.url).searchParams.get("file") ?? "";
  const e = await getEmployee(u.org_id!, id);
  const d = e?.documents?.find((x) => x.id === fid);
  if (!e || !d) return json({ error: "Fant ikke dokumentet." }, 404);
  await deleteHrFiles(u.org_id!, [d.id]);
  e.documents = (e.documents ?? []).filter((x) => x.id !== d.id);
  await putEmployee(u.org_id!, e, u.id);
  await audit(u.email, "fjernet arbeidsavtale fra Restoq", `${e.name}: ${d.name}`, u.org_id);
  return json({ employee: e });
}
