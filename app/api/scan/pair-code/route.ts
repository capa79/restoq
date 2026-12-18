import { apiUser, json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { publicOrigin } from "@/lib/origin";
import { qrSvg } from "@/lib/qr";
import { createPairing, PAIR_MINUTES } from "@/lib/scan/auth";

/**
 * POST /api/scan/pair-code – engangskode for å koble skanner-appen til brukeren som er logget inn.
 * Vises som QR-kode i Restoq og skannes i appen (eller skrives inn). Gyldig i 10 minutter, kan brukes én gang.
 */
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  const { code, expiresAt } = await createPairing(u.id, u.org_id!);
  const server = publicOrigin(req);
  // Adressen fungerer også om QR-koden skannes med vanlig kamera: siden forklarer hvordan appen hentes
  const url = `${server}/skann/koble?k=${code}`;
  await audit(u.email, "lagde kode for å koble skanner", "", u.org_id);
  return json({ code: code.replace(/^(.{4})(.{4})(.{2})$/, "$1-$2-$3"), url, server, qrSvg: qrSvg(url, 6, 4), expiresAt, minutes: PAIR_MINUTES });
}
