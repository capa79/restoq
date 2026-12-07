// Hente den ansattes opplysninger fra Planday og/eller Tripletex inn i ansattregisteret (bare lesing).
// Flyt: POST /api/hr/pull med utkastet fra skjemaet → Restoq finner personen (lagret kobling, ellers søk på e-post og navn;
// ved flere treff velger brukeren) → svaret har én rad per felt med verdien i Restoq, Planday og Tripletex. Brukeren
// velger kilde per rad når verdiene er ulike, og skjemaet fylles – ingenting lagres før brukeren lagrer den ansatte.
// Fødselsnummer og kontonummer hentes aldri.
import { withPlanday } from "../planday";
import { tripletexStatus, ttx } from "../tripletex";
import { plandayConnected } from "./check";
import { HR_TRIPLETEX, phoneNo, plandaySearch, ttxSearch, type Candidate } from "./sync";
import type { Employee } from "./types";
import { getSettings } from "./store";

export type Src = "planday" | "tripletex";
/** Feltene som kan hentes. «pay» setter både lønnsform og beløp. */
export type Vals = Partial<{ name: string; email: string; phone: string; address: string; birthDate: string; startDate: string; endDate: string; position: string; employment: "fast" | "midlertidig"; percent: number; hoursWeek: number; pay: { payType: "time" | "maaned"; pay: number }; occupationCode: string }>;
export type Side = { connected: boolean; id?: number | null; employmentId?: number | null; candidates?: Candidate[]; values?: Vals; error?: string; note?: string };

const iso = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "");
const str = (s: unknown) => (typeof s === "string" ? s.trim() : "");
const addr = (street: string, zip: string, city: string) => [street, [zip, city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());

/** Velg én kandidat automatisk bare når e-posten stemmer eksakt og det er ett treff */
function autoPick(c: Candidate[], email?: string) {
  if (!email) return null;
  const hit = c.filter((x) => x.detail.toLowerCase().split(" · ").includes(email.trim().toLowerCase()));
  return hit.length === 1 ? hit[0].id : null;
}

/** Planday-ansatt → feltene i ansattkortet. workHours i Planday er timer per måned; omregnes til timer per uke (× 12 / 52)
 *  og stillingsprosent ut fra timer i 100 % stilling (Innstillinger → Arbeidsavtalen, standard 37,5). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPlanday(x: any, fullTime: number): Vals {
  const prefix = str(x.cellPhoneCountryPrefix).replace(/^\+?/, "+");
  const cell = str(x.cellPhone);
  const month = Number(x.workHours);
  const week = month > 0 ? Math.round(((month * 12) / 52) * 100) / 100 : 0;
  return {
    name: `${str(x.firstName)} ${str(x.lastName)}`.trim(),
    email: str(x.email) || (str(x.userName).includes("@") ? str(x.userName) : ""),
    phone: cell ? (prefix.length > 1 && !cell.startsWith("+") ? `${prefix} ${cell}` : cell) : "",
    address: addr([str(x.street1), str(x.street2)].filter(Boolean).join(" "), str(x.zip), str(x.city)),
    birthDate: iso(x.birthDate),
    startDate: iso(x.hiredFrom ?? x.hiredDate),
    position: str(x.jobTitle),
    ...(week ? { hoursWeek: week, percent: Math.round((week / (fullTime || 37.5)) * 1000) / 10 } : {}),
  };
}

type PdApi = { get: (path: string) => Promise<any>; scopes?: string[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Leser én ansatt i Planday. Fødselsdato er et «spesialfelt» (krever tilgangen birthdate:read og ?special=BirthDate);
 *  timelønn kommer fra Pay API (payrates:read). Mangler appen tilgangen, hentes resten likevel, med en merknad. */
async function readPd(api: PdApi, id: number, fullTime: number): Promise<{ values: Vals; notes: string[] }> {
  const notes: string[] = [];
  // Hva tokenet faktisk har lov til (tom liste = ukjent). Gir presis forklaring i stedet for gjetting.
  const sc = api.scopes ?? [];
  const lacks = (scope: string) => sc.length > 0 && !sc.includes(scope);
  const why = (scope: string, err?: unknown) => lacks(scope)
    ? `tokenet Restoq bruker har ikke tilgangen «${scope}». Tilgangene følger tokenet fra da appen ble koblet til i Planday – koble Restoq-appen til på nytt i Planday (Innstillinger → API-tilgang) og lim inn det nye tokenet i Restoq (Innstillinger → Planday).`
    : err ? `Planday svarte: ${err instanceof Error ? err.message : String(err)}` : "";
  let x;
  try { x = (await api.get(`/hr/v1.0/employees/${id}?special=BirthDate`))?.data; }
  catch (err) { x = (await api.get(`/hr/v1.0/employees/${id}`))?.data; notes.push(`Fødselsdato kunne ikke hentes: ${why("birthdate:read", err)}`); }
  const values = mapPlanday(x ?? {}, fullTime);
  if (!values.birthDate && !notes.length) notes.push(lacks("birthdate:read") ? `Fødselsdato kom ikke med: ${why("birthdate:read")}` : "Fødselsdato kom ikke med fra Planday – den er trolig ikke registrert på den ansatte i Planday.");
  try {
    const r = await api.get(`/pay/v1.0/payrates/employees/${id}`);
    const list = (Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []) as { rate?: number; wageType?: string; validTo?: string | null }[];
    const now = today();
    const rates = [...new Set(list.filter((p) => p.wageType === "HourlyRate" && Number(p.rate) > 0 && (!p.validTo || iso(p.validTo) >= now)).map((p) => Number(p.rate)))];
    if (rates.length) {
      values.pay = { payType: "time", pay: Math.max(...rates) };
      if (rates.length > 1) notes.push(`Ulike timesatser per ansattgruppe i Planday (${rates.join(", ")}) – høyeste er foreslått.`);
    }
  } catch (err) { notes.push(`Timelønn kunne ikke hentes: ${why("payrates:read", err)}${(err as { status?: number })?.status === 404 ? " (404 kan bety at lønnsmodulen ikke er aktiv i Planday, eller at den ansatte ikke har timesats der)" : ""}`); }
  return { values, notes };
}
const fullTimeOf = async (orgId: number) => Number((await getSettings(orgId)).contract?.fullTime) || 37.5;

/** Henter opplysningene for flere Planday-ansatte i én økt (import og «Oppdater ansattkort fra Planday»). Leser bare. */
export async function plandayMany(orgId: number, ids: number[]): Promise<Map<number, Vals | { error: string }>> {
  const out = new Map<number, Vals | { error: string }>();
  if (!ids.length || !(await plandayConnected(orgId))) return out;
  const ft = await fullTimeOf(orgId);
  await withPlanday(orgId, async (api) => {
    for (const id of ids.slice(0, 300)) {
      try { out.set(id, (await readPd(api, id, ft)).values); }
      catch (err) { out.set(id, { error: err instanceof Error ? err.message : String(err) }); }
    }
  });
  return out;
}

async function fromPlanday(orgId: number, e: Partial<Employee>, pick?: number | null): Promise<Side> {
  if (!(await plandayConnected(orgId))) return { connected: false };
  try {
    return await withPlanday(orgId, async (api) => {
      let id = pick ?? (e.plandayId ? Number(e.plandayId) : null);
      let candidates: Candidate[] = [];
      if (!id) {
        if (!e.name && !e.email) return { connected: true, candidates: [], note: "Fyll inn navn eller e-post, så søker Restoq etter personen." };
        candidates = await plandaySearch(api, e as Employee);
        id = autoPick(candidates, e.email);
        if (!id) return { connected: true, candidates, note: candidates.length ? "Velg hvem det er i Planday." : "Fant ingen med samme navn eller e-post i Planday." };
      }
      const r = await readPd(api, id, await fullTimeOf(orgId));
      return { connected: true, id, candidates, values: r.values, ...(r.notes.length ? { note: r.notes.join(" ") } : {}) };
    });
  } catch (err) { return { connected: true, error: err instanceof Error ? err.message : String(err) }; }
}

type TtxDetails = { date?: string; employmentForm?: string; remunerationType?: string; percentageOfFullTimeEquivalent?: number; hourlyWage?: number; annualSalary?: number; occupationCode?: { code?: string } | null };
async function fromTripletex(orgId: number, e: Partial<Employee>, pick?: number | null): Promise<Side> {
  if (!HR_TRIPLETEX || !(await tripletexStatus(orgId)).connected) return { connected: false };
  try {
    let id = pick ?? (e.tripletexId ? Number(e.tripletexId) : null);
    let candidates: Candidate[] = [];
    if (!id) {
      if (!e.name && !e.email) return { connected: true, candidates: [], note: "Fyll inn navn eller e-post, så søker Restoq etter personen." };
      candidates = await ttxSearch(orgId, { name: e.name ?? "", email: e.email } as Employee);
      id = autoPick(candidates, e.email);
      if (!id) return { connected: true, candidates, note: candidates.length ? "Velg hvem det er i Tripletex." : "Fant ingen med samme navn eller e-post i Tripletex." };
    }
    // Bare feltene under – aldri fødselsnummer eller kontonummer
    const p = (await ttx(orgId, "GET", `/employee/${id}?${new URLSearchParams({ fields: "id,firstName,lastName,email,phoneNumberMobile,dateOfBirth,address(addressLine1,postalCode,city)" })}`))?.value ?? {};
    const v: Vals = {
      name: `${str(p.firstName)} ${str(p.lastName)}`.trim(),
      email: str(p.email),
      phone: str(p.phoneNumberMobile),
      address: addr(str(p.address?.addressLine1), str(p.address?.postalCode), str(p.address?.city)),
      birthDate: iso(p.dateOfBirth),
    };
    let employmentId: number | null = null;
    try {
      const em = await ttx(orgId, "GET", `/employee/employment?${new URLSearchParams({ employeeId: String(id), fields: "id,startDate,endDate,employmentDetails(date,employmentForm,remunerationType,percentageOfFullTimeEquivalent,hourlyWage,annualSalary,occupationCode(code))", count: "20" })}`);
      const list = ((em?.values ?? []) as { id: number; startDate?: string; endDate?: string | null; employmentDetails?: TtxDetails[] }[]).sort((a, b) => str(b.startDate).localeCompare(str(a.startDate)));
      const last = list[0];
      if (last) {
        employmentId = last.id;
        v.startDate = iso(last.startDate);
        v.endDate = iso(last.endDate ?? "");
        const t = today();
        const dets = (last.employmentDetails ?? []).filter((d) => !d.date || d.date <= t).sort((a, b) => str(b.date).localeCompare(str(a.date)));
        const d = dets[0] ?? (last.employmentDetails ?? [])[0];
        if (d) {
          if (d.employmentForm === "TEMPORARY") v.employment = "midlertidig"; else if (d.employmentForm === "PERMANENT") v.employment = "fast";
          if (Number(d.percentageOfFullTimeEquivalent) > 0) v.percent = Number(d.percentageOfFullTimeEquivalent);
          if (d.remunerationType === "MONTHLY_WAGE" && Number(d.annualSalary) > 0) v.pay = { payType: "maaned", pay: Math.round((Number(d.annualSalary) / 12) * 100) / 100 };
          else if (Number(d.hourlyWage) > 0) v.pay = { payType: "time", pay: Number(d.hourlyWage) };
          if (d.occupationCode?.code) v.occupationCode = String(d.occupationCode.code);
        }
      }
    } catch { /* uten ansettelsesforhold: bare personopplysningene */ }
    return { connected: true, id, employmentId, candidates, values: v };
  } catch (err) { return { connected: true, error: err instanceof Error ? err.message : String(err) }; }
}

const ALL_FIELDS: { key: keyof Vals; label: string }[] = [
  { key: "name", label: "Navn" }, { key: "email", label: "E-post" }, { key: "phone", label: "Mobil" }, { key: "address", label: "Adresse" },
  { key: "birthDate", label: "Fødselsdato" }, { key: "position", label: "Stilling" }, { key: "startDate", label: "Startdato" }, { key: "endDate", label: "Sluttdato" },
  { key: "employment", label: "Ansettelsesform" }, { key: "percent", label: "Stillingsprosent" }, { key: "hoursWeek", label: "Timer per uke" }, { key: "pay", label: "Lønn" }, { key: "occupationCode", label: "Yrkeskode" },
];
/** Planday-feltene: profilen (HR API), timer per måned (workHours → timer per uke og stillingsprosent) og timelønn (Pay API) */
const PD_KEYS = new Set<keyof Vals>(["name", "email", "phone", "address", "birthDate", "startDate", "position", "percent", "hoursWeek", "pay"]);
export const FIELDS = HR_TRIPLETEX ? ALL_FIELDS : ALL_FIELDS.filter((f) => PD_KEYS.has(f.key));

/** Sammenligningsnøkkel: like verdier i ulik skrivemåte regnes som like */
export function norm(key: keyof Vals, v: unknown): string {
  if (v == null || v === "") return "";
  if (key === "pay") { const p = v as { payType: string; pay: number }; return `${p.payType}:${Math.round(Number(p.pay) * 100)}`; }
  if (key === "phone") return phoneNo(String(v));
  if (key === "percent" || key === "hoursWeek") return String(Math.round(Number(v) * 100) / 100);
  return String(v).toLowerCase().replace(/[\s,.]+/g, " ").trim();
}

export async function pullPreview(orgId: number, e: Partial<Employee>, pick: { planday?: number | null; tripletex?: number | null }) {
  const [planday, tripletex] = await Promise.all([fromPlanday(orgId, e, pick.planday), fromTripletex(orgId, e, pick.tripletex)]);
  return { planday, tripletex, fields: FIELDS };
}
