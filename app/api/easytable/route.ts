import { audit } from "@/lib/db";
import { apiUser, canManage, json } from "@/lib/api-auth";
import { canUseEasytable, easytableEnabled } from "@/lib/modules";
import { connectEasytable, disconnectEasytable, easytableStatus, setEasytableSeats } from "@/lib/easytable";

// Easytable (bookingsystem): tilleggsmodul. Status kan leses av alle med tilgang til modulen; bare administrator kobler til og fra.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!(await canUseEasytable(u))) return json({ error: "Du har ikke tilgang til Easytable." }, 403);
  return json(await easytableStatus(u.org_id!));
}
export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan koble til Easytable." }, 403);
  if (!(await easytableEnabled(u.org_id!))) return json({ error: "Easytable er ikke slått på for dere." }, 403);
  const b = await req.json().catch(() => ({}));
  const placeToken = String(b.placeToken ?? "").trim();
  const apiKey = String(b.apiKey ?? "").trim();
  if (placeToken.length < 6) return json({ error: "Lim inn place token fra Easytable." }, 400);
  try {
    await connectEasytable(u.org_id!, placeToken, apiKey || undefined);
    await audit(u.email, "koblet til Easytable", "", u.org_id);
    return json(await easytableStatus(u.org_id!));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke koble til Easytable." }, 400);
  }
}
/** Antall plasser til lunsj og kveld, brukt til belegg på Booking (bare administrator) */
export async function PATCH(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan endre antall plasser." }, 403);
  const b = await req.json().catch(() => ({}));
  const num = (v: unknown) => (v === "" || v == null ? null : Number(v));
  try {
    await setEasytableSeats(u.org_id!, num(b.seatsLunch), num(b.seatsDinner));
    await audit(u.email, "endret antall plasser (Easytable)", "", u.org_id);
    return json(await easytableStatus(u.org_id!));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke lagre." }, 400);
  }
}
export async function DELETE(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan koble fra." }, 403);
  await disconnectEasytable(u.org_id!);
  await audit(u.email, "koblet fra Easytable", "", u.org_id);
  return json({ ok: true });
}
