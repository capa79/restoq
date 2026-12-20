import { audit } from "@/lib/db";
import { json } from "@/lib/api-auth";
import { clientIp, createSession } from "@/lib/session";
import { noteFail, tooManyFails } from "@/lib/rate-limit";
import { LETME_PAGES, LetmeError, provisionLetme, verifyLetmeToken } from "@/lib/letme";

// LetME Dispo: innlogging med signert nøkkel fra LetME (se lib/letme.ts). Kalles av /embed/letme i rammen.
// Svarer { ok, view } og setter en innebygd økt (cookie), eller { error, code }.
export async function POST(req: Request) {
  const ip = await clientIp();
  if (tooManyFails(`ip:${ip}`)) return json({ error: "For mange forsøk. Prøv igjen om litt.", code: "rate" }, 429);
  let token = "";
  try { token = String(((await req.json()) as { token?: unknown })?.token ?? ""); } catch {}
  try {
    const t = await verifyLetmeToken(token);
    const r = await provisionLetme(t);
    await createSession(r.userId, false, "letme");
    await audit(`letme:${t.sub}`, "logget inn fra LetME", `${t.venue.name || t.venue.id} · ${t.user.role}${r.created.user ? " · ny bruker" : ""}`, r.orgId);
    return json({ ok: true, view: t.page ? LETME_PAGES[t.page] : "dispo", locale: t.locale });
  } catch (e) {
    noteFail(`ip:${ip}`);
    if (e instanceof LetmeError) {
      await audit("letme", "LetME-innlogging avvist", `${e.code}: ${e.message}`);
      return json({ error: e.message, code: e.code }, e.code === "disabled" ? 503 : 401);
    }
    console.error("LetME-innlogging feilet", e);
    return json({ error: "Innloggingen fra LetME feilet.", code: "server" }, 500);
  }
}
