import { audit, db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { noteFail, tooManyFails } from "@/lib/rate-limit";
import { redeemPairing, sjson } from "@/lib/scan/auth";

/**
 * POST /api/scan/pair – skanner-appen bytter engangskoden fra QR-koden mot et enhetstoken.
 * Body: { code, deviceName? }. Svar: { token, user, org, brand }. Tokenet sendes som Authorization: Bearer rs_… i alle andre kall.
 */
export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "ukjent").trim();
  const key = "ip:scanpair:" + ip;
  if (tooManyFails(key)) return sjson({ error: "too_many", message: "For mange forsøk. Vent 15 minutter og prøv igjen." }, 429);
  const b = await req.json().catch(() => null);
  const r = b && typeof b === "object" ? await redeemPairing(String(b.code ?? ""), String(b.deviceName ?? "")) : null;
  if (!r) {
    noteFail(key);
    return sjson({ error: "invalid_code", message: "Koden er feil eller utløpt. Lag en ny QR-kode i Restoq (gyldig i 10 minutter)." }, 400);
  }
  const p = await db();
  const row = (await p.query("SELECT u.name, u.email, o.name AS org FROM users u, orgs o WHERE u.id = $1 AND o.id = $2", [r.userId, r.orgId])).rows[0];
  await audit(row?.email ?? null, "koblet til skanner", r.name, r.orgId);
  return sjson({ token: r.token, deviceId: r.deviceId, user: { name: row?.name || row?.email, email: row?.email }, org: { id: r.orgId, name: row?.org ?? "" }, brand: await getBrand(r.orgId) }, 201);
}
