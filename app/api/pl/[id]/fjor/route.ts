import { ID_RE, json } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { tripletexStatus } from "@/lib/tripletex";
import { computeStatement } from "@/lib/pl/compute";
import { buildReport, type Report } from "@/lib/pl/report";
import { getPl, getPlSettings, PL_COL, plUser, type PlDoc } from "@/lib/pl/store";
import { statementFromTripletex } from "@/lib/pl/tripletex";

// Fjorårets tall for de samme månedene som regnskapet dekker (justert: bare de samme månedene sammenlignes).
// Hentes først fra andre innleste regnskap; måneder som mangler hentes fra Tripletex når det er koblet til (bufret i 24 timer).
const KEYS = ["salg", "varekost", "lonn", "bruttofortjeneste", "ebitda", "driftsresultat", "resultat_for_skatt"] as const;
type Month = Record<(typeof KEYS)[number], number>;
const SUM_KINDS = new Set(["subtotal", "total", "result", "final"]);

function monthlyValues(rep: Report): Record<string, Month> {
  const out: Record<string, Month> = {};
  rep.cols.forEach((c, i) => {
    if (c.kind !== "actual" || !/^\d{4}-\d{2}$/.test(c.key)) return;
    const m = {} as Month;
    for (const k of KEYS) { const r = rep.rows.find((x) => x.key === k && SUM_KINDS.has(x.kind)); m[k] = Math.round(r?.values[i] ?? 0); }
    out[c.key] = m;
  });
  return out;
}
const prevYear = (k: string) => `${+k.slice(0, 4) - 1}${k.slice(4)}`;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const rep = buildReport(doc.statement, computeStatement(doc.statement), doc.stock);
  const want = rep.cols.filter((c) => c.kind === "actual" && /^\d{4}-\d{2}$/.test(c.key)).map((c) => prevYear(c.key));
  if (!want.length) return json({ months: {}, source: {} });

  const p = await db();
  const months: Record<string, Month> = {};
  const src: Record<string, "pl" | "tripletex"> = {};
  // 1) Andre innleste regnskap (nyeste vinner)
  const { rows } = await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 ORDER BY updated_at ASC", [u.org_id, PL_COL]);
  for (const r of rows) {
    const d = r.data as PlDoc;
    const mv = monthlyValues(buildReport(d.statement, computeStatement(d.statement), d.stock));
    for (const k of want) if (mv[k] && mv[k].salg) { months[k] = mv[k]; src[k] = "pl"; }
  }
  // 2) Resten fra Tripletex
  const missing = want.filter((k) => !months[k]).sort();
  let ttxError: string | null = null; let checked = !missing.length;
  if (missing.length) {
    const tt = await tripletexStatus(u.org_id!).catch(() => null);
    if (tt?.connected) {
      checked = true;
      const from = missing[0], to = missing[missing.length - 1];
      const cacheId = `${from}_${to}`;
      const c = (await p.query("SELECT data, updated_at FROM docs WHERE org_id = $1 AND col = 'plfjor' AND id = $2", [u.org_id, cacheId])).rows[0];
      let mv: Record<string, Month> | null = c && Date.now() - new Date(c.updated_at).getTime() < 24 * 3600_000 ? (c.data as Record<string, Month>) : null;
      if (!mv) {
        try {
          const st = await statementFromTripletex(u.org_id!, from, to, "");
          mv = monthlyValues(buildReport(st, computeStatement(st), undefined));
        } catch (e) {
          mv = {}; ttxError = e instanceof Error ? e.message : "Kunne ikke hente fra Tripletex.";
        }
        if (!ttxError) await p.query(
          `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'plfjor', $2, $3, now())
           ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [u.org_id, cacheId, JSON.stringify(mv)]);
      }
      for (const k of missing) if (mv[k] && mv[k].salg) { months[k] = mv[k]; src[k] = "tripletex"; }
    }
  }
  // Første måned med vanlig drift i fjor: første måned med minst 20 % av den høyeste månedsomsetningen.
  // Små beløp før det (testsalg, arrangementer før åpning) regnes ikke som drift og sammenlignes ikke.
  const found = want.filter((k) => months[k]).sort(); const first = [...want].sort()[0];
  const top = Math.max(0, ...found.map((k) => months[k].salg));
  const firstOp = found.find((k) => months[k].salg >= top * 0.2);
  // Åpningsmåned lagt inn av administrator går foran anslaget
  const opened = (await getPlSettings(u.org_id!)).opened ?? null;
  const auto = firstOp && firstOp > first && checked && !ttxError ? firstOp : null;
  const started = opened ? (opened > first ? opened : null) : auto;
  if (started) for (const k of found) if (k < started) { delete months[k]; delete src[k]; }
  return json({ months, source: src, error: ttxError, started, opened, auto });
}
