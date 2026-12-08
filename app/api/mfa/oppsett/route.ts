import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { beginSetup, userTotp } from "@/lib/mfa";
import { mfaUser } from "@/lib/mfa-api";
import { qrSvg } from "@/lib/qr";
import { requirePassword } from "@/lib/reauth";
import { otpauthUrl } from "@/lib/totp";

/** Starter oppsett av tofaktor. Krever passord, så en stjålet økt ikke kan koble til en annen telefon. */
export async function POST(req: Request) {
  const u = await mfaUser(req);
  if (u instanceof Response) return u;
  if ((await userTotp(u.id)).enabled) return json({ error: "Tofaktor er allerede slått på." }, 409);
  const b = (await req.json().catch(() => ({}))) as { password?: string };
  const denied = await requirePassword(u, b.password, "oppsett av tofaktor");
  if (denied) return denied;
  const secret = await beginSetup(u.id);
  const url = otpauthUrl(secret, u.email);
  await audit(u.email, "startet oppsett av tofaktor", "", u.org_id);
  return json({ secret: secret.replace(/(.{4})/g, "$1 ").trim(), url, qr: qrSvg(url) });
}
