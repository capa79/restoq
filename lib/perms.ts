/**
 * Tilganger per bruker, satt av kundens administrator i en tabell (som kontotilganger i nettbanken):
 *  - Restoq: «none» | «read» (Se) | «write» (Se + Registrere: bestille, motta varer, telle, avskrive, pakksedler)
 *  - P/L: Se (resultatregnskapet, lesetilgang)
 *  - Personal: Vaktplan (planlagte vakter og arbeidstimer fra Planday), Kontroll (arbeidsmiljøloven, handlingsplan),
 *    Ansatte (ansattregisteret med lønn og sykefravær) og Kontraktsautomat – hver for seg
 *  - Bookings: Se (Easytable)
 *  - Admin: kundens administrator (role = owner). Har alt, og er den eneste som endrer brukere, oppsett og beholdning manuelt.
 * Lagres som role (owner/staff) + users.modules (TEXT[]): «v2» (merke for ny modell), «restoq:read», «restoq:write», «pl», «staff» (Vaktplan), «hr:kontroll», «hr:ansatte», «hr:kontrakt», «easytable».
 */
export type RestoqLevel = "none" | "read" | "write";
export type Perms = { restoq: RestoqLevel; pl: boolean; staff: boolean; hrCheck: boolean; hrEmployees: boolean; hrContract: boolean; bookings: boolean; admin: boolean };
const ALL: Perms = { restoq: "write", pl: true, staff: true, hrCheck: true, hrEmployees: true, hrContract: true, bookings: true, admin: true };

export function permsOf(role: string, modules: string[] | null | undefined): Perms {
  if (role === "owner" || role === "admin") return { ...ALL };
  const m = new Set(modules ?? []);
  return {
    restoq: m.has("restoq:write") ? "write" : m.has("restoq:read") ? "read" : "none",
    pl: m.has("pl"),
    staff: m.has("staff"),
    hrCheck: m.has("hr:kontroll"),
    hrEmployees: m.has("hr:ansatte"),
    hrContract: m.has("hr:kontrakt"),
    bookings: m.has("easytable"),
    admin: false,
  };
}

/** Tilganger fra skjema/API. Registrere gir også Se. */
export function parsePerms(b: unknown): Perms {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const admin = o.admin === true;
  const lvl = o.restoq === "write" || o.restoq === "read" ? o.restoq : "none";
  if (admin) return { ...ALL };
  return { restoq: lvl, pl: o.pl === true, staff: o.staff === true, hrCheck: o.hrCheck === true, hrEmployees: o.hrEmployees === true, hrContract: o.hrContract === true, bookings: o.bookings === true, admin: false };
}

/** Til lagring: role + modules */
export function storePerms(p: Perms): { role: "owner" | "staff"; modules: string[] } {
  if (p.admin) return { role: "owner", modules: ["v2"] };
  const modules = ["v2"];
  if (p.restoq === "read" || p.restoq === "write") modules.push("restoq:read");
  if (p.restoq === "write") modules.push("restoq:write");
  if (p.pl) modules.push("pl");
  if (p.staff) modules.push("staff");
  if (p.hrCheck) modules.push("hr:kontroll");
  if (p.hrEmployees) modules.push("hr:ansatte");
  if (p.hrContract) modules.push("hr:kontrakt");
  if (p.bookings) modules.push("easytable");
  return { role: "staff", modules };
}

/** Faste valg i /admin og ved import av brukere (administrator, ansatt, bare P/L, bare lese) */
export function presetPerms(role: unknown): Perms {
  const none = { staff: false, hrCheck: false, hrEmployees: false, hrContract: false, bookings: false, admin: false };
  if (role === "owner") return { ...ALL };
  if (role === "pl") return { restoq: "none", pl: true, ...none };
  if (role === "les") return { restoq: "read", pl: false, ...none };
  return { restoq: "write", pl: false, ...none };
}

/** Kort beskrivelse til e-post, logg og /admin */
export function permsLabel(p: Perms): string {
  if (p.admin) return "administrator";
  const parts: string[] = [];
  if (p.restoq === "write") parts.push("Restoq (registrere)");
  else if (p.restoq === "read") parts.push("Restoq (se)");
  if (p.pl) parts.push("P/L");
  const hr = [p.staff && "Vaktplan", p.hrCheck && "Kontroll", p.hrEmployees && "Ansatte", p.hrContract && "Kontraktsautomat"].filter(Boolean);
  if (hr.length) parts.push(`Personal (${hr.join(", ")})`);
  if (p.bookings) parts.push("Bookings");
  return parts.length ? parts.join(", ") : "ingen tilgang";
}
