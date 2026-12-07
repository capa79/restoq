import { json } from "@/lib/api-auth";
import { plandayConnected, plandayPeople } from "@/lib/hr/check";
import { hrUser } from "@/lib/hr/store";

/** Ansatte med vakter i Planday de siste åtte ukene (til kobling og import) */
export async function GET(req: Request) {
  const u = await hrUser(req, false, ["ansatte"]);
  if (u instanceof Response) return u;
  if (!(await plandayConnected(u.org_id!))) return json({ error: "Planday er ikke koblet til." }, 400);
  try { return json({ people: await plandayPeople(u.org_id!) }); }
  catch (e) { return json({ error: e instanceof Error ? e.message : "Kunne ikke hente fra Planday." }, 502); }
}
