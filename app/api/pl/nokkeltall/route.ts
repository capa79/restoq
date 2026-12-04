import { json } from "@/lib/api-auth";
import { tripletexStatus } from "@/lib/tripletex";
import { plUser } from "@/lib/pl/store";
import { cachedKeyFigures, plAccounts } from "@/lib/pl/keyfigures";

// Nøkkeltall som på Proff (fjoråret og hittil i år) fra Tripletex. ?ny=1 henter på nytt.
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const tt = await tripletexStatus(u.org_id!).catch(() => null);
  if (!tt?.connected) return json({ error: "Koble til Tripletex for å se nøkkeltallene.", tripletex: false }, 400);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
  const sp = new URL(req.url).searchParams;
  // Feilsøking (bare administrator): kontoene bak resultatet for et år, ?kontoer=2025
  const yr = sp.get("kontoer");
  if (yr && /^\d{4}$/.test(yr) && u.perms.admin) return json({ accounts: await plAccounts(u.org_id!, `${yr}-01-01`, `${yr}-12-31`) });
  try {
    return json(await cachedKeyFigures(u.org_id!, today, new URL(req.url).searchParams.get("ny") === "1"));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente nøkkeltallene fra Tripletex." }, 502);
  }
}
