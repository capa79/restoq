import { apiUser, canManage, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { resetTotp } from "@/lib/mfa";
import { requirePassword } from "@/lib/reauth";

/** Kundens administrator nullstiller tofaktor for en bruker som har mistet telefonen. Brukeren setter det opp på nytt. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan nullstille tofaktor." }, 403);
  const id = Number((await ctx.params).id);
  const p = await db();
  const t = (await p.query("SELECT email FROM users WHERE id = $1 AND org_id = $2 AND role IN ('owner','staff') AND NOT is_root", [id, u.org_id])).rows[0];
  if (!t) return json({ error: "Fant ikke brukeren." }, 404);
  const b = (await req.json().catch(() => ({}))) as { password?: string };
  const denied = await requirePassword(u, b.password, `nullstilling av tofaktor for ${t.email}`);
  if (denied) return denied;
  await resetTotp(id);
  await audit(u.email, "nullstilte tofaktor", t.email, u.org_id);
  return json({ ok: true });
}
