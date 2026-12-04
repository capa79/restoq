import { audit, db } from "@/lib/db";
import { json } from "@/lib/api-auth";
import { getUiLang } from "@/lib/i18n";
import { AiCreditError, invoiceReaderEnabled } from "@/lib/invoice-reader";
import { withJob } from "@/lib/runtime";
import { plUser } from "@/lib/pl/store";
import { BUDGET_LINES, cleanLines, deleteBudget, emptyLines, getBudget, monthlyActuals, proposeBudget, putBudget, type Budget } from "@/lib/pl/budget";

export const maxDuration = 300;
const DAILY_LIMIT = 10;
const ACTION = "lagde budsjettforslag";
const yearOf = (v: unknown) => { const y = Number(v); return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : null; };

// Budsjett for et år (?ar=2027): GET for alle med P/L-tilgang; lagre, AI-forslag og slette bare for administrator.
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const year = yearOf(new URL(req.url).searchParams.get("ar")) ?? new Date().getFullYear() + 1;
  return json({ year, budget: await getBudget(u.org_id!, year), lines: BUDGET_LINES, actuals: await monthlyActuals(u.org_id!), ai: invoiceReaderEnabled() });
}

// { year, lines } lagrer budsjettet; { year, ai: true, growth, costGrowth, notes } lager et forslag med Claude (lagres som utkast)
export async function POST(req: Request) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const year = yearOf(b.year);
  if (!year) return json({ error: "Ugyldig år." }, 400);
  const by = u.name || u.email;
  if (b.ai === true) {
    if (!invoiceReaderEnabled()) return json({ error: "AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render)." }, 503);
    const used = Number((await (await db()).query("SELECT count(*)::int AS n FROM audit WHERE org_id = $1 AND action = $2 AND created_at > now() - interval '24 hours'", [u.org_id, ACTION])).rows[0].n);
    if (used >= DAILY_LIMIT) return json({ error: `Grensen på ${DAILY_LIMIT} budsjettforslag per døgn er nådd.` }, 429);
    const num = (v: unknown) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Math.max(-90, Math.min(300, Number(v))));
    const input = { growth: num(b.growth), costGrowth: num(b.costGrowth), notes: String(b.notes ?? "").slice(0, 1500) };
    try {
      const lang = await getUiLang();
      const p = await withJob(u.org_id, `Budsjettforslag ${year}`, null, () => proposeBudget(u.org_id!, year, input, lang));
      const doc: Budget = { year, lines: p.lines, source: "ai", assumptions: p.assumptions, comment: p.comment, input, updatedAt: new Date().toISOString(), updatedBy: by };
      await putBudget(u.org_id!, doc, u.id);
      await audit(u.email, ACTION, String(year), u.org_id);
      return json({ budget: doc });
    } catch (e) {
      if (e instanceof AiCreditError) return json({ error: e.message, credit: true }, 402);
      return json({ error: e instanceof Error ? e.message : "Budsjettforslaget feilet." }, 502);
    }
  }
  const prev = await getBudget(u.org_id!, year);
  const doc: Budget = { ...(prev ?? { source: "manuell" as const }), year, lines: b.lines ? cleanLines(b.lines) : prev?.lines ?? emptyLines(), source: prev?.source ?? "manuell", updatedAt: new Date().toISOString(), updatedBy: by };
  // Forutsetningene fra AI-forslaget kan fjernes eller endres
  if (Array.isArray(b.assumptions)) doc.assumptions = (b.assumptions as unknown[]).map((x) => String(x).slice(0, 300)).filter(Boolean).slice(0, 10);
  if (typeof b.comment === "string") doc.comment = b.comment.slice(0, 600);
  await putBudget(u.org_id!, doc, u.id);
  await audit(u.email, "lagret budsjett", String(year), u.org_id);
  return json({ budget: doc });
}

export async function DELETE(req: Request) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const year = yearOf(new URL(req.url).searchParams.get("ar"));
  if (!year) return json({ error: "Ugyldig år." }, 400);
  await deleteBudget(u.org_id!, year);
  await audit(u.email, "slettet budsjett", String(year), u.org_id);
  return json({ ok: true });
}
