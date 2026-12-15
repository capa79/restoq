import { json } from "@/lib/api-auth";
import { IduraError, iduraEnabled } from "@/lib/idura";
import { cancelSigning, hideLinks, refreshSigning, startSigning } from "@/lib/hr/signing";
import { getEmployee, hrUser } from "@/lib/hr/store";

export const maxDuration = 60;

const err = (e: unknown) => json({ error: e instanceof Error ? e.message : "Signeringen feilet." }, e instanceof IduraError ? 400 : 502);

/** Send til signering med BankID. Body: { emp, doc: "kontrakt" | "sondag", lang?, reason?, allmenngjort? } */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { emp?: string; doc?: string; lang?: string; reason?: string; allmenngjort?: boolean };
  const doc = b.doc === "sondag" ? "sondag" : b.doc === "kontrakt" ? "kontrakt" : null;
  if (!doc || typeof b.emp !== "string") return json({ error: "Ugyldig forespørsel." }, 400);
  const u = await hrUser(req, true, doc === "kontrakt" ? ["kontrakt"] : ["kontroll", "ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  if (!iduraEnabled()) return json({ error: "Signering med BankID er ikke satt opp ennå (IDURA_CLIENT_ID og IDURA_CLIENT_SECRET i Render)." }, 503);
  try {
    const r = await startSigning(u.org_id!, { id: u.id, email: u.email, name: u.name }, b.emp, doc, { lang: b.lang as never, reason: typeof b.reason === "string" ? b.reason.slice(0, 600) : undefined, allmenngjort: b.allmenngjort === true });
    return json({ signing: r.signing, employee: hideLinks(r.employee, u.email) });
  } catch (e) { return err(e); }
}

/** Hent status fra Idura for den ansattes åpne signeringer: ?emp= */
export async function GET(req: Request) {
  const u = await hrUser(req, false, ["kontroll", "ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const id = new URL(req.url).searchParams.get("emp") ?? "";
  let e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  for (const s of (e.signings ?? []).filter((x) => x.status === "open")) e = (await refreshSigning(u.org_id!, e.id, s.id)) ?? e;
  return json({ employee: hideLinks(e!, u.email) });
}

/** Trekk tilbake: ?emp=&id= */
export async function DELETE(req: Request) {
  const u = await hrUser(req, true, ["kontroll", "ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const q = new URL(req.url).searchParams;
  try { return json({ employee: hideLinks(await cancelSigning(u.org_id!, { id: u.id, email: u.email }, q.get("emp") ?? "", q.get("id") ?? ""), u.email) }); }
  catch (e) { return err(e); }
}
