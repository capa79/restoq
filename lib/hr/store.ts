// Tilgang og lagring for Personal (HR). Tilleggsmodul, på som standard; kan slås av per kunde i /admin.
// Kundens administrator (rolle owner) har alt. Andre brukere får Kontroll, Ansatte og Kontraktsautomat hver for seg i
// tilgangstabellen (Innstillinger → Brukere), fordi registeret inneholder personopplysninger (lønn, sykefravær).
// Restoq-admin som har åpnet kunden har ikke tilgang. Dataene ligger i docs (col «hr»), som holdes
// utenfor /api/data (der alle ansatte får dataene) og utenfor «Nullstill kontoen».
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { apiUser, json } from "../api-auth";
import { db } from "../db";
import { hrMfaState } from "../mfa";
import type { CurrentUser } from "../session";
import type { Employee, HrRun, HrSettings } from "./types";

export const HR_COL = "hr";
const KEEP_RUNS = 20;

/** Demokunde (orgs.modules.demo): bare fiktive data. Restoq-admin som har åpnet kunden, får da se Personal. */
export async function isDemoOrg(orgId: number): Promise<boolean> {
  const r = (await (await db()).query("SELECT modules FROM orgs WHERE id = $1", [orgId])).rows[0];
  return !!r && r.modules?.demo === true;
}

export async function hrEnabled(orgId: number): Promise<boolean> {
  const r = (await (await db()).query("SELECT modules FROM orgs WHERE id = $1", [orgId])).rows[0];
  return !!r && r.modules?.hr !== false;
}

/** Sidene i Personal som styres per bruker (Vaktplan styres av perms.staff og krever Planday) */
export type HrArea = "kontroll" | "ansatte" | "kontrakt";
export function hrAreas(u: Pick<CurrentUser, "role" | "perms">): Record<HrArea, boolean> & { admin: boolean } {
  // Restoq-admin kommer bare hit for demokunder (canUseHr), og har da alt som kundens administrator
  const owner = u.role === "owner" || u.role === "admin";
  return { admin: owner, kontroll: owner || !!u.perms?.hrCheck, ansatte: owner || !!u.perms?.hrEmployees, kontrakt: owner || !!u.perms?.hrContract };
}

/** Modulen er på for kunden, og brukeren har minst én av sidene Kontroll, Ansatte og Kontraktsautomat */
export async function canUseHr(u: Pick<CurrentUser, "role" | "org_id" | "perms">): Promise<boolean> {
  if (!u.org_id) return false;
  // Restoq-admin har ikke tilgang til personopplysninger hos kundene – bare hos demokunder med fiktive ansatte
  if (u.role === "admin") return (await isDemoOrg(u.org_id)) && (await hrEnabled(u.org_id));
  if (u.role !== "owner" && u.role !== "staff") return false;
  const a = hrAreas(u);
  return (a.kontroll || a.ansatte || a.kontrakt) && (await hrEnabled(u.org_id));
}

/** Krever tilgang til Personal; need = minst én av sidene (eller «admin» for innstillingene) */
export async function hrUser(req: Request, write = false, need?: (HrArea | "admin")[]): Promise<CurrentUser | NextResponse> {
  const u = await apiUser(req, write);
  if (u instanceof Response) return u;
  if (!(await canUseHr(u))) return json({ error: "Fant ikke siden." }, 404);
  if (need?.length) {
    const a = hrAreas(u);
    if (!need.some((k) => a[k])) return json({ error: "Du har ikke tilgang til denne delen av Personal. Kundens administrator gir tilgang under Innstillinger → Brukere." }, 403);
  }
  // Personalregisteret krever tofaktor (lib/mfa.ts): bekreftet økt de siste HR_MFA_HOURS timene
  // (Demokunden, åpnet av Restoq-admin: fiktive data, ingen tofaktor)
  const mfa = u.role === "admin" ? "ok" : hrMfaState(u);
  if (mfa !== "ok") return json({ error: mfa === "setup" ? "Personal krever tofaktorinnlogging. Sett det opp først." : "Bekreft med koden fra autentiseringsappen for å åpne Personal.", mfa }, 403);
  return u;
}

export const newId = (p: string) => p + Date.now().toString(36) + randomBytes(3).toString("hex");

async function get<T>(orgId: number, id: string): Promise<T | null> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, HR_COL, id])).rows[0];
  return r ? (r.data as T) : null;
}
async function put(orgId: number, id: string, data: object, userId: number | null) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [orgId, HR_COL, id, JSON.stringify(data), userId]
  );
}

export const DEFAULT_SETTINGS: HrSettings = {
  employer: { name: "", orgnr: "", address: "", workplace: "", signer: "" },
  tariffBound: false,
  tariffName: "",
  dailyRest: 11,
  weeklyRest: 35,
  overtime: "lov",
  appraisalMonths: 12,
  leadDays: 14,
  weeklyMail: true,
  contract: { payDay: 10, mealPerShift: null, staffDiscount: false, trainingSystems: "", shiftNoticeDays: 14, openBuffer: 2, fullTime: 37.5, tempNoticeDays: 14 },
  retention: { endedMonths: 6, docsMonths: 36, sickMonths: 12, auto: false },
  org: {},
};

type BrregAddr = { adresse?: string[]; postnummer?: string; poststed?: string };
const fmtAddr = (a?: BrregAddr | null) => (a ? [...(a.adresse ?? []).filter(Boolean), [a.postnummer, a.poststed].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "");

/** Navn, forretningsadresse og arbeidssted (underenhet) fra Enhetsregisteret. Feiler stille. */
async function brregEmployer(orgnr: string) {
  const nr = orgnr.replace(/\D/g, "");
  if (nr.length !== 9) return null;
  const get = (u: string) => fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [main, sub] = await Promise.all([get(`https://data.brreg.no/enhetsregisteret/api/enheter/${nr}`), get(`https://data.brreg.no/enhetsregisteret/api/underenheter?overordnetEnhet=${nr}&size=5`)]);
  if (!main) return null;
  const subs = (sub?._embedded?.underenheter ?? []) as { beliggenhetsadresse?: BrregAddr; slettedato?: string }[];
  const s = subs.find((x) => !x.slettedato && x.beliggenhetsadresse?.adresse?.length);
  return { name: String(main.navn ?? ""), address: fmtAddr(main.forretningsadresse ?? main.postadresse), workplace: fmtAddr(s?.beliggenhetsadresse ?? main.forretningsadresse) };
}

export async function getSettings(orgId: number): Promise<HrSettings> {
  const s = await get<Partial<HrSettings>>(orgId, "settings");
  const out: HrSettings = { ...DEFAULT_SETTINGS, ...(s ?? {}), employer: { ...DEFAULT_SETTINGS.employer, ...(s?.employer ?? {}) }, contract: { ...DEFAULT_SETTINGS.contract, ...(s?.contract ?? {}) }, retention: { ...DEFAULT_SETTINGS.retention, ...(s?.retention ?? {}) }, org: { ...(s?.org ?? {}) } };
  if (!s) {
    // Første gang: fyll inn arbeidsgiver fra kunden og Enhetsregisteret
    const o = (await (await db()).query("SELECT name, orgnr FROM orgs WHERE id = $1", [orgId])).rows[0] as { name: string; orgnr: string } | undefined;
    out.employer.name = o?.name ?? "";
    out.employer.orgnr = o?.orgnr ?? "";
    const b = o?.orgnr ? await brregEmployer(o.orgnr) : null;
    if (b) { out.employer.name = b.name || out.employer.name; out.employer.address = b.address; out.employer.workplace = b.workplace; }
  }
  return out;
}

export async function refreshEmployerFromBrreg(orgnr: string) {
  return brregEmployer(orgnr);
}

export async function putSettings(orgId: number, s: HrSettings, userId: number | null) {
  await put(orgId, "settings", s, userId);
}

export async function listEmployees(orgId: number): Promise<Employee[]> {
  const { rows } = await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id LIKE 'emp:%'", [orgId, HR_COL]);
  return rows.map((r) => r.data as Employee).sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name, "nb") : a.status === "aktiv" ? -1 : 1));
}
export async function getEmployee(orgId: number, id: string) {
  return get<Employee>(orgId, `emp:${id}`);
}
export async function putEmployee(orgId: number, e: Employee, userId: number | null) {
  await put(orgId, `emp:${e.id}`, e, userId);
}
export async function deleteEmployee(orgId: number, id: string) {
  return ((await (await db()).query("DELETE FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, HR_COL, `emp:${id}`])).rowCount ?? 0) > 0;
}

export async function latestRun(orgId: number): Promise<HrRun | null> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id LIKE 'run:%' ORDER BY updated_at DESC LIMIT 1", [orgId, HR_COL])).rows[0];
  return r ? (r.data as HrRun) : null;
}
export async function getRun(orgId: number, id: string) {
  return get<HrRun>(orgId, `run:${id}`);
}
export async function putRun(orgId: number, run: HrRun, userId: number | null) {
  await put(orgId, `run:${run.id}`, run, userId);
  await (await db()).query(
    "DELETE FROM docs WHERE org_id = $1 AND col = $2 AND id LIKE 'run:%' AND id NOT IN (SELECT id FROM docs WHERE org_id = $1 AND col = $2 AND id LIKE 'run:%' ORDER BY updated_at DESC LIMIT $3)",
    [orgId, HR_COL, KEEP_RUNS]
  );
}

/** Antall AI-kall av en type siste døgn (fra hendelsesloggen) */
export async function usedToday(orgId: number, action: string) {
  return Number((await (await db()).query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = $2 AND created_at > now() - interval '24 hours'", [orgId, action])).rows[0].n);
}
