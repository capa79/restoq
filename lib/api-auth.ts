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
  const denied = permissionDenied(u, req);
  if (denied) return json({ error: denied }, 403);
  return u;
}
/**
 * Tilgangstabellen (lib/perms.ts) håndheves her for alle API-kall:
 *  - Administrator: alt (egne sjekker med canManage for brukere, oppsett osv.).
 *  - P/L og Bookings: egne API-er, bare med den tilgangen.
 *  - Alt annet er Restoq: krever Restoq «Se», og «Registrere» for å endre noe.
 */
function permissionDenied(u: CurrentUser, req: Request): string | null {
  const path = new URL(req.url).pathname;
  const p = u.perms;
  if (p.admin) return null;
  if (path === "/api/weather" && req.method === "GET") return null; // værvarsel – ikke følsomt
  if (path === "/api/lang" || path.startsWith("/api/i18n/") || path.startsWith("/api/health") || path === "/api/feedback") return null;
  if (path === "/api/pl" || path.startsWith("/api/pl/")) return p.pl && req.method === "GET" ? null : "Du har ikke tilgang til resultatregnskapet (P/L).";
  if (path === "/api/easytable" || path.startsWith("/api/easytable/")) return p.bookings ? null : "Du har ikke tilgang til Bookings.";
  // Restoq-innsikt bygger på omsetningstall: samme tilgang som kassetallene, og krever Restoq-tilgang (lagerdataene)
  if (path === "/api/insights") return p.pl && p.restoq !== "none" ? null : "Ingen tilgang til innsikt.";
  if (path === "/api/katria") return p.pl && req.method === "GET" ? null : "Ingen tilgang til kassetallene.";
  if (path === "/api/hvelv" || path.startsWith("/api/hvelv/")) return "Bare administrator har tilgang til hvelvet.";
  // Personal (lønn, sykefravær, kontrakter): Kontroll, Ansatte og Kontraktsautomat gis hver for seg; hvilken side hvert API hører til sjekkes i lib/hr/store.ts (hrUser)
  if (path === "/api/hr" || path.startsWith("/api/hr/")) return p.hrCheck || p.hrEmployees || p.hrContract ? null : "Du har ikke tilgang til Personal.";
  // Timer per dag (sum, uten navn) til grafen på Oversikt: samme tilgang som omsetningstallene, eller Personal
  if (path === "/api/planday/stemplet") return (p.pl || p.staff) && req.method === "GET" ? null : "Ingen tilgang til timetallene.";
  if (path === "/api/planday/timer") return (p.pl || p.staff) && req.method === "GET" ? null : "Ingen tilgang til timetallene.";
  // Dagsnotater forklarer omsetningen: samme tilgang som omsetningstallene (Økonomi)
  if (path === "/api/notater") return p.pl ? null : "Ingen tilgang til dagsnotatene.";
  // Benchmark bygger på eget resultatregnskap
  if (path === "/api/benchmark") return p.pl && req.method === "GET" ? null : "Ingen tilgang til benchmark.";
  if (path === "/api/planday/skift") return p.staff && req.method === "GET" ? null : "Du har ikke tilgang til Personal.";
  // Appen henter alt med GET /api/data; uten Restoq-tilgang får brukeren bare status for egne moduler (se app/api/data)
  if (path === "/api/data" && req.method === "GET") return p.restoq !== "none" || p.bookings || p.pl || p.staff || p.hrCheck || p.hrEmployees || p.hrContract ? null : "Du har ikke tilgang til Restoq.";
  if (p.restoq === "none") return "Du har ikke tilgang til Restoq.";
  if (req.method !== "GET" && req.method !== "HEAD" && p.restoq !== "write") return "Du har bare lesetilgang i Restoq.";
  return null;
}
export const canManage = (u: CurrentUser) => u.role === "owner" || u.role === "admin";
