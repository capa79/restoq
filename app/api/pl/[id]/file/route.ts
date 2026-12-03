import { ID_RE, json } from "@/lib/api-auth";
import { readFile } from "@/lib/files";
import { getPl, plUser } from "@/lib/pl/store";

// Originalfilen for et innlest resultatregnskap (bare kundens administrator)
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc?.source.fileId) return json({ error: "Fant ikke filen." }, 404);
  const f = await readFile(u.org_id!, doc.source.fileId, { pl: true });
  if (!f) return json({ error: "Fant ikke filen." }, 404);
  return new Response(new Uint8Array(f.data), {
    headers: { "Content-Type": f.mime, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" },
  });
}
