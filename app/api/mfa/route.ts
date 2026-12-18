import { json } from "@/lib/api-auth";
import { canUseHr } from "@/lib/hr/store";
import { hrMfaState, userTotp } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";

/** Status for tofaktor for den innloggede brukeren */
export async function GET(req: Request) {
  const u = await mfaUser(req, false);
  if (u instanceof Response) return u;
  const t = await userTotp(u.id);
  return json({ enabled: t.enabled, required: u.role !== "admin" && (await canUseHr(u)), state: hrMfaState(u), recoveryLeft: t.recovery.length });
}
