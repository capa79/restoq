/**
 * Tilganger per bruker, satt av kundens administrator i en tabell (som kontotilganger i nettbanken):
 *  - Restoq: «none» | «read» (Se) | «write» (Se + Registrere: bestille, motta varer, telle, avskrive, pakksedler)
 *  - P/L: Se (resultatregnskapet, lesetilgang)
 *  - Staff: Se (planlagte vakter og arbeidstimer fra Planday)
 *  - Bookings: Se (Easytable)
 *  - Admin: kundens administrator (role = owner). Har alt, og er den eneste som endrer brukere, oppsett og beholdning manuelt.
 * Lagres som role (owner/staff) + users.modules (TEXT[]): «v2» (merke for ny modell), «restoq:read», «restoq:write», «pl», «staff», «easytable».
 */
export type RestoqLevel = "none" | "read" | "write";
export type Perms = { restoq: RestoqLevel; pl: boolean; staff: boolean; bookings: boolean; admin: boolean };

export function permsOf(role: string, modules: string[] | null | undefined): Perms {
  if (role === "owner" || role === "admin") return { restoq: "write", pl: true, staff: true, bookings: true, admin: true };
  const m = new Set(modules ?? []);
  return {
    restoq: m.has("restoq:write") ? "write" : m.has("restoq:read") ? "read" : "none",
    pl: m.has("pl"),
    staff: m.has("staff"),
    bookings: m.has("easytable"),
    admin: false,
  };
}

/** Tilganger fra skjema/API. Registrere gir også Se. */
export function parsePerms(b: unknown): Perms {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const admin = o.admin === true;
  const lvl = o.restoq === "write" || o.restoq === "read" ? o.restoq : "none";
  if (admin) return { restoq: "write", pl: true, staff: true, bookings: true, admin: true };
  return { restoq: lvl, pl: o.pl === true, staff: o.staff === true, bookings: o.bookings === true, admin: false };
}

/** Til lagring: role + modules */
export function storePerms(p: Perms): { role: "owner" | "staff"; modules: string[] } {
  if (p.admin) return { role: "owner", modules: ["v2"] };
  const modules = ["v2"];
  if (p.restoq === "read" || p.restoq === "write") modules.push("restoq:read");
  if (p.restoq === "write") modules.push("restoq:write");
  if (p.pl) modules.push("pl");
  if (p.staff) modules.push("staff");
  if (p.bookings) modules.push("easytable");
  return { role: "staff", modules };
}

/** Faste valg i /admin og ved import av brukere (administrator, ansatt, bare P/L, bare lese) */
export function presetPerms(role: unknown): Perms {
  if (role === "owner") return { restoq: "write", pl: true, staff: true, bookings: true, admin: true };
  if (role === "pl") return { restoq: "none", pl: true, staff: false, bookings: false, admin: false };
  if (role === "les") return { restoq: "read", pl: false, staff: false, bookings: false, admin: false };
  return { restoq: "write", pl: false, staff: false, bookings: false, admin: false };
}

/** Kort beskrivelse til e-post, logg og /admin */
export function permsLabel(p: Perms): string {
  if (p.admin) return "administrator";
  const parts: string[] = [];
  if (p.restoq === "write") parts.push("Restoq (registrere)");
  else if (p.restoq === "read") parts.push("Restoq (se)");
  if (p.pl) parts.push("P/L");
  if (p.staff) parts.push("Personal");
  if (p.bookings) parts.push("Bookings");
  return parts.length ? parts.join(", ") : "ingen tilgang";
}
