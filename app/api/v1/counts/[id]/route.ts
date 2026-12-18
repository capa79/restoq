import { getDoc } from "@/lib/invoices";
import { countSummary } from "@/lib/stock";
import { v1auth, v1json } from "@/lib/v1";

/** GET /api/v1/counts/{id} – én telling med alle linjer (signaturbildet utelates). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const k = await v1auth(req);
  if (k instanceof Response) return k;
  const c = await getDoc<Parameters<typeof countSummary>[0]>(k.orgId, "counts", (await ctx.params).id);
  if (!c) return v1json({ error: "not_found", message: "Fant ikke tellingen." }, 404);
  return v1json(countSummary(c, true));
}
