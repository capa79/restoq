import { getCurrentUser } from "@/lib/session";
import { canUsePl, getPl } from "@/lib/pl/store";
import { renderPlHtml } from "@/lib/pl/print-html";

// Utskriftsvennlig side for resultatregnskapet (P/L) – skriv ut eller lagre som PDF fra nettleseren.
// Bare kundens administrator. ?k=1000, ?kontoer=0/1, ?kommentarer=0/1, ?oppfolging=0/1, ?skriv=1 åpner utskriftsdialogen.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u || u.must_change_password || !(await canUsePl(u))) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return new Response("Not found", { status: 404 });
  const doc = await getPl(u.org_id!, id);
  if (!doc) return new Response("Not found", { status: 404 });
  const html = await renderPlHtml(doc, new URL(req.url).searchParams, { orgId: u.org_id!, orgName: u.org_name || "", madeBy: u.name || u.email, base: "" });
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
