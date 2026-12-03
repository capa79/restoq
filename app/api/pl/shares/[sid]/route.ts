import { json } from "@/lib/api-auth";
import { plUser } from "@/lib/pl/store";
import { listShares, revokeShare } from "@/lib/pl/share";

// Stopp en deling: lenken slutter å virke med en gang
export async function DELETE(req: Request, ctx: { params: Promise<{ sid: string }> }) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const id = Number((await ctx.params).sid);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "Ugyldig." }, 400);
  if (!(await revokeShare(u.org_id!, id, u.email))) return json({ error: "Fant ikke delingen." }, 404);
  return json({ shares: await listShares(u.org_id!) });
}
