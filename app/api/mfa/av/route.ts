import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { canUseHr } from "@/lib/hr/store";
import { checkCode, resetTotp } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";
import { noteFail, tooManyFails } from "@/lib/rate-limit";
import { requirePassword } from "@/lib/reauth";

/** Slår av tofaktor – ikke mulig for brukere med tilgang til Personal (der er det et krav) */
export async function POST(req: Request) {
  const u = await mfaUser(req);
  if (u instanceof Response) return u;
  if (await canUseHr(u)) return json({ error: "Tofaktor kreves fordi du har tilgang til Personal." }, 403);
  if (tooManyFails(`mfa:${u.id}`)) return json({ error: "For mange feil koder. Vent 15 minutter." }, 429);
  const b = (await req.json().catch(() => ({}))) as { password?: string; code?: string };
  const denied = await requirePassword(u, b.password, "å slå av tofaktor");
  if (denied) return denied;
  if (!(await checkCode(u.id, String(b.code ?? "")))) { noteFail(`mfa:${u.id}`); return json({ error: "Feil kode." }, 400); }
  await resetTotp(u.id);
  await audit(u.email, "slo av tofaktor", "", u.org_id);
  return json({ ok: true });
}
