import { json } from "@/lib/api-auth";
import { plUser } from "@/lib/pl/store";
import { MONTHS_SHORT, budgetRows, getBudget, monthlyActuals } from "@/lib/pl/budget";

// Budsjettet som CSV (semikolon, desimalkomma, UTF-8 med BOM). ?ar=2027, ?k=1000 gir hele tusen.
const q = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const year = Number(sp.get("ar"));
  const b = Number.isInteger(year) ? await getBudget(u.org_id!, year) : null;
  if (!b) return json({ error: "Fant ikke budsjettet." }, 404);
  const k = sp.get("k") === "1000" ? 1000 : 1;
  const { rows, lastYearMonths, changeMonths, cmpYear, vsActual } = budgetRows(b.lines, await monthlyActuals(u.org_id!), year);
  const num = (v: number | null, pct: boolean) => (v == null ? "" : pct ? v.toFixed(1).replace(".", ",") : String(Math.round(v / k)));
  const TYPE = { section: "Seksjon", sub: "Post", tot: "Sum", res: "Resultat", fin: "Resultat", pct: "Prosent" } as const;
  const out: string[] = [];
  out.push([`Budsjett ${year}`, u.org_name || "", k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr", "Prosent i % av salgsinntektene"].map(q).join(";"));
  out.push("");
  out.push(["Type", "Post", ...MONTHS_SHORT, `Sum ${year}`, `Faktisk ${cmpYear}${lastYearMonths && lastYearMonths < 12 ? ` (${lastYearMonths} mnd)` : ""}`, `${vsActual ? "Avvik faktisk mot budsjett" : "Endring"}${changeMonths.length && changeMonths.length < 12 ? ` ${MONTHS_SHORT[changeMonths[0]]}–${MONTHS_SHORT[changeMonths[changeMonths.length - 1]]}` : ""} (% / pp)`].map(q).join(";"));
  for (const r of rows) {
    if (r.kind === "section") { out.push([TYPE.section, r.label.toUpperCase()].map(q).join(";")); continue; }
    const pct = r.kind === "pct";
    out.push([TYPE[r.kind], r.label, ...r.values.map((v) => num(v, pct)), num(r.total, pct), num(r.lastYear, pct), r.change == null ? "" : r.change.toFixed(1).replace(".", ",")].map(q).join(";"));
  }
  if (b.assumptions?.length || b.comment) { out.push(""); out.push(["Seksjon", "FORUTSETNINGER"].map(q).join(";")); if (b.comment) out.push(["Kommentar", b.comment].map(q).join(";")); for (const a of b.assumptions ?? []) out.push(["Forutsetning", a].map(q).join(";")); }
  const fname = `Budsjett ${year} ${u.org_name || ""}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100) + ".csv";
  return new Response("﻿" + out.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
