import { apiUser, canManage, json } from "@/lib/api-auth";
import { suggestForOrg } from "@/lib/catalog";

/** GET /api/catalog/suggest – forslag til strekkoder for egne varer som mangler strekkode, fra den felles EAN-databasen (administrator). */
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan legge inn strekkoder på varene." }, 403);
  return json({ suggestions: await suggestForOrg(u.org_id!) });
}
