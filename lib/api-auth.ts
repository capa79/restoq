import { NextResponse } from "next/server";
import { getCurrentUser, sameOrigin, type CurrentUser } from "./session";

export const COLLECTIONS = ["waste", "orders", "counts", "config", "invoices", "slips", "adjust", "audits"] as const;
/** Samlinger appen kan skrive direkte i. Fakturaer og pakksedler endres via egne API-er (matching, godkjenning). Manuelle bestandsendringer (adjust) krever passord via /api/stock-adjust. */
export const CLIENT_WRITABLE = ["waste", "orders", "counts", "config", "audits"];
export type Col = (typeof COLLECTIONS)[number];
export const isCol = (c: string): c is Col => (COLLECTIONS as readonly string[]).includes(c);
export const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

export const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Innlogget bruker som jobber i en kunde. Endringer krever samme opphav. */
export async function apiUser(req: Request, write = false): Promise<CurrentUser | NextResponse> {
  if (write && !(await sameOrigin(req))) return json({ error: "Ugyldig opphav." }, 403);
  const u = await getCurrentUser();
  if (!u) return json({ error: "Du er logget ut. Logg inn på nytt." }, 401);
  if (u.must_change_password) return json({ error: "Velg eget passord først." }, 403);
  if (!u.org_id) return json({ error: "Ingen kunde er valgt." }, 400);
  if (u.access === "pl" && !plOnlyAllowed(req)) return json({ error: "Du har bare tilgang til resultatregnskapet (P/L)." }, 403);
  if (u.access === "telling" && !countOnlyAllowed(req)) return json({ error: "Du har bare tilgang til varetellingen." }, 403);
  return u;
}
/** Brukere med bare P/L-tilgang kan lese P/L (og velge språk) – alt annet avvises her, uansett hvilket API som kalles. */
function plOnlyAllowed(req: Request) {
  const path = new URL(req.url).pathname;
  if (path === "/api/lang" || path.startsWith("/api/i18n/")) return true;
  return req.method === "GET" && (path === "/api/pl" || path.startsWith("/api/pl/"));
}
/** Brukere med bare varetelling (Stock Count): lese data, lagre tellinger, importere telleliste og ta varer ut av / inn i sortimentet. */
function countOnlyAllowed(req: Request) {
  const path = new URL(req.url).pathname;
  if (path === "/api/lang" || path.startsWith("/api/i18n/") || path.startsWith("/api/health") || path === "/api/feedback") return true;
  if (req.method === "GET" && path === "/api/data") return true;
  if ((req.method === "PUT" || req.method === "DELETE") && path.startsWith("/api/data/counts/")) return true;
  if (req.method === "POST" && (path === "/api/items/sortiment" || path === "/api/import/sheet")) return true;
  return false;
}
export const canManage = (u: CurrentUser) => u.role === "owner" || u.role === "admin";
