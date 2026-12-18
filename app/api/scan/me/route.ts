import { getBrand } from "@/lib/brand";
import { audit, db } from "@/lib/db";
import { invoiceReaderEnabled } from "@/lib/invoice-reader";
import { scanAuth, sjson } from "@/lib/scan/auth";
import { osloToday, STORES, WASTE_REASONS } from "@/lib/stock";

/** GET /api/scan/me – hvem som er koblet til, stedet (logo og farger), tilganger og faste lister appen trenger. */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const b = await getBrand(u.orgId);
  return sjson({
    user: { id: u.id, name: u.name, email: u.email },
    org: { id: u.orgId, name: u.orgName },
    device: { id: u.deviceId, name: u.deviceName },
    brand: { head: b.head, accent: b.accent, logo: b.logo, name: b.name ?? u.orgName },
    canWrite: u.canWrite,
    canManage: u.canManage,
    features: { ocr: invoiceReaderEnabled() },
    today: osloToday(),
    storages: STORES,
    wasteReasons: WASTE_REASONS.map((r) => ({ reason: r.k, type: r.t })),
    tempMax: { kjol: 4, frys: -18 },
  });
}

/** DELETE /api/scan/me – logg ut: telefonen kobles fra (tokenet slutter å virke). */
export async function DELETE(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  await (await db()).query("UPDATE scan_devices SET revoked_at = now() WHERE id = $1", [u.deviceId]);
  await audit(u.email, "koblet fra skanner", u.deviceName, u.orgId);
  return sjson({ ok: true });
}
