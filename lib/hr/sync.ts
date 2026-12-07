// Oppdatere Planday og/eller Tripletex fra ansattregisteret i Personal.
// Flyt: GET viser hva som vil bli sendt (forhåndsvisning med endrede felt og mulige dubletter) → administratoren krysser av
// for systemene, velger avdeling o.l. og bekrefter med passord → POST oppretter, kobler eller oppdaterer.
// Ingenting sendes uten bekreftelse. Fødselsnummer og kontonummer skrives bare inn i bekreftelsen, sendes rett til
// Tripletex og lagres aldri i Restoq. Det som ble sendt (uten slike felt) lagres som «snapshot» per system, så neste
// forhåndsvisning kan vise hva som er endret siden sist.
import { PlandayError, withPlanday } from "../planday";
import { tripletexStatus, ttx } from "../tripletex";
import { plandayConnected } from "./check";
import type { Employee, HrSettings } from "./types";

export type Row = { key: string; label: string; value: string; changed: boolean };
export type Candidate = { id: number; name: string; detail: string };
type Snap = Record<string, string>;

export type SyncChoices = {
  planday?: { action: "create" | "update" | "link"; linkId?: number; departmentId?: number; groupIds?: number[] };
  tripletex?: { action: "create" | "update" | "link"; linkId?: number; departmentId?: number | null; scheme?: string; nin?: string; bank?: string; occupationCode?: string; changeDate?: string };
};

export const SCHEMES: Record<string, string> = {
  NOT_SHIFT: "Ikke skift",
  OTHER_SHIFT: "Annen skiftordning / turnus",
  ROUND_THE_CLOCK: "Døgnkontinuerlig skift",
  CONTINUOUS: "Helkontinuerlig skift",
  SHIFT_365: "Skift 365",
  OFFSHORE_336: "Offshore 336",
};

const ok = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const fmtD = (iso?: string | null) => { if (!ok(iso)) return ""; const [y, m, d] = iso.split("-"); return `${Number(d)}.${Number(m)}.${y}`; };
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());

export function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { firstName: parts[0] ?? "", lastName: parts[0] ?? "" };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}
/** «Storgata 1, 0155 Oslo» → gate, postnummer, sted */
export function parseAddr(a?: string) {
  const s = (a ?? "").trim();
  const m = s.match(/^(.*?)[,\s]+(\d{4})\s+(.+)$/);
  return m ? { street: m[1].replace(/,\s*$/, "").trim(), zip: m[2], city: m[3].trim() } : { street: s, zip: "", city: "" };
}
/** Norsk mobilnummer uten landkode (8 sifre), ellers sifrene som de er */
export function phoneNo(p?: string) {
  const d = (p ?? "").replace(/[^\d+]/g, "").replace(/^(\+47|0047)/, "").replace(/\D/g, "");
  return d;
}

// ── Planday ─────────────────────────────────────────────────────────────────
function plandayBody(e: Employee, c: NonNullable<SyncChoices["planday"]>) {
  const { firstName, lastName } = splitName(e.name);
  const a = parseAddr(e.address);
  const body: Record<string, unknown> = { firstName, lastName };
  if (c.departmentId) { body.departments = [c.departmentId]; body.primaryDepartmentId = c.departmentId; }
  if (c.groupIds?.length) body.employeeGroups = c.groupIds;
  if (a.street) body.street1 = a.street;
  if (a.zip) body.zip = a.zip;
  if (a.city) body.city = a.city;
  if (ok(e.birthDate)) body.birthDate = e.birthDate;
  if (ok(e.startDate)) body.hiredFrom = e.startDate;
  if (e.position) body.jobTitle = e.position;
  return body;
}
function plandayRows(e: Employee, c: NonNullable<SyncChoices["planday"]>, deps: { id: number; name: string }[], groups: { id: number; name: string }[], snap: Snap | null, creating: boolean): Row[] {
  const b = plandayBody(e, c);
  const rows: [string, string, string][] = [
    ["firstName", "Fornavn", String(b.firstName ?? "")],
    ["lastName", "Etternavn", String(b.lastName ?? "")],
    ["email", "E-post (brukernavn)", creating ? e.email ?? "" : ""],
    ["cellPhone", "Mobil", creating ? phoneNo(e.phone) : ""],
    ["street1", "Adresse", String(b.street1 ?? "")],
    ["zip", "Postnummer", String(b.zip ?? "")],
    ["city", "Sted", String(b.city ?? "")],
    ["birthDate", "Fødselsdato", fmtD(e.birthDate)],
    ["hiredFrom", "Ansatt fra", fmtD(e.startDate)],
    ["jobTitle", "Stillingstittel", e.position ?? ""],
    ["departments", "Avdeling", creating ? deps.find((d) => d.id === c.departmentId)?.name ?? "" : ""],
    ["employeeGroups", "Ansattgrupper", creating ? (c.groupIds ?? []).map((id) => groups.find((g) => g.id === id)?.name ?? String(id)).join(", ") : ""],
  ];
  return rows.filter((r) => r[2]).map(([key, label, value]) => ({ key, label, value, changed: !snap || snap[key] !== value }));
}

async function plandayGroups(api: { get: (p: string) => Promise<any> }) { // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    const out: { id: number; name: string }[] = [];
    for (let offset = 0, g = 0; g < 20; g++) {
      const j = await api.get(`/hr/v1.0/employeegroups?limit=50&offset=${offset}`);
      const rows = (j?.data ?? []) as { id: number; name: string }[];
      out.push(...rows.map((x) => ({ id: Number(x.id), name: String(x.name ?? x.id) })));
      offset += rows.length;
      if (!rows.length || offset >= Number(j?.paging?.total ?? 0)) break;
    }
    return { groups: out, warn: "" };
  } catch { return { groups: [], warn: "Restoq kan ikke lese ansattgruppene i Planday (tilgangen employeegroup:read mangler). Den ansatte opprettes uten gruppe – legg til gruppe i Planday." }; }
}

export async function plandaySearch(api: { get: (p: string) => Promise<any> }, e: Employee): Promise<Candidate[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const seen = new Map<number, Candidate>();
  for (const q of [e.email, e.name].filter(Boolean) as string[]) {
    try {
      const j = await api.get(`/hr/v1.0/employees?${new URLSearchParams({ searchQuery: q, limit: "10" })}`);
      for (const x of (j?.data ?? []) as { id: number; firstName?: string; lastName?: string; email?: string; userName?: string; jobTitle?: string }[])
        seen.set(Number(x.id), { id: Number(x.id), name: `${x.firstName ?? ""} ${x.lastName ?? ""}`.trim(), detail: [x.email || x.userName, x.jobTitle].filter(Boolean).join(" · ") });
    } catch {}
  }
  return [...seen.values()].slice(0, 8);
}

// ── Tripletex ───────────────────────────────────────────────────────────────
function ttxRows(e: Employee, c: NonNullable<SyncChoices["tripletex"]>, deps: { id: number; name: string }[], snap: Snap | null): Row[] {
  const { firstName, lastName } = splitName(e.name);
  const a = parseAddr(e.address);
  const rows: [string, string, string][] = [
    ["firstName", "Fornavn", firstName],
    ["lastName", "Etternavn", lastName],
    ["email", "E-post", e.email ?? ""],
    ["phone", "Mobil", phoneNo(e.phone)],
    ["address", "Adresse", [a.street, [a.zip, a.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    ["birthDate", "Fødselsdato", fmtD(e.birthDate)],
    ["department", "Avdeling", deps.find((d) => d.id === c.departmentId)?.name ?? ""],
    ["startDate", "Ansettelse fra", fmtD(e.startDate)],
    ["endDate", "Ansettelse til", fmtD(e.endDate)],
    ["form", "Ansettelsesform", e.employment === "midlertidig" ? "Midlertidig" : "Fast"],
    ["percent", "Stillingsprosent", e.percent ? `${String(e.percent).replace(".", ",")} %` : ""],
    ["pay", e.payType === "maaned" ? "Årslønn" : "Timelønn", e.pay ? `kr ${(e.payType === "maaned" ? e.pay * 12 : e.pay).toLocaleString("nb-NO")}` : ""],
    ["scheme", "Arbeidstidsordning", SCHEMES[c.scheme ?? ""] ?? ""],
    ["occupationCode", "Yrkeskode", c.occupationCode ?? ""],
  ];
  return rows.filter((r) => r[2]).map(([key, label, value]) => ({ key, label, value, changed: !snap || snap[key] !== value }));
}

async function ttxDepartments(orgId: number) {
  try {
    const j = await ttx(orgId, "GET", `/department?${new URLSearchParams({ fields: "id,name,departmentNumber", count: "200" })}`);
    return ((j?.values ?? []) as { id: number; name: string; departmentNumber?: string }[]).map((d) => ({ id: d.id, name: d.departmentNumber ? `${d.departmentNumber} ${d.name}` : d.name }));
  } catch { return []; }
}

export async function ttxSearch(orgId: number, e: Employee): Promise<Candidate[]> {
  const { firstName, lastName } = splitName(e.name);
  const seen = new Map<number, Candidate>();
  const tries: Record<string, string>[] = [];
  if (e.email) tries.push({ email: e.email });
  tries.push({ firstName, lastName });
  for (const t of tries) {
    try {
      const j = await ttx(orgId, "GET", `/employee?${new URLSearchParams({ ...t, fields: "id,firstName,lastName,email,dateOfBirth,employeeNumber", count: "10" })}`);
      for (const x of (j?.values ?? []) as { id: number; firstName?: string; lastName?: string; email?: string; dateOfBirth?: string; employeeNumber?: string }[])
        seen.set(x.id, { id: x.id, name: `${x.firstName ?? ""} ${x.lastName ?? ""}`.trim(), detail: [x.employeeNumber ? `nr. ${x.employeeNumber}` : "", x.email, x.dateOfBirth ? `f. ${fmtD(x.dateOfBirth)}` : ""].filter(Boolean).join(" · ") });
    } catch {}
  }
  return [...seen.values()].slice(0, 8);
}

const snapOf = (rows: Row[]): Snap => Object.fromEntries(rows.map((r) => [r.key, r.value]));

// ── Forhåndsvisning ─────────────────────────────────────────────────────────
export async function syncPreview(orgId: number, e: Employee, s: HrSettings) {
  const d = s.syncDefaults ?? {};
  const out: Record<string, unknown> = {};
  // Planday
  if (await plandayConnected(orgId)) {
    try {
      out.planday = await withPlanday(orgId, async (api) => {
        const { groups, warn } = await plandayGroups(api);
        const linked = e.plandayId ? Number(e.plandayId) : null;
        const candidates = linked ? [] : await plandaySearch(api, e);
        const deps = api.departments;
        const c = { action: linked ? "update" : "create", departmentId: d.pdDept && deps.some((x) => x.id === d.pdDept) ? d.pdDept : deps[0]?.id, groupIds: (d.pdGroups ?? []).filter((id) => groups.some((g) => g.id === id)) } as NonNullable<SyncChoices["planday"]>;
        const warnings = [warn].filter(Boolean);
        if (!linked && !e.email) warnings.push("Uten e-post opprettes den ansatte som utkast i Planday og må inviteres derfra senere.");
        if (linked) warnings.push("E-post, mobil, avdeling og ansattgrupper endres ikke via Restoq for ansatte som finnes i Planday – endre dem i Planday.");
        return { connected: true, linkedId: linked, candidates, departments: deps, groups, choices: c, rows: plandayRows(e, c, deps, groups, (e.sync?.planday?.snap as Snap) ?? null, !linked), lastAt: e.sync?.planday?.at ?? null, warnings };
      });
    } catch (err) {
      out.planday = { connected: true, error: err instanceof Error ? err.message : String(err) };
    }
  } else out.planday = { connected: false };
  // Tripletex: Personal matcher og oppdaterer ansatte bare mot Planday (HR_TRIPLETEX = false). Koden beholdes for senere bruk.
  const ts = HR_TRIPLETEX ? await tripletexStatus(orgId) : { connected: false, env: null };
  if (ts.connected) {
    try {
      const linked = e.tripletexId ? Number(e.tripletexId) : null;
      const [deps, candidates] = await Promise.all([ttxDepartments(orgId), linked ? Promise.resolve([]) : ttxSearch(orgId, e)]);
      const c = { action: linked ? "update" : "create", departmentId: d.ttxDept && deps.some((x) => x.id === d.ttxDept) ? d.ttxDept : deps[0]?.id ?? null, scheme: d.ttxScheme || "NOT_SHIFT", occupationCode: e.occupationCode || "" } as NonNullable<SyncChoices["tripletex"]>;
      const warnings: string[] = [];
      if (ts.env === "test") warnings.push("Regnskap er koblet til Tripletex sitt testmiljø – ingenting havner i det ekte regnskapet.");
      if (!ok(e.startDate)) warnings.push("Startdato mangler – ansettelsesforholdet kan ikke opprettes i Tripletex uten den.");
      if (!e.percent) warnings.push("Stillingsprosent mangler – den kreves i a-meldingen.");
      out.tripletex = { connected: true, env: ts.env, linkedId: linked, candidates, departments: deps, schemes: SCHEMES, choices: c, rows: ttxRows(e, c, deps, (e.sync?.tripletex?.snap as Snap) ?? null), lastAt: e.sync?.tripletex?.at ?? null, warnings };
    } catch (err) {
      out.tripletex = { connected: true, error: err instanceof Error ? err.message : String(err) };
    }
  } else out.tripletex = { connected: false };
  return out;
}

// ── Utføre ──────────────────────────────────────────────────────────────────
/** Personal bruker bare Planday for ansatte: ingen søk, kobling, henting eller oppdatering mot Tripletex */
export const HR_TRIPLETEX = false;

export type SyncResult = { system: "planday" | "tripletex"; ok: boolean; message: string; id?: number };

async function runPlanday(orgId: number, e: Employee, c: NonNullable<SyncChoices["planday"]>): Promise<SyncResult & { snap?: Snap }> {
  return withPlanday(orgId, async (api) => {
    const deps = api.departments;
    const { groups } = await plandayGroups(api);
    if (c.action === "link") {
      if (!c.linkId) throw new PlandayError("Velg hvilken ansatt i Planday det gjelder.");
      e.plandayId = c.linkId;
      return { system: "planday", ok: true, id: c.linkId, message: `Koblet til ansatt ${c.linkId} i Planday (ingenting endret der).`, snap: snapOf(plandayRows(e, c, deps, groups, null, false)) };
    }
    if (c.action === "create") {
      if (!c.departmentId) throw new PlandayError("Velg avdeling i Planday.");
      const body = plandayBody(e, c);
      if (e.email) { body.email = e.email; body.userName = e.email; }
      const ph = phoneNo(e.phone);
      if (ph) { body.cellPhone = ph; body.cellPhoneCountryCode = "NO"; }
      const j = await api.write("POST", "/hr/v1.0/employees", body);
      const id = Number(j?.data?.id);
      if (!id) throw new PlandayError("Planday svarte uten ID for den nye ansatte.");
      e.plandayId = id;
      return { system: "planday", ok: true, id, message: `Opprettet i Planday (ID ${id})${e.email ? "" : " som utkast uten e-post"}.`, snap: snapOf(plandayRows(e, c, deps, groups, null, true)) };
    }
    const id = Number(e.plandayId);
    if (!id) throw new PlandayError("Den ansatte er ikke koblet til Planday.");
    // Avdeling og grupper endres ikke ved oppdatering (Planday ville erstattet alle avdelingene den ansatte har)
    const body = plandayBody(e, c);
    delete body.departments; delete body.primaryDepartmentId; delete body.employeeGroups;
    await api.write("PUT", `/hr/v1.0/employees/${id}?useValidation=false`, body);
    return { system: "planday", ok: true, id, message: `Oppdatert i Planday (ID ${id}).`, snap: snapOf(plandayRows(e, c, deps, groups, null, false)) };
  });
}

async function occupationId(orgId: number, code: string): Promise<number | null> {
  const c = code.replace(/\D/g, "");
  if (!c) return null;
  const j = await ttx(orgId, "GET", `/employee/employment/occupationCode?${new URLSearchParams({ code: c, fields: "id,code,nameNO", count: "5" })}`);
  const v = ((j?.values ?? []) as { id: number; code: string }[]).find((x) => String(x.code) === c) ?? (j?.values ?? [])[0];
  if (!v) throw new Error(`Fant ikke yrkeskode ${c} i Tripletex.`);
  return v.id;
}

function detailsBody(e: Employee, c: NonNullable<SyncChoices["tripletex"]>, employmentId: number, date: string, occId: number | null) {
  const b: Record<string, unknown> = {
    employment: { id: employmentId }, date,
    employmentType: "ORDINARY",
    employmentForm: e.employment === "midlertidig" ? "TEMPORARY" : "PERMANENT",
    remunerationType: e.payType === "maaned" ? "MONTHLY_WAGE" : "HOURLY_WAGE",
    workingHoursScheme: SCHEMES[c.scheme ?? ""] ? c.scheme : "NOT_SHIFT",
  };
  if (e.percent) b.percentageOfFullTimeEquivalent = e.percent;
  if (e.pay) { if (e.payType === "maaned") b.annualSalary = Math.round(e.pay * 12 * 100) / 100; else b.hourlyWage = e.pay; }
  if (occId) b.occupationCode = { id: occId };
  return b;
}

async function runTripletex(orgId: number, e: Employee, c: NonNullable<SyncChoices["tripletex"]>): Promise<SyncResult & { snap?: Snap }> {
  const deps = await ttxDepartments(orgId);
  const { firstName, lastName } = splitName(e.name);
  const a = parseAddr(e.address);
  const nin = (c.nin ?? "").replace(/\D/g, "");
  const bank = (c.bank ?? "").replace(/\D/g, "");
  if (nin && nin.length !== 11) throw new Error("Fødselsnummer / D-nummer må ha 11 siffer.");
  if (bank && bank.length !== 11) throw new Error("Kontonummer må ha 11 siffer.");
  const person: Record<string, unknown> = { firstName, lastName };
  if (e.email) person.email = e.email;
  const ph = phoneNo(e.phone);
  if (ph) person.phoneNumberMobile = ph;
  if (ok(e.birthDate)) person.dateOfBirth = e.birthDate;
  if (a.street || a.zip) person.address = { addressLine1: a.street, postalCode: a.zip, city: a.city };
  if (nin) person.nationalIdentityNumber = nin;
  if (bank) person.bankAccountNumber = bank;
  if (c.departmentId) person.department = { id: c.departmentId };
  const msgs: string[] = [];

  if (c.action === "link") {
    if (!c.linkId) throw new Error("Velg hvilken ansatt i Tripletex det gjelder.");
    e.tripletexId = c.linkId;
    const emp = await ttx(orgId, "GET", `/employee/employment?${new URLSearchParams({ employeeId: String(c.linkId), fields: "id,startDate,endDate", count: "20" })}`).catch(() => null);
    const last = ((emp?.values ?? []) as { id: number; startDate: string; endDate?: string | null }[]).sort((x, y) => y.startDate.localeCompare(x.startDate))[0];
    if (last) e.tripletexEmploymentId = last.id;
    return { system: "tripletex", ok: true, id: c.linkId, message: `Koblet til ansatt ${c.linkId} i Tripletex (ingenting endret der).`, snap: snapOf(ttxRows(e, c, deps, null)) };
  }

  const occId = c.occupationCode ? await occupationId(orgId, c.occupationCode) : null;
  if (c.action === "create") {
    if (!ok(e.startDate)) throw new Error("Startdato mangler – den trengs for ansettelsesforholdet i Tripletex.");
    const j = await ttx(orgId, "POST", "/employee", JSON.stringify({ ...person, userType: "NO_ACCESS" }), { "Content-Type": "application/json" });
    const id = Number(j?.value?.id);
    if (!id) throw new Error("Tripletex svarte uten ID for den nye ansatte.");
    e.tripletexId = id;
    msgs.push(`Ansatt opprettet i Tripletex (ID ${id})`);
    try {
      const em = await ttx(orgId, "POST", "/employee/employment", JSON.stringify({ employee: { id }, startDate: e.startDate, ...(ok(e.endDate) ? { endDate: e.endDate } : {}), isMainEmployer: true }), { "Content-Type": "application/json" });
      const empId = Number(em?.value?.id);
      e.tripletexEmploymentId = empId;
      await ttx(orgId, "POST", "/employee/employment/details", JSON.stringify(detailsBody(e, c, empId, e.startDate, occId)), { "Content-Type": "application/json" });
      msgs.push("med ansettelsesforhold og stilling/lønn");
    } catch (err) {
      msgs.push(`men ansettelsesforholdet ble ikke opprettet: ${err instanceof Error ? err.message : String(err)} – fullfør i Tripletex eller prøv «Oppdater» igjen`);
      return { system: "tripletex", ok: false, id, message: msgs.join(", ") + ".", snap: undefined };
    }
    return { system: "tripletex", ok: true, id, message: msgs.join(" ") + ".", snap: snapOf(ttxRows(e, c, deps, null)) };
  }

  // Oppdatere: personopplysninger (PUT krever versjon) og nye stillingsdetaljer når stilling/lønn er endret
  const id = Number(e.tripletexId);
  if (!id) throw new Error("Den ansatte er ikke koblet til Tripletex.");
  const cur = await ttx(orgId, "GET", `/employee/${id}?fields=id,version`);
  await ttx(orgId, "PUT", `/employee/${id}`, JSON.stringify({ id, version: cur?.value?.version, ...person }), { "Content-Type": "application/json" });
  msgs.push(`Personopplysninger oppdatert i Tripletex (ID ${id})`);
  const prev = (e.sync?.tripletex?.snap ?? {}) as Snap;
  const now = snapOf(ttxRows(e, c, deps, null));
  const jobChanged = ["form", "percent", "pay", "scheme", "occupationCode"].some((k) => (prev[k] ?? "") !== (now[k] ?? ""));
  if (!e.tripletexEmploymentId && ok(e.startDate)) {
    const em = await ttx(orgId, "POST", "/employee/employment", JSON.stringify({ employee: { id }, startDate: e.startDate, ...(ok(e.endDate) ? { endDate: e.endDate } : {}), isMainEmployer: true }), { "Content-Type": "application/json" });
    e.tripletexEmploymentId = Number(em?.value?.id);
    await ttx(orgId, "POST", "/employee/employment/details", JSON.stringify(detailsBody(e, c, e.tripletexEmploymentId, e.startDate, occId)), { "Content-Type": "application/json" });
    msgs.push("ansettelsesforhold opprettet");
  } else if (e.tripletexEmploymentId) {
    if ((prev.endDate ?? "") !== (now.endDate ?? "") || (prev.startDate ?? "") !== (now.startDate ?? "")) {
      const emp = await ttx(orgId, "GET", `/employee/employment/${e.tripletexEmploymentId}?fields=id,version`);
      await ttx(orgId, "PUT", `/employee/employment/${e.tripletexEmploymentId}`, JSON.stringify({ id: e.tripletexEmploymentId, version: emp?.value?.version, ...(ok(e.startDate) ? { startDate: e.startDate } : {}), endDate: ok(e.endDate) ? e.endDate : null }), { "Content-Type": "application/json" });
      msgs.push("datoer for ansettelsesforholdet oppdatert");
    }
    if (jobChanged) {
      const date = ok(c.changeDate) ? c.changeDate : today();
      await ttx(orgId, "POST", "/employee/employment/details", JSON.stringify(detailsBody(e, c, e.tripletexEmploymentId, date, occId)), { "Content-Type": "application/json" });
      msgs.push(`ny stilling/lønn gjeldende fra ${fmtD(date)}`);
    }
  }
  return { system: "tripletex", ok: true, id, message: msgs.join(", ") + ".", snap: now };
}

export async function runSync(orgId: number, e: Employee, choices: SyncChoices, by: string) {
  const results: SyncResult[] = [];
  if (!HR_TRIPLETEX) delete choices.tripletex;
  e.sync = { ...(e.sync ?? {}) };
  for (const sys of ["planday", "tripletex"] as const) {
    const c = choices[sys];
    if (!c) continue;
    try {
      const r = sys === "planday" ? await runPlanday(orgId, e, c as NonNullable<SyncChoices["planday"]>) : await runTripletex(orgId, e, c as NonNullable<SyncChoices["tripletex"]>);
      if (r.snap) e.sync[sys] = { at: new Date().toISOString(), by, snap: r.snap };
      results.push({ system: r.system, ok: r.ok, message: r.message, id: r.id });
    } catch (err) {
      results.push({ system: sys, ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
