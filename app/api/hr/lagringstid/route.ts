import { json } from "@/lib/api-auth";
import { hrUser } from "@/lib/hr/store";
import { retentionPreview, runRetention } from "@/lib/hr/retention";

// Lagringstid for personalregisteret (GDPR art. 5 nr. 1 e). Bare kundens administrator.
export async function GET(req: Request) {
  const u = await hrUser(req, false, ["admin"]);
  if (u instanceof Response) return u;
  return json(await retentionPreview(u.org_id!));
}

/** Sletter det som har passert lagringstiden nå. Kan ikke angres – klienten ber om bekreftelse først. */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["admin"]);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as { confirm?: boolean };
  if (b.confirm !== true) return json({ error: "Bekreft slettingen." }, 400);
  return json({ ok: true, ...(await runRetention(u.org_id!, { email: u.email, userId: u.id })) });
}
