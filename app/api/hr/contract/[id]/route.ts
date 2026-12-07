import { json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { dataUrlBuffer } from "@/lib/brand";
import { contractDocx, contractHtml, validate, type Lang, type Logo } from "@/lib/hr/contract";
import { getEmployee, getSettings, hrUser, putEmployee } from "@/lib/hr/store";
import { DOCX_MIME, saveHrFile } from "@/lib/files";

/** Arbeidsavtale for en ansatt: ?format=html (utskrift/PDF) | docx | check (bare kontroll), &lang=nb|en|both, &preview=1 (forhåndsvisning, registreres ikke) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, false, ["kontrakt"]);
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
  const logo = await loadLogo(u.org_id!);
  if (format === "docx") {
    const buf = await contractDocx(e, s, lang, logo);
    return new Response(new Uint8Array(buf), { headers: { ...head, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": `attachment; filename="${fname.replace(/[^\x20-\x7e]/g, "_")}.docx"; filename*=UTF-8''${encodeURIComponent(fname)}.docx` } });
  }
  return new Response(contractHtml(e, s, lang, logo), { headers: { ...head, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" } });
}

/** Kundens logo (whitelabel-profilen) som PNG – øverst i avtalen, som i malen. Ingen logo = ingen feil. */
async function loadLogo(orgId: number | string): Promise<Logo> {
  try {
    const brand = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'brand'", [orgId])).rows[0]?.data as { logo?: string | null } | undefined;
    const src = brand?.logo;
    if (typeof src !== "string") return null;
    let raw: Buffer | null = null;
    if (src.startsWith("data:image/")) raw = dataUrlBuffer(src);
    else if (/^\/[\w./-]+$/.test(src) && !src.includes("..")) raw = await readFile(path.join(process.cwd(), "public", src));
    if (!raw) return null;
    const png = await sharp(raw, { density: 300 }).resize(600, 600, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const m = await sharp(png).metadata();
    if (!m.width || !m.height) return null;
    return { png, w: m.width, h: m.height, dataUrl: `data:image/png;base64,${png.toString("base64")}` };
  } catch { return null; }
}

/** Lager avtalen i Word og lagrer den på den ansatte i Restoq (Ansatte → ansattkortet → Arbeidsavtaler). Body: { lang } */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["kontrakt"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const b = (await req.json().catch(() => ({}))) as { lang?: unknown };
  const lang: Lang = b.lang === "en" ? "en" : b.lang === "both" ? "both" : "nb";
  const s = await getSettings(u.org_id!);
  const v = validate(e, s);
  if (v.errors.length) return json({ error: `Avtalen kan ikke lages ennå: ${v.errors.join(" ")}`, ...v }, 400);
  const buf = await contractDocx(e, s, lang, await loadLogo(u.org_id!));
  const safe = e.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\s+/g, " ") || "ansatt";
  const now = new Date().toISOString();
  const title = `${e.employment === "midlertidig" ? "Midlertidig arbeidsavtale" : "Arbeidsavtale"} ${now.slice(0, 10)}`;
  const f = await saveHrFile(u.org_id!, `${lang === "en" ? "Employment contract" : "Arbeidsavtale"} ${safe} ${now.slice(0, 10)}.docx`, DOCX_MIME, buf, u.id);
  const doc = { id: f.id, kind: "avtale" as const, name: f.name, mime: f.mime, size: f.size, at: now, by: u.email, lang, title };
  e.documents = [doc, ...(e.documents ?? [])].slice(0, 50);
  e.contract = { ...(e.contract ?? {}), generatedAt: e.contract?.generatedAt ?? now, lang };
  await putEmployee(u.org_id!, e, u.id);
  await audit(u.email, "lagret arbeidsavtale", `${e.name} (${lang})`, u.org_id);
  return json({ doc, employee: e });
}
