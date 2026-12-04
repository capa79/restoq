import { db } from "./db";
import type { CurrentUser } from "./session";

/** Easytable (bookingsystem): tilleggsmodul. Restoq-admin slår den på per kunde i /admin (av som standard),
 *  og kundens administrator velger hvilke ansatte som ser den. Administratorer ser den alltid når den er på. */
export async function easytableEnabled(orgId: number): Promise<boolean> {
  const r = (await (await db()).query("SELECT modules FROM orgs WHERE id = $1", [orgId])).rows[0];
  return !!r && r.modules?.easytable === true;
}

export async function canUseEasytable(u: CurrentUser): Promise<boolean> {
  if (!u.org_id || u.access !== "all") return false;
  if (!(await easytableEnabled(u.org_id))) return false;
  return u.role === "owner" || u.role === "admin" || u.modules.includes("easytable");
}
