import { audit, db } from "@/lib/db";
import { scanAuth, sjson } from "@/lib/scan/auth";

/** DELETE /api/scan/expiry/:id – partiet er brukt opp eller kastet; datoen gjelder ikke lenger. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  const id = (await ctx.params).id;
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return sjson({ error: "invalid", message: "Ugyldig id." }, 400);
  const r = (await (await db()).query(
    `UPDATE docs SET data = data || jsonb_build_object('done', true, 'doneTs', $3::bigint, 'doneBy', $4::text), updated_by = $5, updated_at = now()
      WHERE org_id = $1 AND col = 'expiry' AND id = $2 RETURNING data`,
    [u.orgId, id, Date.now(), u.name, u.id]
  )).rows[0];
  if (!r) return sjson({ error: "not_found", message: "Fant ikke registreringen." }, 404);
  await audit(u.label, "merket utløpsdato som brukt opp", `${r.data.itemId}: ${r.data.exp}`, u.orgId);
  return sjson({ ok: true });
}
