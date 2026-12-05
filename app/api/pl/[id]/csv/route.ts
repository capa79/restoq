import { ID_RE, json } from "@/lib/api-auth";
import { computeStatement } from "@/lib/pl/compute";
import { buildReport, periodText, applyYoY } from "@/lib/pl/report";
import { getPl, plUser, salesAllMonths } from "@/lib/pl/store";

// Resultatregnskapet som CSV for Excel, Google Regneark eller andre systemer: semikolon som skilletegn, desimalkomma
// og UTF-8 med BOM (så Excel viser æøå riktig). ?k=1000 gir hele tusen, ?kontoer=0 bare summene.
const q = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const sp = new URL(req.url).searchParams;
  const k = sp.get("k") === "1000" ? 1000 : 1;
  const withAccounts = sp.get("kontoer") !== "0";
  const st = doc.statement; const rep = applyYoY(buildReport(st, computeStatement(st), doc.stock), await salesAllMonths(u.org_id!));
  const num = (v: number | null, pct?: boolean) => (v == null ? "" : pct ? v.toFixed(1).replace(".", ",") : String(Math.round(v / k)));
  const val = (r: { unit?: string; pct?: boolean }, v: number | null) => num(v, r.pct || r.unit === "days");
  const TYPE: Record<string, string> = { section: "Seksjon", account: "Konto", subtotal: "Sum", total: "Sum", result: "Resultat", final: "Resultat", pct: "Prosent", share: "Prosent" };
  const lines: string[] = [];
  lines.push(["Resultatregnskap", st.company || u.org_name || "", periodText(st), k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr", "Prosent i % av salgsinntektene (netto)"].map(q).join(";"));
  lines.push("");
  lines.push(["Type", "Konto", "Post", ...rep.cols.map((c) => c.label + (c.kind === "budget" ? " (budsjett)" : ""))].map(q).join(";"));
  for (const r of rep.rows) {
    if (r.kind === "account" && !withAccounts) continue;
    if (r.kind === "section") { lines.push([TYPE.section, "", r.label.toUpperCase()].map(q).join(";")); continue; }
    lines.push([r.unit === "days" ? "Dager" : TYPE[r.kind], r.account ?? "", r.label, ...r.values.map((v) => val(r, v))].map(q).join(";"));
  }
  lines.push("");
  lines.push(["Seksjon", "", "NØKKELTALL"].map(q).join(";"));
  for (const r of rep.kpis) lines.push([r.unit === "days" ? "Dager" : r.pct ? "Prosent" : "Sum", "", r.label, ...r.values.map((v) => val(r, v))].map(q).join(";"));
  const body = "﻿" + lines.join("\r\n") + "\r\n";
  const fname = `Resultatregnskap ${st.company || u.org_name || ""} ${periodText(st)}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100) + ".csv";
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
