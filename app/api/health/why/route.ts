import { apiUser, json } from "@/lib/api-auth";
import { bootInfo, restartSince } from "@/lib/runtime";

// Hvorfor stoppet det? Siste omstart etter ?since=<ISO-tid>, med kundens avbrutte jobber.
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const since = new URL(req.url).searchParams.get("since") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}T/.test(since)) return json({ error: "Ugyldig tidspunkt." }, 400);
  const [r, b] = await Promise.all([restartSince(since, u.org_id), bootInfo()]);
  return json({ restart: r, startedAt: b.startedAt, version: b.commit });
}
