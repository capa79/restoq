import { apiUser, json } from "@/lib/api-auth";
import { cleanOrder, orderFileName, orderPdf, orderXlsx } from "@/lib/order-doc";

// POST /api/bestilling/fil?format=pdf|xlsx – bestillingen som fil til nedlasting. Lagrer ingenting.
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const fmt = new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "pdf";
  const d = cleanOrder(await req.json().catch(() => null), { name: u.name, email: u.email, org: u.org_name });
  if (typeof d === "string") return json({ error: d }, 400);
  const buf = fmt === "xlsx" ? await orderXlsx(d) : await orderPdf(d);
  return new Response(new Uint8Array(buf), { headers: {
    "Content-Type": fmt === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf",
    "Content-Disposition": `attachment; filename="${encodeURIComponent(orderFileName(d, fmt))}"`, "Cache-Control": "no-store" } });
}
