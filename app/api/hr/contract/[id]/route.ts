import { json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { contractDocx, contractHtml, validate, type Lang } from "@/lib/hr/contract";
import { getEmployee, getSettings, hrUser, putEmployee } from "@/lib/hr/store";

/** Arbeidsavtale for en ansatt: ?format=html (utskrift/PDF) | docx | check (bare kontroll), &lang=nb|en|both, &preview=1 (forhåndsvisning, registreres ikke) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const q = new URL(req.url).searchParams;
  const format = q.get("format") ?? "html";
  const lang: Lang = q.get("lang") === "en" ? "en" : q.get("lang") === "both" ? "both" : "nb";
  const s = await getSettings(u.org_id!);
  const v = validate(e, s);
  if (format === "check") return json(v);
  if (v.errors.length) return json({ error: `Avtalen kan ikke lages ennå: ${v.errors.join(" ")}`, ...v }, 400);
  // Registrer at avtalen er laget (første gang, og språket) – ikke for forhåndsvisningen i appen
  if (!q.get("preview")) {
    e.contract = { ...(e.contract ?? {}), generatedAt: e.contract?.generatedAt ?? new Date().toISOString(), lang };
    await putEmployee(u.org_id!, e, u.id);
    await audit(u.email, "laget arbeidsavtale", `${e.name} (${format}, ${lang})`, u.org_id);
  }
  const safe = e.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\s+/g, " ") || "ansatt";
  const fname = `${lang === "en" ? "Employment contract" : "Arbeidsavtale"} ${safe}`;
  const head = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };
  if (format === "docx") {
    const buf = await contractDocx(e, s, lang);
    return new Response(new Uint8Array(buf), { headers: { ...head, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": `attachment; filename="${fname.replace(/[^\x20-\x7e]/g, "_")}.docx"; filename*=UTF-8''${encodeURIComponent(fname)}.docx` } });
  }
  const brand = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'brand'", [u.org_id])).rows[0]?.data as { head?: string } | undefined;
  return new Response(contractHtml(e, s, lang, { accent: brand?.head }), { headers: { ...head, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" } });
}
