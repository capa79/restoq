import { json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { requirePassword } from "@/lib/reauth";
import { getEmployee, getSettings, hrUser, putEmployee, putSettings } from "@/lib/hr/store";
import { HR_TRIPLETEX, runSync, SCHEMES, syncPreview, type SyncChoices } from "@/lib/hr/sync";
import { withWriteScope } from "@/lib/write-guard";

export const maxDuration = 90;

/** Forhåndsvisning: hva som vil bli sendt til Planday og Tripletex, mulige dubletter og valg */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, false, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  return json(await syncPreview(u.org_id!, e, await getSettings(u.org_id!)));
}

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x) : undefined; };
const act = (v: unknown) => (v === "create" || v === "update" || v === "link" ? v : null);

/** Oppretter, kobler eller oppdaterer den ansatte i Planday og/eller Tripletex etter bekreftelse med passord.
 *  Body: {password, planday?: {action, linkId?, departmentId?, groupIds?}, tripletex?: {action, linkId?, departmentId?, scheme?, nin?, bank?, occupationCode?, changeDate?}} */
async function postHandler(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await hrUser(req, true, ["ansatte", "kontrakt"]);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const e = await getEmployee(u.org_id!, id);
  if (!e) return json({ error: "Fant ikke den ansatte." }, 404);
  const b = (await req.json().catch(() => null)) as Record<string, Record<string, unknown> | unknown> | null;
  if (!b) return json({ error: "Ugyldig forespørsel." }, 400);
  const choices: SyncChoices = {};
  const pd = b.planday as Record<string, unknown> | undefined;
  if (pd && act(pd.action)) choices.planday = { action: act(pd.action)!, linkId: n(pd.linkId), departmentId: n(pd.departmentId), groupIds: Array.isArray(pd.groupIds) ? (pd.groupIds as unknown[]).map(n).filter((x): x is number => !!x).slice(0, 20) : [] };
  const tx = b.tripletex as Record<string, unknown> | undefined;
  if (tx && act(tx.action)) choices.tripletex = {
    action: act(tx.action)!, linkId: n(tx.linkId), departmentId: n(tx.departmentId) ?? null,
    scheme: typeof tx.scheme === "string" && SCHEMES[tx.scheme] ? tx.scheme : "NOT_SHIFT",
    nin: typeof tx.nin === "string" ? tx.nin.slice(0, 20) : "", bank: typeof tx.bank === "string" ? tx.bank.slice(0, 20) : "",
    occupationCode: typeof tx.occupationCode === "string" ? tx.occupationCode.replace(/\D/g, "").slice(0, 7) : "",
    changeDate: typeof tx.changeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tx.changeDate) ? tx.changeDate : undefined,
  };
  if (!HR_TRIPLETEX) delete choices.tripletex; // Personal oppdaterer bare Planday
  if (!choices.planday && !choices.tripletex) return json({ error: "Velg Planday." }, 400);
  const verb = { create: "opprette", update: "endre", link: "koble til (ingen endring)" } as const;
  const what = [choices.planday && `${verb[choices.planday.action]} ${e.name} i Planday`, choices.tripletex && `${verb[choices.tripletex.action]} ${e.name} i Tripletex`].filter(Boolean).join(" og ");
  const denied = await requirePassword(u, b.password, what);
  if (denied) return denied;

  if (choices.tripletex?.occupationCode) e.occupationCode = choices.tripletex.occupationCode;
  const results = await runSync(u.org_id!, e, choices, u.email);
  e.updatedAt = new Date().toISOString();
  e.updatedBy = u.email;
  await putEmployee(u.org_id!, e, u.id);
  // Husk valgene til neste gang
  const s = await getSettings(u.org_id!);
  s.syncDefaults = {
    ...(s.syncDefaults ?? {}),
    ...(choices.planday?.action === "create" ? { pdDept: choices.planday.departmentId, pdGroups: choices.planday.groupIds } : {}),
    ...(choices.tripletex ? { ttxDept: choices.tripletex.departmentId ?? null, ttxScheme: choices.tripletex.scheme } : {}),
  };
  await putSettings(u.org_id!, s, u.id);
  // Fødselsnummer og kontonummer logges ikke
  await audit(u.email, `Personal: ${what}`, `${e.name}: ${results.map((r) => `${r.system} ${r.ok ? "ok" : "feilet"}`).join(", ")}`, u.org_id);
  return json({ results, employee: e });
}

/** Skriving mot Tripletex/Planday åpnes først når passordet er bekreftet i denne forespørselen (lib/write-guard.ts) */
export const POST = withWriteScope(postHandler);
