import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { checkCode, newRecovery } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";
import { noteFail, tooManyFails } from "@/lib/rate-limit";

/** Nye reservekoder (de gamle slutter å virke). Krever kode fra appen. */
export async function POST(req: Request) {
  const u = await mfaUser(req);
  if (u instanceof Response) return u;
  if (tooManyFails(`mfa:${u.id}`)) return json({ error: "For mange feil koder. Vent 15 minutter." }, 429);
  const b = (await req.json().catch(() => ({}))) as { code?: string };
  if ((await checkCode(u.id, String(b.code ?? ""))) !== "totp") { noteFail(`mfa:${u.id}`); return json({ error: "Feil kode fra appen." }, 400); }
  const codes = await newRecovery(u.id);
  await audit(u.email, "lagde nye reservekoder for tofaktor", "", u.org_id);
  return json({ ok: true, codes });
}
