import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getEmployee, hrUser, putEmployee } from "@/lib/hr/store";
import { sanitizeEmployee } from "@/lib/hr/sanitize";

/** Ny eller endret ansatt ({employee}), eller flere nye fra Planday ({import: [{name, plandayId}]}) */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const body = (await req.json().catch(() => null)) as { employee?: { id?: string }; import?: { name?: string; plandayId?: number }[] } | null;
  if (!body) return json({ error: "Ugyldig forespørsel." }, 400);
  if (Array.isArray(body.import)) {
    const out = [];
    for (const x of body.import.slice(0, 200)) {
      const e = sanitizeEmployee({ name: x.name, plandayId: x.plandayId, employment: "fast" }, null, u.email);
      if (typeof e === "string") continue;
      await putEmployee(u.org_id!, e, u.id);
      out.push(e);
    }
    await audit(u.email, "hentet ansatte fra Planday", `${out.length} ansatte`, u.org_id);
    return json({ employees: out });
  }
  const id = typeof body.employee?.id === "string" ? body.employee.id : "";
  const prev = id ? await getEmployee(u.org_id!, id) : null;
  if (id && !prev) return json({ error: "Fant ikke den ansatte." }, 404);
  const e = sanitizeEmployee(body.employee, prev, u.email);
  if (typeof e === "string") return json({ error: e }, 400);
  await putEmployee(u.org_id!, e, u.id);
  await audit(u.email, prev ? "endret ansatt i personalregisteret" : "la til ansatt i personalregisteret", e.name, u.org_id);
  return json({ employee: e });
}
