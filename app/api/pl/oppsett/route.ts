import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getPlSettings, plUser, putPlSettings } from "@/lib/pl/store";

// Innstillinger for P/L-modulen: åpningsmåned (brukes når fjoråret ikke er et helt driftsår). Endres bare av administrator.
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  return json(await getPlSettings(u.org_id!));
}
export async function POST(req: Request) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  if (!u.perms.admin) return json({ error: "Bare administrator kan endre dette." }, 403);
  const b = await req.json().catch(() => null);
  const opened = b?.opened === null || b?.opened === "" ? null : String(b?.opened ?? "");
  if (opened !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(opened)) return json({ error: "Velg en gyldig måned." }, 400);
  const s = { ...(await getPlSettings(u.org_id!)), opened };
  await putPlSettings(u.org_id!, s, u.id);
  await audit(u.email, "endret åpningsmåned i P/L", opened ?? "automatisk", u.org_id);
  return json(s);
}
