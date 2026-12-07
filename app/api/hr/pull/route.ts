import { json } from "@/lib/api-auth";
import { pullPreview } from "@/lib/hr/pull";
import { hrUser } from "@/lib/hr/store";

/** Henter den ansattes opplysninger fra Planday og Tripletex til sammenligning (leser bare, lagrer ingenting). */
export async function POST(req: Request) {
  const u = await hrUser(req, false, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as { employee?: Record<string, unknown>; planday?: unknown; tripletex?: unknown };
  const o = b.employee ?? {};
  const s = (x: unknown, n: number) => (typeof x === "string" ? x.trim().slice(0, n) : "");
  const id = (x: unknown) => { const n = Number(x); return Number.isInteger(n) && n > 0 && n < 1e12 ? n : null; };
  const e = { name: s(o.name, 160), email: s(o.email, 200), plandayId: id(o.plandayId), tripletexId: id(o.tripletexId) };
  try { return json(await pullPreview(u.org_id!, e, { planday: id(b.planday), tripletex: id(b.tripletex) })); }
  catch (err) { return json({ error: err instanceof Error ? err.message : "Kunne ikke hente." }, 502); }
}
