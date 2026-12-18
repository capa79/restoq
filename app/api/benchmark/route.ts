import { apiUser, json } from "@/lib/api-auth";
import { getBenchmark } from "@/lib/benchmark";

// Benchmark mot restauranter med samme næringskode i samme kommune (Regnskapsregisteret). Regnes ut i bakgrunnen
// første gang og hver 14. dag; ?ny=1 (administrator) regner ut på nytt.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const force = new URL(req.url).searchParams.get("ny") === "1" && (u.role === "owner" || u.role === "admin" || u.perms.admin);
  return json(await getBenchmark(u.org_id!, force));
}
