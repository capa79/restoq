import { getCurrentUser } from "@/lib/session";
import { getBrand } from "@/lib/brand";
import { plSafe, PL_NEUTRAL_HEAD, PL_NEUTRAL_ACCENT } from "@/lib/pl/colors";
import { canUsePl } from "@/lib/pl/store";
import { MONTHS_SHORT, budgetRows, getBudget, monthlyActuals, type BudgetRow } from "@/lib/pl/budget";

// Utskriftsvennlig budsjett (samme utseende som P/L-utskriften). ?k=1000, ?forutsetninger=0/1, ?skriv=1 åpner utskriftsdialogen.
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const hex = (c: string, fb: string) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c : fb);
const ink = (h: string) => { const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16); return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#141A18" : "#FFFFFF"; };
const nf0 = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("nb-NO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export async function GET(req: Request, ctx: { params: Promise<{ ar: string }> }) {
  const u = await getCurrentUser();
  if (!u || u.must_change_password || !(await canUsePl(u))) return new Response("Not found", { status: 404 });
  const year = Number((await ctx.params).ar);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return new Response("Not found", { status: 404 });
  const b = await getBudget(u.org_id!, year);
  if (!b) return new Response("Det finnes ikke noe budsjett for dette året.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const sp = new URL(req.url).searchParams;
  const k = sp.get("k") === "1" ? 1 : 1000;
  const opt = { forutsetninger: sp.get("forutsetninger") !== "0" && !!(b.assumptions?.length || b.comment), skriv: sp.get("skriv") === "1" };
  const { rows, lastYearMonths, changeMonths, cmpYear, vsActual } = budgetRows(b.lines, await monthlyActuals(u.org_id!), year);
  const brand = await getBrand(u.org_id!);
  // Ikke rødt i regnskapet: rødlige kundefarger byttes mot nøytrale (lib/pl/colors.ts)
  const HEAD = plSafe(hex(brand.head, "#141A18"), PL_NEUTRAL_HEAD), ACC = plSafe(hex(brand.accent, PL_NEUTRAL_ACCENT), PL_NEUTRAL_ACCENT);
  const logo = typeof brand.logo === "string" && (brand.logo.startsWith("/") || brand.logo.startsWith("data:image/")) ? brand.logo : null;
  const company = u.org_name || "";
  const fa = (v: number | null) => { if (v == null) return ""; const x = Math.round(v / k); return x === 0 ? "–" : x < 0 ? `(${nf0.format(-x)})` : nf0.format(x); };
  const fp = (v: number | null) => (v == null ? "" : `${v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} %`);
  const unit = k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr";
  const lyLbl = `${cmpYear}${lastYearMonths && lastYearMonths < 12 ? ` (${lastYearMonths} mnd)` : ""}`;
  const chgLbl = changeMonths.length && changeMonths.length < 12 ? `${MONTHS_SHORT[changeMonths[0]]}–${MONTHS_SHORT[changeMonths[changeMonths.length - 1]]}` : vsActual ? "" : `${year} mot ${cmpYear}`;
  const fc = (r: BudgetRow) => { if (r.change == null) return ""; const v = r.change; const good = r.cost ? v < 0 : v > 0; return `<span class="${Math.abs(v) < 0.05 ? "" : good ? "up" : "down"}">${v > 0 ? "+" : v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} ${r.kind === "pct" ? "pp" : "%"}</span>`; };
  const head = `<tr><th class="l">${unit}</th>${MONTHS_SHORT.map((m) => `<th>${m}</th>`).join("")}<th class="ytd">Sum ${year}</th><th>${esc(lyLbl)}<br>faktisk</th><th>${vsActual ? "Avvik faktisk<br>mot budsjett" : "Endring"}${chgLbl ? `<br>${esc(chgLbl)}` : ""}</th></tr>`;
  const row = (r: BudgetRow) => {
    if (r.kind === "section") return `<tr class="sec"><td colspan="16">${esc(r.label)}</td></tr>`;
    const f = r.kind === "pct" ? fp : fa;
    return `<tr class="${r.kind}"><td class="l">${esc(r.label)}</td>${r.values.map((v) => `<td>${f(v)}</td>`).join("")}<td class="ytd">${f(r.total)}</td><td class="ly">${f(r.lastYear)}</td><td class="chg">${fc(r)}</td></tr>`;
  };
  const q = (o: Record<string, string>) => "?" + new URLSearchParams({ k: String(k), forutsetninger: opt.forutsetninger ? "1" : "0", ...o }).toString();
  const assumptions = opt.forutsetninger ? `<section class="ass"><h3>Forutsetninger</h3>${b.comment ? `<p>${esc(b.comment)}</p>` : ""}<ul>${(b.assumptions ?? []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>${b.source === "ai" ? `<div class="note">Forslaget er laget av Claude ut fra regnskapet og kan inneholde feil.</div>` : ""}</section>` : "";
  const html = `<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Budsjett ${year} ${esc(company)}</title>
<style>
:root{--head:${HEAD};--hi:${ink(HEAD)};--acc:${ACC};--ai:${ink(ACC)}}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1c1c1c;margin:0;background:#eceae6}
.page{background:#fff;max-width:1400px;margin:18px auto;padding:22px 24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.tools{position:sticky;top:0;z-index:5;background:#1c1c1c;color:#fff;padding:10px 16px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:14px}
.tools button{background:var(--acc);color:var(--ai);border:0;border-radius:8px;padding:9px 16px;font-weight:700;font-size:14px;cursor:pointer}
.tools .opt{color:#ddd;text-decoration:none;border:1px solid #555;border-radius:8px;padding:6px 10px}.tools .opt.on{border-color:#fff;color:#fff}
.tools .hint{margin-left:auto;color:#aaa;font-size:12px}
.band{background:var(--head);color:var(--hi);padding:14px 16px;border-bottom:3px solid var(--acc);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.band h1{margin:0;font-size:18px;letter-spacing:.04em;text-transform:uppercase}.band .sub{font-size:11.5px;opacity:.85;margin-top:3px;width:100%}
.band img{max-height:40px;max-width:160px;object-fit:contain}
table{width:100%;border-collapse:collapse;font-size:8.8pt;margin-top:10px;font-variant-numeric:tabular-nums}
th,td{padding:3px 5px;text-align:right;white-space:nowrap;border-bottom:1px solid #e6e6e6}
th{background:var(--head);color:var(--hi);font-size:.92em;line-height:1.2}
th.ytd{background:var(--acc);color:var(--ai)}td.ytd{background:color-mix(in srgb,var(--acc) 10%,#fff);font-weight:700}td.ly{color:#666}
.l{text-align:left;white-space:normal;min-width:190px}
tr.sec td{background:color-mix(in srgb,var(--acc) 17%,#fff);text-align:left;font-weight:800;font-size:.85em;letter-spacing:.06em;text-transform:uppercase}
tr.sub td{font-weight:700;background:#f3f3f1}tr.tot td{font-weight:800;background:color-mix(in srgb,var(--head) 9%,#fff)}
tr.res td,tr.fin td{font-weight:800;background:var(--head);color:var(--hi)}tr.res td.ytd,tr.fin td.ytd{background:color-mix(in srgb,var(--acc) 60%,var(--head));color:#fff}
tr.fin td{border-top:2px solid var(--acc);font-size:1.05em}
tr.pct td{font-size:.85em;color:#666;font-style:italic;border-bottom-style:dotted}tr.pct td.l{padding-left:16px}
.up{color:#1a7f45;font-weight:700}.down{color:#c0392b;font-weight:700}tr.res .up,tr.fin .up{color:#8fe3b0}tr.res .down,tr.fin .down{color:#ffb4ab}
.ass{margin-top:18px;font-size:10pt;break-inside:avoid}.ass h3{font-size:12pt;margin:0 0 6px;color:var(--head);border-bottom:2px solid var(--acc);padding-bottom:3px}.ass .note{color:#777;font-size:9pt;font-style:italic}
.foot{margin-top:14px;font-size:8.5pt;color:#777}
@page{size:A4 landscape;margin:9mm}
@media print{body{background:#fff}.tools{display:none}.page{box-shadow:none;margin:0;max-width:none;padding:0}thead{display:table-header-group}tr{break-inside:avoid}}
</style></head><body>
<div class="tools"><button onclick="window.print()">Skriv ut / lagre som PDF</button>${b.assumptions?.length || b.comment ? `<a class="opt ${opt.forutsetninger ? "on" : ""}" href="${q({ forutsetninger: opt.forutsetninger ? "0" : "1" })}">${opt.forutsetninger ? "✓ " : ""}Med forutsetninger</a>` : ""}<a class="opt ${k === 1000 ? "on" : ""}" href="${q({ k: k === 1000 ? "1" : "1000" })}">${k === 1000 ? "✓ " : ""}Tusen kr</a><span class="hint">Velg «Lagre som PDF» i utskriftsvinduet for å få en PDF.</span></div>
<div class="page">
<div class="band"><div><h1>Budsjett ${year}</h1></div>${logo ? `<img src="${esc(logo)}" alt="">` : ""}<div class="sub">${esc(company)} · ${unit} · Prosent av salgsinntektene · Negative tall i parentes · ${b.source === "ai" ? "Forslag fra Claude, justert av administrator" : "Lagt inn av administrator"} · Sist endret ${esc(String(b.updatedAt).slice(0, 10))}</div></div>
<table><thead>${head}</thead><tbody>${rows.map(row).join("")}</tbody></table>
${assumptions}
<div class="foot">Laget i Restoq ${new Date().toLocaleDateString("nb-NO")} av ${esc(u.name || u.email)}. ${esc(lyLbl)} faktisk er hentet fra regnskapet som er lest inn i P/L. ${vsActual ? `Avviket viser faktiske tall mot budsjettet for månedene som er bokført${chgLbl ? ` (${esc(chgLbl)})` : ""}` : `Endringen sammenligner budsjettet med de samme månedene som har faktiske tall i ${cmpYear}${chgLbl ? ` (${esc(chgLbl)})` : ""}`}; prosentlinjene viser endring i prosentpoeng (pp).</div>
</div>
${opt.skriv ? `<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),400))</script>` : ""}
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
