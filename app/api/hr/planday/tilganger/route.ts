import { json } from "@/lib/api-auth";
import { withPlanday } from "@/lib/planday";
import { plandayConnected } from "@/lib/hr/check";
import { hrUser } from "@/lib/hr/store";

/** Hvilke tilganger tokenet Restoq bruker mot Planday faktisk har, og hvilke Personal trenger (leser bare). */
const NEED: [string, string][] = [
  ["shift:read", "vakter (Vaktplan og Kontroll)"], ["employee:read", "ansatte"], ["department:read", "avdelinger"],
  ["employeegroup:read", "ansattgrupper"], ["birthdate:read", "fødselsdato"], ["payrates:read", "timelønn"],
  ["employee:create", "opprette ansatte i Planday"], ["employee:update", "oppdatere ansatte i Planday"],
];
export async function GET(req: Request) {
  const u = await hrUser(req, false, ["admin"]);
  if (u instanceof Response) return u;
  if (!(await plandayConnected(u.org_id!))) return json({ connected: false });
  try {
    const scopes = await withPlanday(u.org_id!, async (api) => api.scopes);
    return json({ connected: true, known: scopes.length > 0, scopes, need: NEED.map(([s, what]) => ({ scope: s, what, ok: scopes.includes(s) })) });
  } catch (err) { return json({ connected: true, error: err instanceof Error ? err.message : String(err) }); }
}
