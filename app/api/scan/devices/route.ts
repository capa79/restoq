import { apiUser, canManage, json } from "@/lib/api-auth";
import { db } from "@/lib/db";

/** GET /api/scan/devices – telefoner koblet til skanner-appen. Egne for alle, hele stedets for administrator. */
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const all = canManage(u);
  const { rows } = await (await db()).query(
    `SELECT d.id, d.name, d.created_at, d.last_used_at, u.name AS user_name, u.email, d.user_id
       FROM scan_devices d JOIN users u ON u.id = d.user_id
      WHERE d.org_id = $1 AND d.revoked_at IS NULL AND ($2 OR d.user_id = $3)
      ORDER BY d.last_used_at DESC NULLS LAST, d.created_at DESC`,
    [u.org_id, all, u.id]
  );
  return json({ devices: rows.map((r) => ({ id: Number(r.id), name: r.name, user: r.user_name || r.email, mine: Number(r.user_id) === u.id, createdAt: r.created_at, lastUsedAt: r.last_used_at })) });
}
