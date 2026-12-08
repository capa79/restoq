import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { checkCode, markSessionMfa } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";
import { clearFails, noteFail, tooManyFails } from "@/lib/rate-limit";

/** Bekrefter økten med kode (Personal ber om dette når bekreftelsen er eldre enn HR_MFA_HOURS) */
export async function POST(req: Request) {
  const u = await mfaUser(req);
  if (u instanceof Response) return u;
  if (tooManyFails(`mfa:${u.id}`)) return json({ error: "For mange feil koder. Vent 15 minutter." }, 429);
  const b = (await req.json().catch(() => ({}))) as { code?: string };
  const kind = await checkCode(u.id, String(b.code ?? ""));
  if (!kind) {
    noteFail(`mfa:${u.id}`);
    await audit(u.email, "feil tofaktorkode", "", u.org_id);
    return json({ error: "Feil kode. Prøv igjen." }, 400);
  }
  clearFails(`mfa:${u.id}`);
  await markSessionMfa();
  await audit(u.email, kind === "reserve" ? "bekreftet med reservekode" : "bekreftet med tofaktor", "", u.org_id);
  return json({ ok: true });
}
