import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { invoiceReaderEnabled } from "@/lib/invoice-reader";
import { plandayConnected, todayOslo, withFreshRegister } from "@/lib/hr/check";
import { tripletexStatus } from "@/lib/tripletex";
import { HR_TRIPLETEX } from "@/lib/hr/sync";
import { getSettings, hrAreas, hrUser, latestRun, listEmployees, putSettings, refreshEmployerFromBrreg } from "@/lib/hr/store";
import { sanitizeSettings } from "@/lib/hr/sanitize";
import { iduraEnabled } from "@/lib/idura";
import { hideLinks } from "@/lib/hr/signing";

// Personal (HR): alt modulen trenger ved oppstart. Bare kundens administrator (se lib/hr/store.ts).
export async function GET(req: Request) {
  const u = await hrUser(req);
  if (u instanceof Response) return u;
  const [settings, employees, latest, planday, ttx] = await Promise.all([getSettings(u.org_id!), listEmployees(u.org_id!), latestRun(u.org_id!), plandayConnected(u.org_id!), tripletexStatus(u.org_id!)]);
  return json({ settings, employees: employees.map((e) => hideLinks(e, u.email)), latest: withFreshRegister(latest, employees, settings, todayOslo()), planday, bankid: iduraEnabled(), tripletex: HR_TRIPLETEX && ttx.connected, tripletexEnv: ttx.env, ai: invoiceReaderEnabled(), today: todayOslo(), access: hrAreas(u) });
}

/** Lagre innstillinger ({settings}) eller hent arbeidsgiver på nytt fra Enhetsregisteret ({brreg: true}) */
export async function PUT(req: Request) {
  const u = await hrUser(req, true, ["admin"]);
  if (u instanceof Response) return u;
  const body = (await req.json().catch(() => null)) as { settings?: unknown; brreg?: boolean } | null;
  if (!body) return json({ error: "Ugyldig forespørsel." }, 400);
  const prev = await getSettings(u.org_id!);
  if (body.brreg) {
    const b = await refreshEmployerFromBrreg(prev.employer.orgnr);
    if (!b) return json({ error: "Fant ikke org.nr. i Enhetsregisteret." }, 404);
    return json({ employer: { ...prev.employer, ...b } });
  }
  const s = sanitizeSettings(body.settings, prev);
  await putSettings(u.org_id!, s, u.id);
  await audit(u.email, "endret personalinnstillinger", "", u.org_id);
  return json({ settings: s });
}
