import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { getEmployee, hrUser, listEmployees, putEmployee } from "@/lib/hr/store";
import { sanitizeEmployee } from "@/lib/hr/sanitize";
import { plandayMany } from "@/lib/hr/pull";

/** Ny eller endret ansatt ({employee}), eller flere nye fra Planday ({import: [{name, plandayId}]}) */
export async function POST(req: Request) {
  const u = await hrUser(req, true, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const body = (await req.json().catch(() => null)) as { employee?: { id?: string }; import?: { name?: string; plandayId?: number }[] } | null;
  if (!body) return json({ error: "Ugyldig forespørsel." }, 400);
  if (Array.isArray(body.import)) {
    const out = [];
    // Hopp over dem som allerede er koblet til samme Planday-ansatt (ingen dubletter i registeret)
    const linked = new Set((await listEmployees(u.org_id!)).map((e) => Number(e.plandayId)).filter(Boolean));
    const list = body.import.slice(0, 200).filter((x) => !linked.has(Number(x.plandayId)));
    // Fyll ansattkortet med opplysningene fra Planday (navn, e-post, mobil, adresse, fødselsdato, startdato, stilling) – bare lesing i Planday
    const pd = await plandayMany(u.org_id!, list.map((x) => Number(x.plandayId)).filter((n) => Number.isInteger(n) && n > 0)).catch(() => new Map());
    for (const x of list) {
      const v = pd.get(Number(x.plandayId));
      const extra: Record<string, unknown> = v && !("error" in v) ? Object.fromEntries(Object.entries(v).filter(([, val]) => val)) : {};
      if (extra.pay && typeof extra.pay === "object") { const p = extra.pay as { payType: string; pay: number }; extra.payType = p.payType; extra.pay = p.pay; }
      const e = sanitizeEmployee({ name: x.name, ...extra, plandayId: x.plandayId, employment: "fast" }, null, u.email);
      if (typeof e === "string") continue;
      await putEmployee(u.org_id!, e, u.id);
      out.push(e);
    }
    await audit(u.email, "hentet ansatte fra Planday", `${out.length} ansatte (med opplysninger fra Planday)`, u.org_id);
    return json({ employees: out });
  }
  const id = typeof body.employee?.id === "string" ? body.employee.id : "";
  const prev = id ? await getEmployee(u.org_id!, id) : null;
  if (id && !prev) return json({ error: "Fant ikke den ansatte." }, 404);
  let e;
  try { e = sanitizeEmployee(body.employee, prev, u.email); }
  catch (err) { return json({ error: err instanceof Error ? err.message : "Ugyldige opplysninger." }, 400); }
  if (typeof e === "string") return json({ error: e }, 400);
  await putEmployee(u.org_id!, e, u.id);
  await audit(u.email, prev ? "endret ansatt i personalregisteret" : "la til ansatt i personalregisteret", e.name, u.org_id);
  return json({ employee: e });
}
