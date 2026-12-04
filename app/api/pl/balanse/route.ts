import { json } from "@/lib/api-auth";
import { tripletexStatus } from "@/lib/tripletex";
import { plUser } from "@/lib/pl/store";
import { balanceFromTripletex } from "@/lib/pl/balance";

// Balansen fra Tripletex: ?per=ÅÅÅÅ-MM-DD (standard i dag) og 31.12. året før. Hentes direkte, lagres ikke.
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const tt = await tripletexStatus(u.org_id!).catch(() => null);
  if (!tt?.connected) return json({ error: "Koble til Tripletex under Innstillinger for å hente balansen.", tripletex: false }, 400);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
  const per = new URL(req.url).searchParams.get("per") || today;
  try {
    return json(await balanceFromTripletex(u.org_id!, per > today ? today : per));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente balansen fra Tripletex." }, 502);
  }
}
