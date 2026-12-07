import { json } from "@/lib/api-auth";
import { plandayMany } from "@/lib/hr/pull";
import { hrUser, listEmployees } from "@/lib/hr/store";

/** «Oppdater ansattkort fra Planday»: opplysningene i Planday for alle ansatte som er koblet til Planday (leser bare). */
export async function GET(req: Request) {
  const u = await hrUser(req, false, ["ansatte"]);
  if (u instanceof Response) return u;
  const emps = (await listEmployees(u.org_id!)).filter((e) => e.plandayId && e.status !== "sluttet");
  try {
    const m = await plandayMany(u.org_id!, emps.map((e) => Number(e.plandayId)));
    return json({ employees: emps.map((e) => ({ id: e.id, plandayId: e.plandayId, ...(m.get(Number(e.plandayId)) && "error" in m.get(Number(e.plandayId))! ? { error: (m.get(Number(e.plandayId)) as { error: string }).error } : { values: m.get(Number(e.plandayId)) ?? null }) })) });
  } catch (err) { return json({ error: err instanceof Error ? err.message : "Kunne ikke hente fra Planday." }, 502); }
}
