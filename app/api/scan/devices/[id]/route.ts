import { apiUser, canManage, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";

/** DELETE /api/scan/devices/:id – koble fra en telefon. Egen telefon for alle, alle stedets for administrator. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "Ugyldig enhet." }, 400);
  const r = (await (await db()).query(
    "UPDATE scan_devices SET revoked_at = now() WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL AND ($3 OR user_id = $4) RETURNING name",
    [id, u.org_id, canManage(u), u.id]
  )).rows[0];
  if (!r) return json({ error: "Fant ikke telefonen." }, 404);
  await audit(u.email, "koblet fra skanner", r.name, u.org_id);
  return json({ ok: true });
}
