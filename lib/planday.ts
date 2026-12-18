// Planday Open API (https://openapi.planday.com).
// Restoq har én Planday-app (PLANDAY_CLIENT_ID). Kunden kobler appen til sin Planday-portal
// (Innstillinger → API-tilgang → Koble til app, med Restoqs app-ID) og limer inn tokenet (refresh token) i Restoq.
// Tilgangstoken hentes fra https://id.planday.com/connect/token (gyldig 1 time). Hvert kall sender X-ClientId + Bearer.
// Skriving: bare ansatte fra Personal (opprette/oppdatere, lib/hr/sync.ts), alltid etter bekreftelse med passord
// (requirePassword() i lib/reauth.ts). Krever tilgangene employee:create og employee:update i Restoq-appen i Planday.
// Restoq leser bare: daglige omsetningsbudsjetter (GET /revenue/v1.0/budgets), daglig omsetning (GET /revenue/v1.0/revenue),
// vaktplanen (GET /scheduling/v1.0/shifts) og stemplet tid (GET /punchclock/v1.0/punchclockshifts, tilgangen punchclockshift:read).
import { db } from "./db";
import { decrypt, encrypt } from "./crypto";
import { getDoc, putDoc } from "./invoices";
import { guardWrite } from "./write-guard";

const API = process.env.PLANDAY_API_BASE || "https://openapi.planday.com";
const TOKEN_URL = process.env.PLANDAY_TOKEN_URL || "https://id.planday.com/connect/token";
export const plandayConfigured = () => Boolean(process.env.PLANDAY_CLIENT_ID && (process.env.SECRET_KEY ?? "").length >= 32);

export class PlandayError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

async function accessToken(refreshToken: string): Promise<{ access: string; refresh?: string }> {
  const body = new URLSearchParams({ client_id: process.env.PLANDAY_CLIENT_ID!, grant_type: "refresh_token", refresh_token: refreshToken });
  const res = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new PlandayError("Fikk ikke kontakt med Planday. Prøv igjen om litt.");
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string };
  if (!res.ok || !j.access_token) throw new PlandayError(res.status === 400 || res.status === 401 ? "Planday godtok ikke tokenet. Sjekk at Restoq-appen er koblet til i Planday og at hele tokenet er limt inn." : `Planday svarte ${res.status} ved innlogging.`, res.status);
  return { access: j.access_token, refresh: j.refresh_token };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(access: string, path: string): Promise<any> {
  const res = await fetch(`${API}${path}`, { headers: { "X-ClientId": process.env.PLANDAY_CLIENT_ID!, Authorization: `Bearer ${access}`, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let j: any = null;
  try { j = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    if (res.status === 403) {
      const p = path.split("?")[0];
      if (p.startsWith("/revenue") || p.includes("/departments")) throw new PlandayError("Restoq mangler tilgang i Planday (omsetning/avdelinger). Gi appen tilgangene revenue:read og department:read.", 403);
      throw new PlandayError(`Planday nektet tilgang (403) til ${p}${j?.message || j?.title ? `: ${j.message || j.title}` : ""}`, 403);
    }
    throw new PlandayError(`Planday: ${j?.title || j?.detail || j?.message || "HTTP " + res.status}`, res.status);
  }
  return j;
}

/** Skrivekall (POST/PUT) mot Planday – brukes av lib/hr/sync.ts */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function callWrite(access: string, method: "POST" | "PUT", path: string, body: unknown): Promise<any> {
  const res = await fetch(`${API}${path}`, { method, headers: { "X-ClientId": process.env.PLANDAY_CLIENT_ID!, Authorization: `Bearer ${access}`, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let j: any = null;
  try { j = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    if (res.status === 403 || res.status === 401) throw new PlandayError("Restoq har ikke lov til å opprette eller endre ansatte i Planday. Restoq-appen i Planday må ha tilgangene employee:create og employee:update – tilganger kan ikke legges til en eksisterende app, så lag en ny app i Planday og koble til på nytt under Innstillinger → Planday.", res.status);
    const errs = j?.errors ? Object.entries(j.errors as Record<string, string[]>).map(([k, v]) => `${k}: ${(v ?? []).join(", ")}`).join("; ") : "";
    throw new PlandayError(`Planday: ${errs || j?.title || j?.detail || j?.message || "HTTP " + res.status}`, res.status);
  }
  return j;
}

/** Kjører kall mot Planday med gyldig tilgangstoken og lagrer nytt refresh token. */
/** Tilgangene (scopes) i tilgangstokenet fra Planday. Tokenet er en JWT; scope kan være en liste eller en streng med mellomrom.
 *  Tilgangene følger tokenet som ble laget da appen ble koblet til i Planday – tilganger lagt til senere krever ny tilkobling. */
export function tokenScopes(access: string): string[] {
  try {
    const part = access.split(".")[1];
    if (!part) return [];
    const p = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    const sc = p.scope ?? p.scp ?? [];
    return (Array.isArray(sc) ? sc : String(sc).split(/\s+/)).map(String).filter(Boolean);
  } catch { return []; }
}

export async function withPlanday<T>(orgId: number, f: (api: { get: (path: string) => Promise<any>; write: (method: "POST" | "PUT", path: string, body: unknown) => Promise<any>; departments: { id: number; name: string }[]; scopes: string[] }) => Promise<T>): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { refresh, info } = await load(orgId);
  const tok = await accessToken(refresh);
  try {
    return await f({ get: (path) => call(tok.access, path), write: async (m, path, body) => { await guardWrite("Planday", m, path); return callWrite(tok.access, m, path, body); }, departments: info.departments ?? [], scopes: tokenScopes(tok.access) });
  } finally {
    if (tok.refresh) await saveInfo(orgId, info, tok.refresh);
  }
}

type Dept = { id: number; name: string };
type Info = { connectedAt: string; departments: Dept[]; departmentIds: number[]; lastSync?: string; lastError?: string };

async function load(orgId: number) {
  const p = await db();
  const r = (await p.query("SELECT secret, info FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId])).rows[0];
  if (!r) throw new PlandayError("Planday er ikke koblet til. Leder kobler til under Innstillinger → Planday.");
  return { refresh: decrypt(r.secret), info: r.info as Info };
}

async function saveInfo(orgId: number, info: Info, refresh?: string) {
  const p = await db();
  if (refresh) await p.query("UPDATE integrations SET info = $2, secret = $3 WHERE org_id = $1 AND provider = 'planday'", [orgId, JSON.stringify(info), encrypt(refresh)]);
  else await p.query("UPDATE integrations SET info = $2 WHERE org_id = $1 AND provider = 'planday'", [orgId, JSON.stringify(info)]);
}

export async function connectPlanday(orgId: number, token: string) {
  if (!plandayConfigured()) throw new PlandayError("Planday-koblingen er ikke satt opp på serveren (PLANDAY_CLIENT_ID og SECRET_KEY).");
  const t = await accessToken(token.trim());
  const d = await call(t.access, "/hr/v1/departments");
  const departments: Dept[] = ((d?.data ?? []) as { id: number; name: string }[]).map((x) => ({ id: Number(x.id), name: String(x.name ?? x.id) }));
  const p = await db();
  // Nytt token for en kobling som finnes: behold avdelingsvalget og glem gamle tokener/svar
  const prev = (await p.query("SELECT info FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId])).rows[0]?.info as Info | undefined;
  const keep = (prev?.departmentIds ?? []).filter((id) => departments.some((d) => d.id === id));
  const info: Info = { connectedAt: prev?.connectedAt ?? new Date().toISOString(), departments, departmentIds: keep.length ? keep : departments.map((x) => x.id) };
  tokenCache.delete(orgId); metaCache.delete(orgId);
  for (const k of punchCache.keys()) if (k.startsWith(`${orgId}:`)) punchCache.delete(k);
  await p.query(
    `INSERT INTO integrations (org_id, provider, secret, info) VALUES ($1, 'planday', $2, $3)
     ON CONFLICT (org_id, provider) DO UPDATE SET secret = EXCLUDED.secret, info = EXCLUDED.info`,
    [orgId, encrypt(t.refresh || token.trim()), JSON.stringify(info)]
  );
  return info;
}

export async function plandayStatus(orgId: number) {
  const p = await db();
  const r = (await p.query("SELECT info FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId])).rows[0];
  // Tilgangene i tokenet (fra Planday), så leder ser om f.eks. stempelklokka er med
  // Stempelklokka: prøv å hente gårsdagen (svaret caches i 15 min)
  let punch: string | null = null;
  if (r) { const y = iso(new Date(Date.now() - 864e5)); try { punch = (await plandayPunch(orgId, y, y)).state; } catch { punch = null; } }
  return { available: plandayConfigured(), connected: !!r, info: (r?.info as Info) ?? null, clientId: process.env.PLANDAY_CLIENT_ID ?? null, punch };
}

export async function setPlandayDepartments(orgId: number, ids: number[]) {
  const { info } = await load(orgId);
  info.departmentIds = ids.filter((id) => info.departments.some((d) => d.id === id));
  await saveInfo(orgId, info);
  return info;
}

export async function disconnectPlanday(orgId: number) {
  const p = await db();
  await p.query("DELETE FROM integrations WHERE org_id = $1 AND provider = 'planday'", [orgId]);
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Hvor langt bakover omsetningen fra Planday hentes første gang (to år, for sammenligning med i fjor) */
const PD_HIST_DAYS = 800;
/** Henter omsetningsplan (budsjett) og faktisk omsetning per dag og lagrer dem som config/planday.
 *  Vinduet (56 dager bak, 42 fram) hentes hver gang; eldre dager beholdes, og første gang hentes historikken
 *  PD_HIST_DAYS dager bakover i biter på 120 dager. */
export async function syncPlanday(orgId: number, by: number | null, from?: string, to?: string) {
  const { refresh, info } = await load(orgId);
  const f = from || iso(new Date(Date.now() - 56 * 864e5));
  const t2 = to || iso(new Date(Date.now() + 42 * 864e5));
  const tok = await accessToken(refresh);
  const deps = new Set(info.departmentIds?.length ? info.departmentIds : info.departments.map((d) => d.id));
  type PdDays = Record<string, { plan?: number; actual?: number }>;
  const fetchRange = async (ff: string, tt: string): Promise<PdDays> => {
    const days: PdDays = {};
    const add = (date: string, k: "plan" | "actual", v: unknown) => {
      const n = Number(v);
      if (!date || !Number.isFinite(n)) return;
      const d = date.slice(0, 10);
      days[d] = days[d] || {};
      days[d][k] = Math.round(((days[d][k] ?? 0) + n) * 100) / 100;
    };
    const q = new URLSearchParams({ from: ff, to: tt });
    [...deps].forEach((id) => q.append("departmentIds", String(id)));
    const b = await call(tok.access, `/revenue/v1.0/budgets?${q}`);
    for (const x of (b?.data ?? []) as { departmentId?: number; startDate: string; revenue?: number | null }[]) {
      if (x.departmentId != null && deps.size && !deps.has(Number(x.departmentId))) continue;
      if (x.revenue != null) add(x.startDate, "plan", x.revenue);
    }
    for (let offset = 0, guard = 0; guard < 200; guard++) {
      const r = await call(tok.access, `/revenue/v1.0/revenue?${new URLSearchParams({ from: ff, to: tt, offset: String(offset), limit: "50" })}`);
      const rows = (r?.data ?? []) as { departmentId?: number; date: string; turnover?: number }[];
      for (const x of rows) {
        if (x.departmentId != null && deps.size && !deps.has(Number(x.departmentId))) continue;
        add(x.date, "actual", x.turnover);
      }
      offset += rows.length;
      if (!rows.length || offset >= Number(r?.paging?.total ?? 0)) break;
    }
    return days;
  };
  const prev = (await getDoc<{ days?: PdDays; histFrom?: string }>(orgId, "config", "planday")) ?? {};
  const histTarget = iso(new Date(Date.now() - PD_HIST_DAYS * 864e5));
  let days: PdDays = {};
  let histFrom = prev.histFrom;
  try {
    const win = await fetchRange(f, t2);
    // Eldre dager som allerede er lagret beholdes; vinduet erstatter det som var der
    for (const [d, v] of Object.entries(prev.days ?? {})) if (d < f || d > t2) days[d] = v;
    if (!histFrom || histFrom > histTarget) {
      const stop = histFrom && histFrom > histTarget && histFrom < f ? histFrom : f;
      for (let a = histTarget; a < stop; ) {
        const e = iso(new Date(Math.min(Date.parse(a) + 119 * 864e5, Date.parse(stop) - 864e5)));
        Object.assign(days, await fetchRange(a, e));
        a = iso(new Date(Date.parse(e) + 864e5));
      }
      histFrom = histTarget;
    }
    days = { ...days, ...win };
  } catch (e) {
    info.lastError = e instanceof Error ? e.message : String(e);
    await saveInfo(orgId, info, tok.refresh);
    throw e;
  }
  const syncedAt = new Date().toISOString();
  await putDoc(orgId, "config", "planday", { from: f, to: t2, days, syncedAt, histFrom }, by);
  info.lastSync = syncedAt;
  delete info.lastError;
  await saveInfo(orgId, info, tok.refresh);
  return { days: Object.keys(days).length, from: f, to: t2, syncedAt };
}

/* ───────────── Staff: vaktplanen (planlagte vakter) ─────────────
 * Leses direkte fra Planday når noen med Staff-tilgang åpner fanen, og lagres ikke i databasen.
 * Krever at Restoq-appen i Planday har tilgangene shift:read og employee:read
 * (og gjerne employeegroup:read, shiftposition:read og shifttype:read for grupper, stillinger og farger).
 */
export type StaffShift = {
  id: number; date: string; start: string; end: string; minutes: number;
  employeeId: number | null; employee: string; group: string; groupId: number | null;
  position: string; type: string; color: string; status: string; comment: string;
};

// Tilgangstoken (gyldig 1 time) og oppslagstabeller holdes en stund i minnet per kunde
const tokenCache = new Map<number, { access: string; at: number }>();
const metaCache = new Map<number, { at: number; meta: Promise<Meta> }>();
type Meta = { employees: Map<number, { name: string; groupIds: number[] }>; groups: Map<number, string>; positions: Map<number, { name: string; groupId: number | null }>; types: Map<number, { name: string; color: string }>; missing: string[] };

async function access(orgId: number): Promise<string> {
  const hit = tokenCache.get(orgId);
  if (hit && Date.now() - hit.at < 50 * 60_000) return hit.access;
  const { refresh, info } = await load(orgId);
  const t = await accessToken(refresh);
  if (t.refresh && t.refresh !== refresh) await saveInfo(orgId, info, t.refresh);
  tokenCache.set(orgId, { access: t.access, at: Date.now() });
  return t.access;
}

/** Alle sider fra et Planday-endepunkt med offset/limit */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function allPages(tok: string, path: string, params: Record<string, string> = {}, limit = 50): Promise<any[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  for (let offset = 0, guard = 0; guard < 100; guard++) {
    const j = await call(tok, `${path}?${new URLSearchParams({ ...params, limit: String(limit), offset: String(offset) })}`);
    const rows = (j?.data ?? []) as unknown[];
    out.push(...rows);
    offset += rows.length;
    if (!rows.length || offset >= Number(j?.paging?.total ?? 0)) break;
  }
  return out;
}

async function loadMeta(orgId: number, tok: string): Promise<Meta> {
  const missing: string[] = [];
  // Mangler en tilgang, vises vaktene likevel – bare uten navn/grupper/farger
  const safe = async <T,>(scope: string, f: () => Promise<T[]>): Promise<T[]> => {
    // Planday svarer noen ganger 500 i stedet for 403 når en tilgang mangler – vaktene vises likevel
    try { return await f(); } catch (e) { if (e instanceof PlandayError && e.status !== 401) { missing.push(scope); return []; } throw e; }
  };
  const [emps, groups, positions, types] = await Promise.all([
    safe("employee:read", () => allPages(tok, "/hr/v1.0/employees")),
    safe("employeegroup:read", () => allPages(tok, "/hr/v1.0/employeegroups")),
    safe("shiftposition:read", () => allPages(tok, "/scheduling/v1.0/positions")),
    safe("shifttype:read", () => allPages(tok, "/scheduling/v1.0/shifttypes")),
  ]);
  const str = (v: unknown) => String(v ?? "").trim();
  return {
    employees: new Map(emps.map((e) => [Number(e.id), { name: `${str(e.firstName)} ${str(e.lastName)}`.trim() || `#${e.id}`, groupIds: ((e.employeeGroups ?? []) as unknown[]).map((g) => Number((g as { id?: number })?.id ?? g)).filter(Number.isFinite) }])),
    groups: new Map(groups.map((g) => [Number(g.id), str(g.name)])),
    positions: new Map(positions.map((p) => [Number(p.id), { name: str(p.name), groupId: p.employeeGroupId != null ? Number(p.employeeGroupId) : null }])),
    types: new Map(types.map((t) => [Number(t.id), { name: str(t.name), color: /^#?[0-9a-f]{6}$/i.test(str(t.color)) ? (str(t.color).startsWith("#") ? str(t.color) : `#${str(t.color)}`) : "" }])),
    missing,
  };
}

/** Planlagte vakter i perioden (høyst 62 dager), for avdelingene kunden har valgt */
export async function plandayShifts(orgId: number, from: string, to: string) {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!ok(from) || !ok(to) || to < from) throw new PlandayError("Ugyldig periode.");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new PlandayError("Velg en periode på høyst 62 dager.");
  const { info } = await load(orgId);
  let tok = await access(orgId);
  const deps = info.departmentIds?.length ? info.departmentIds : info.departments.map((d) => d.id);
  const run = async () => {
    const m = metaCache.get(orgId);
    if (!m || Date.now() - m.at > 30 * 60_000) { const meta = loadMeta(orgId, tok); metaCache.set(orgId, { at: Date.now(), meta }); meta.catch(() => metaCache.delete(orgId)); }
    const meta = await metaCache.get(orgId)!.meta;
    // Én avdeling om gangen; feiler filteret, hentes alle vaktene og filtreres her
    const raw: Record<string, unknown>[] = [];
    for (const id of deps) {
      try { raw.push(...(await allPages(tok, "/scheduling/v1.0/shifts", { from, to, departmentId: String(id) }, 50))); }
      catch (e) {
        if (!(e instanceof PlandayError) || e.status === 401 || e.status === 403) throw e;
        const all = await allPages(tok, "/scheduling/v1.0/shifts", { from, to }, 50).catch((e2) => { throw new PlandayError(`Planday svarte ${e2 instanceof PlandayError ? e2.status : "feil"} på vaktplanen (/scheduling/v1.0/shifts). Sjekk at Restoq-appen har tilgangen shift:read i Planday.`, e2 instanceof PlandayError ? e2.status : 0); });
        raw.push(...all.filter((x) => x.departmentId == null || deps.includes(Number(x.departmentId))));
        break;
      }
    }
    return { meta, raw };
  };
  let res: Awaited<ReturnType<typeof run>>;
  try {
    res = await run();
  } catch (e) {
    if (e instanceof PlandayError && e.status === 401) { tokenCache.delete(orgId); tok = await access(orgId); res = await run(); }
    else if (e instanceof PlandayError && e.status === 403) throw new PlandayError("Restoq har ikke tilgang til vaktplanen i Planday ennå. Restoq-appen i Planday må ha tilgangen shift:read (og employee:read for navn). Koble Planday til på nytt under Innstillinger → Planday etter at tilgangene er lagt til.", 403);
    else throw e;
  }
  const { meta, raw } = res as { meta: Meta; raw: Record<string, any>[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const hm = (s: unknown) => { const m = /T(\d{2}):(\d{2})/.exec(String(s ?? "")); return m ? `${m[1]}:${m[2]}` : ""; };
  const shifts: StaffShift[] = [];
  const seen = new Set<number>();
  for (const x of raw) {
    if (seen.has(Number(x.id))) continue;
    seen.add(Number(x.id));
    const st = Date.parse(String(x.startDateTime ?? "")), en = Date.parse(String(x.endDateTime ?? ""));
    const date = String(x.date ?? x.startDateTime ?? "").slice(0, 10);
    if (!date || date < from || date > to) continue;
    const emp = x.employeeId ? meta.employees.get(Number(x.employeeId)) : undefined;
    const pos = x.positionId ? meta.positions.get(Number(x.positionId)) : undefined;
    const groupId = x.employeeGroupId != null ? Number(x.employeeGroupId) : pos?.groupId ?? null;
    const type = x.shiftTypeId ? meta.types.get(Number(x.shiftTypeId)) : undefined;
    shifts.push({
      id: Number(x.id), date, start: hm(x.startDateTime), end: hm(x.endDateTime),
      minutes: Number.isFinite(st) && Number.isFinite(en) ? Math.max(0, Math.round((en - st) / 60_000)) : 0,
      employeeId: x.employeeId ? Number(x.employeeId) : null,
      employee: x.employeeId ? emp?.name ?? `Ansatt #${x.employeeId}` : "",
      group: groupId != null ? meta.groups.get(groupId) ?? "" : "", groupId,
      position: pos?.name ?? "", type: type?.name ?? "", color: type?.color ?? "",
      status: String(x.status ?? ""), comment: String(x.comment ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    });
  }
  shifts.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.employee.localeCompare(b.employee));
  // Planlagt (budsjett) og faktisk omsetning per dag fra siste henting fra Planday (config/planday)
  const pd = await getDoc<{ days?: Record<string, { plan?: number; actual?: number }>; syncedAt?: string }>(orgId, "config", "planday");
  const revenue: Record<string, { plan?: number; actual?: number }> = {};
  for (const [d, v] of Object.entries(pd?.days ?? {})) if (d >= from && d <= to) revenue[d] = v;
  return { from, to, shifts, revenue, revenueSyncedAt: pd?.syncedAt ?? null, missing: meta.missing, departments: info.departments.filter((d) => deps.includes(d.id)).map((d) => d.name) };
}

/* ───────────── Timer per dag (til grafen «Timer og kr per time» på Oversikt) ─────────────
 * Summen av planlagte vakter med ansatt (ledige vakter telles ikke) per dag, lagret som docs/hours.
 * Dager som er hentet beholdes; de siste 21 dagene og alle dager fram i tid hentes på nytt når de er over 6 timer gamle. */
type HoursDoc = { days: Record<string, number>; at: Record<string, string> };
const HOURS_COL = "hours", HOURS_ID = "days";
export async function plandayHours(orgId: number, from: string, to: string): Promise<{ days: Record<string, number>; missing: boolean }> {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!ok(from) || !ok(to) || to < from) throw new PlandayError("Ugyldig periode.");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 800) throw new PlandayError("Velg en periode på høyst 800 dager.");
  const doc = (await getDoc<HoursDoc & { demo?: boolean }>(orgId, HOURS_COL, HOURS_ID)) ?? { days: {}, at: {} };
  doc.at = doc.at ?? {};
  // Demokunden har fiktive timer og er ikke koblet til Planday: vis det som finnes, hent ingenting
  if (doc.demo) {
    const days: Record<string, number> = {};
    for (let d = from; d <= to; d = iso(new Date(Date.parse(d) + 864e5))) if (doc.days[d] != null) days[d] = doc.days[d];
    return { days, missing: false };
  }
  const now = Date.now(), fresh = iso(new Date(now - 21 * 864e5));
  const stale = (d: string) => { const a = doc.at[d]; if (!a) return true; return d >= fresh && now - Date.parse(a) > 6 * 36e5; };
  // Sammenhengende biter med dager som mangler eller er gamle, høyst 60 dager per henting (Planday-grensen er 62)
  const need: [string, string][] = [];
  for (let d = from; d <= to; d = iso(new Date(Date.parse(d) + 864e5))) {
    if (!stale(d)) continue;
    const last = need[need.length - 1];
    if (last && iso(new Date(Date.parse(last[1]) + 864e5)) === d && (Date.parse(d) - Date.parse(last[0])) / 864e5 < 60) last[1] = d;
    else need.push([d, d]);
  }
  let missing = false;
  for (const [a, b] of need.slice(0, 14)) {
    const r = await plandayShifts(orgId, a, b);
    const sum: Record<string, number> = {};
    for (const x of (r.shifts ?? []) as { date: string; minutes: number; employeeId?: number | null }[]) if (x.employeeId) sum[x.date] = (sum[x.date] ?? 0) + (x.minutes || 0);
    const stamp = new Date().toISOString();
    for (let d = a; d <= b; d = iso(new Date(Date.parse(d) + 864e5))) { doc.days[d] = sum[d] ?? 0; doc.at[d] = stamp; }
  }
  if (need.length > 14) missing = true;
  if (need.length) await putDoc(orgId, HOURS_COL, HOURS_ID, doc, null);
  const days: Record<string, number> = {};
  for (let d = from; d <= to; d = iso(new Date(Date.parse(d) + 864e5))) if (doc.days[d] != null) days[d] = doc.days[d];
  return { days, missing };
}

/* ----- Stemplet tid (faktisk jobbede timer) fra stempelklokka i Planday ----- */
// GET /punchclock/v1.0/punchclockshifts?from&to – krever tilgangen punchclockshift:read i Restoq-appen i Planday.
// Summen er tiden mellom inn- og utstempling per dag (datoen for innstemplingen), uten pauser – likt de planlagte timene.
// Stemplinger som ikke er avsluttet (ingen utstempling) tas ikke med.
const punchCache = new Map<string, { at: number; v: PunchResult }>();
export type PunchResult = { days: Record<string, number>; approved: Record<string, number>; state: "ok" | "noscope" | "error"; message?: string; fields?: string[] };
export async function plandayPunch(orgId: number, from: string, to: string): Promise<PunchResult> {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!ok(from) || !ok(to) || to < from) throw new PlandayError("Ugyldig periode.");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) throw new PlandayError("Velg en periode på høyst 400 dager.");
  const today = iso(new Date());
  if (to > today) to = today;
  const key = `${orgId}:${from}:${to}`, hit = punchCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.v;
  const { info } = await load(orgId);
  const deps = new Set(info.departmentIds?.length ? info.departmentIds : info.departments.map((d) => d.id));
  const out: PunchResult = { days: {}, approved: {}, state: "ok" };
  if (to < from) return out;
  const pick = (x: Record<string, unknown>, keys: string[]) => { for (const k of keys) if (x[k]) return String(x[k]); return ""; };
  const run = async (tok: string) => {
    for (let a = from; a <= to; ) {
      const b0 = iso(new Date(Date.parse(a) + 59 * 864e5)), b = b0 < to ? b0 : to;
      const rows = (await allPages(tok, "/punchclock/v1.0/punchclockshifts", { from: a, to: b }, 50)) as Record<string, unknown>[];
      if (!out.fields && rows[0]) out.fields = Object.keys(rows[0]).slice(0, 40);
      for (const x of rows) {
        if (x.departmentId != null && deps.size && !deps.has(Number(x.departmentId))) continue;
        const st = pick(x, ["startDateTime", "punchInDateTime", "punchIn", "start", "clockIn"]), en = pick(x, ["endDateTime", "punchOutDateTime", "punchOut", "end", "clockOut"]);
        const date = st.slice(0, 10);
        if (!date || date < a || date > b || !en) continue;
        const m = Math.round((Date.parse(en) - Date.parse(st)) / 60_000);
        if (!Number.isFinite(m) || m <= 0 || m > 24 * 60) continue;
        out.days[date] = (out.days[date] ?? 0) + m;
        if (x.isApproved === true || x.approved === true) out.approved[date] = (out.approved[date] ?? 0) + m;
      }
      a = iso(new Date(Date.parse(b) + 864e5));
    }
  };
  try {
    let tok = await access(orgId);
    // Tokenet fra Planday lister ikke API-tilgangene (bare openid/email), så vi prøver kallet og ser på svaret
    try { await run(tok); }
    catch (e) { if (e instanceof PlandayError && e.status === 401) { tokenCache.delete(orgId); tok = await access(orgId); out.days = {}; out.approved = {}; await run(tok); } else throw e; }
  } catch (e) {
    out.days = {}; out.approved = {};
    if (e instanceof PlandayError && (e.status === 403 || e.status === 401)) out.state = "noscope";
    else { out.state = "error"; out.message = e instanceof Error ? e.message : "Kunne ikke hente stemplet tid."; }
  }
  punchCache.set(key, { at: Date.now(), v: out });
  return out;
}
