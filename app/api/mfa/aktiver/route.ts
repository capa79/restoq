import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { finishSetup, markSessionMfa } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";
import { noteFail, tooManyFails } from "@/lib/rate-limit";

/** Fullfører oppsettet med første kode fra appen. Gir reservekodene (vises bare nå). */
export async function POST(req: Request) {
  const u = await mfaUser(req);
  if (u instanceof Response) return u;
  if (tooManyFails(`mfa:${u.id}`)) return json({ error: "For mange feil koder. Vent 15 minutter." }, 429);
  const b = (await req.json().catch(() => ({}))) as { code?: string };
  const codes = await finishSetup(u.id, String(b.code ?? ""));
  if (!codes) { noteFail(`mfa:${u.id}`); return json({ error: "Feil kode. Sjekk at klokken på telefonen stemmer, og prøv igjen." }, 400); }
  await markSessionMfa();
  await audit(u.email, "slo på tofaktor", "", u.org_id);
  return json({ ok: true, codes });
}
