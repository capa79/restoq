import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { requirePassword } from "@/lib/reauth";
import { deleteHrFiles } from "@/lib/files";
import { deleteEmployee, getEmployee, hrUser } from "@/lib/hr/store";

/** Sletter en ansatt fra registeret for godt (krever passord). Vanligvis settes status «sluttet» i stedet. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["ansatte"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const denied = await requirePassword(u, body.password, `slette ${e.name} fra personalregisteret`);
  if (denied) return denied;
  await deleteEmployee(u.org_id!, id);
  await deleteHrFiles(u.org_id!, (e.documents ?? []).map((x) => x.id)); // lagrede arbeidsavtaler slettes sammen med den ansatte
  await audit(u.email, "slettet ansatt fra personalregisteret", e.name, u.org_id);
  return json({ ok: true });
}
