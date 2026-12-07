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

export type Src = "planday" | "tripletex";
/** Feltene som kan hentes. «pay» setter både lønnsform og beløp. */
export type Vals = Partial<{ name: string; email: string; phone: string; address: string; birthDate: string; startDate: string; endDate: string; position: string; employment: "fast" | "midlertidig"; percent: number; pay: { payType: "time" | "maaned"; pay: number }; occupationCode: string }>;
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

/** Planday-ansatt → feltene i ansattkortet */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPlanday(x: any): Vals {
  const cc = str(x.cellPhoneCountryCode ?? x.cellPhoneCountryId);
  const cell = str(x.cellPhone);
  return {
    name: `${str(x.firstName)} ${str(x.lastName)}`.trim(),
    email: str(x.email) || (str(x.userName).includes("@") ? str(x.userName) : ""),
    phone: cell ? (cc && /^\+?\d+$/.test(cc) && !cell.startsWith("+") ? `+${cc.replace(/^\+/, "")} ${cell}` : cell) : "",
    address: addr(str(x.street1), str(x.zip), str(x.city)),
    birthDate: iso(x.birthDate),
    startDate: iso(x.hiredFrom ?? x.hiredDate),
    position: str(x.jobTitle),
  };
}

/** Henter opplysningene for flere Planday-ansatte i én økt (import og «Oppdater ansattkort fra Planday»). Leser bare. */
export async function plandayMany(orgId: number, ids: number[]): Promise<Map<number, Vals | { error: string }>> {
  const out = new Map<number, Vals | { error: string }>();
  if (!ids.length || !(await plandayConnected(orgId))) return out;
  await withPlanday(orgId, async (api) => {
    for (const id of ids.slice(0, 300)) {
      try { out.set(id, mapPlanday((await api.get(`/hr/v1.0/employees/${id}`))?.data ?? {})); }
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
      const v = mapPlanday((await api.get(`/hr/v1.0/employees/${id}`))?.data ?? {});
      return { connected: true, id, candidates, values: v };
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
  { key: "employment", label: "Ansettelsesform" }, { key: "percent", label: "Stillingsprosent" }, { key: "pay", label: "Lønn" }, { key: "occupationCode", label: "Yrkeskode" },
];
/** Planday-feltene (Planday har ikke lønn, stillingsprosent eller ansettelsesform i ansattprofilen) */
const PD_KEYS = new Set<keyof Vals>(["name", "email", "phone", "address", "birthDate", "startDate", "position"]);
export const FIELDS = HR_TRIPLETEX ? ALL_FIELDS : ALL_FIELDS.filter((f) => PD_KEYS.has(f.key));

/** Sammenligningsnøkkel: like verdier i ulik skrivemåte regnes som like */
export function norm(key: keyof Vals, v: unknown): string {
  if (v == null || v === "") return "";
  if (key === "pay") { const p = v as { payType: string; pay: number }; return `${p.payType}:${Math.round(Number(p.pay) * 100)}`; }
  if (key === "phone") return phoneNo(String(v));
  if (key === "percent") return String(Math.round(Number(v) * 100) / 100);
  return String(v).toLowerCase().replace(/[\s,.]+/g, " ").trim();
}

export async function pullPreview(orgId: number, e: Partial<Employee>, pick: { planday?: number | null; tripletex?: number | null }) {
  const [planday, tripletex] = await Promise.all([fromPlanday(orgId, e, pick.planday), fromTripletex(orgId, e, pick.tripletex)]);
  return { planday, tripletex, fields: FIELDS };
}
