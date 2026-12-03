import { listPl, getPl } from "@/lib/pl/store";
import { resolveShare } from "@/lib/pl/share";
import { renderPlHtml } from "@/lib/pl/print-html";
import { noteFail, tooManyFails } from "@/lib/rate-limit";
import { clientIp } from "@/lib/session";

// Resultatregnskap (P/L) delt med en ansatt via e-post: bare lesetilgang, ingen innlogging, ingen tilgang til resten av Restoq.
// ?id=<regnskap> velger hvilket regnskap som vises; ellers det sist oppdaterte.
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
const page = (title: string, text: string, status = 200) => new Response(
  `<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:60px auto;padding:0 20px;color:#141A18"><h1 style="font-size:22px">${esc(title)}</h1><p>${esc(text)}</p><p style="color:#5D6965;font-size:13px">Restoq</p></body></html>`,
  { status, headers: HEADERS },
);

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const ip = await clientIp();
  if (tooManyFails(`pl-delt:${ip}`)) return page("For mange forsøk", "Prøv igjen om litt.", 429);
  const { token } = await ctx.params;
  const s = await resolveShare(token);
  if (!s) { noteFail(`pl-delt:${ip}`); return page("Lenken virker ikke", "Lenken er utløpt, stoppet eller feil. Be den som delte resultatregnskapet om å sende en ny.", 404); }
  const list = await listPl(s.orgId);
  if (!list.length) return page(`Resultatregnskap for ${s.orgName}`, "Det er ingen resultatregnskap å vise ennå.");
  const sp = new URL(req.url).searchParams;
  if (!sp.has("oppfolging")) sp.set("oppfolging", "0"); // administratorens oppfølgingsspørsmål vises bare hvis mottakeren slår dem på
  const want = sp.get("id");
  const id = want && list.some((x) => x.id === want) ? want : list[0].id;
  const doc = await getPl(s.orgId, id);
  if (!doc) return page("Fant ikke regnskapet", "Regnskapet er slettet.", 404);
  const pick = list.length > 1
    ? `<form method="get" style="margin:0"><select name="id" onchange="this.form.submit()" style="font-size:14px;padding:6px 8px;border-radius:8px;max-width:340px">${list.map((x) => `<option value="${esc(x.id)}" ${x.id === id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></form>`
    : "";
  const html = await renderPlHtml(doc, sp, { orgId: s.orgId, orgName: s.orgName, madeBy: s.sharedBy, base: `/pl-delt/${token}`, keep: { id }, extraTools: pick, shared: true });
  return new Response(html, { headers: HEADERS });
}
