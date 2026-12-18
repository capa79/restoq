import { getCurrentUser } from "@/lib/session";
import { getBrand } from "@/lib/brand";
import { plSafe, PL_NEUTRAL_HEAD, PL_NEUTRAL_ACCENT } from "@/lib/pl/colors";
import { computeStatement } from "@/lib/pl/compute";
import { buildReport, periodText, type ReportRow, applyYoY } from "@/lib/pl/report";
import { canUsePl, getPl, salesAllMonths } from "@/lib/pl/store";
import { commentSections, flagText } from "@/lib/pl/comments";

// Utskriftsvennlig side for resultatregnskapet (P/L) – skriv ut eller lagre som PDF fra nettleseren.
// Samme oppstilling som i appen, i kundens farger, med kommentarene (og rettelsene) etterpå.
// Bare kundens administrator. ?k=1000, ?kontoer=0/1, ?nokkeltall=0/1, ?kommentarer=0/1, ?oppfolging=0/1, ?skriv=1 åpner utskriftsdialogen.
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const hex = (c: string, fb: string) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c : fb);
const ink = (h: string) => { const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16); return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#141A18" : "#FFFFFF"; };
const nf0 = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("nb-NO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u || u.must_change_password || !(await canUsePl(u))) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return new Response("Not found", { status: 404 });
  const doc = await getPl(u.org_id!, id);
  if (!doc) return new Response("Not found", { status: 404 });
  const sp = new URL(req.url).searchParams;
  const st = doc.statement; const rep = applyYoY(buildReport(st, computeStatement(st), doc.stock), await salesAllMonths(u.org_id!));
  const k = sp.get("k") === "1" ? 1 : sp.get("k") === "1000" ? 1000 : rep.cols.length > 6 ? 1000 : 1;
  const opt = { kontoer: sp.get("kontoer") === "1", nokkeltall: sp.get("nokkeltall") !== "0", kommentarer: sp.get("kommentarer") !== "0", oppfolging: sp.get("oppfolging") !== "0", skriv: sp.get("skriv") === "1" };
  const brand = await getBrand(u.org_id!);
  // Ikke rødt i regnskapet: rødlige kundefarger byttes mot nøytrale (lib/pl/colors.ts)
  const HEAD = plSafe(hex(brand.head, "#141A18"), PL_NEUTRAL_HEAD), ACC = plSafe(hex(brand.accent, PL_NEUTRAL_ACCENT), PL_NEUTRAL_ACCENT);
  const logo = typeof brand.logo === "string" && (brand.logo.startsWith("/") || brand.logo.startsWith("data:image/")) ? brand.logo : null;
  const company = st.company || u.org_name || "";
  const per = periodText(st);
  const fa = (v: number | null) => { if (v == null) return ""; const x = Math.round(v / k); return x === 0 ? "–" : x < 0 ? `(${nf0.format(-x)})` : nf0.format(x); };
  const fd = (v: number | null) => (v == null ? "" : `${nf1.format(v)} d`);
  const fp = (v: number | null) => (v == null ? "" : `${v < 0 ? "−" : ""}${nf1.format(Math.abs(v))} %`);
  const cols = rep.cols;
  const small = cols.length > 8;

  const head = `<tr><th class="l">${k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr"}</th>${cols.map((c) => `<th class="${c.kind === "ytd" ? "ytd" : ""}">${esc(c.label).replace(/ (\d{4})$/, "<br>$1")}${c.kind === "budget" ? "<br>budsjett" : ""}</th>`).join("")}</tr>`;
  const row = (r: ReportRow) => {
    if (r.kind === "section") return `<tr class="sec"><td colspan="${cols.length + 1}">${esc(r.label)}</td></tr>`;
    const cls = { account: "acc", subtotal: "sub", total: "tot", result: "res", final: "fin", pct: "pct", share: "pct" }[r.kind];
    const label = r.kind === "account" ? `<span class="ano">${esc(r.account ?? "")}</span> ${esc(r.label)}` : esc(r.label);
    return `<tr class="${cls}"><td class="l">${label}</td>${r.values.map((v, i) => `<td class="${cols[i].kind === "ytd" ? "ytd" : ""}">${r.unit === "days" ? fd(v) : r.pct ? fp(v) : fa(v)}</td>`).join("")}</tr>`;
  };
  const stmt = rep.rows.filter((r) => opt.kontoer || r.kind !== "account").map(row).join("");
  const kpi = rep.kpis.map((r) => row({ ...r, kind: r.pct || r.unit ? "share" : "subtotal" })).join("");
  const bad = computeStatement(st).checks.filter((c) => !c.ok);

  let comments = "";
  if (opt.kommentarer) {
    const secs = commentSections(doc, { followUps: opt.oppfolging });
    if (secs.length) comments = `<section class="comments"><div class="band"><h2>Kommentarer</h2><div class="sub">${esc(company)} · ${esc(per)} · Forklaringer laget av Claude ut fra tallene${doc.edits && Object.keys(doc.edits).length ? ", rettet av administrator der det er merket" : ""}. Sjekk viktige beslutninger med regnskapsføreren.</div></div>
      ${secs.map((s) => `<h3>${esc(s.title)}</h3>${s.entries.map((e) => `<div class="c">${e.label ? `<div class="cl">${esc(e.label)}</div>` : ""}<div class="ct">${esc(e.text)}</div>${e.sub ? `<div class="cs">${esc(e.sub)}</div>` : ""}${flagText(e.flag) ? `<div class="cf">${esc(flagText(e.flag))}</div>` : ""}${e.followUps.map((f) => `<div class="fu"><b>Oppfølging (${esc(f.by)}):</b> ${esc(f.q)}<br><span>${esc(f.a)}</span></div>`).join("")}</div>`).join("")}`).join("")}</section>`;
  }

  const q = (o: Record<string, string>) => "?" + new URLSearchParams({ k: String(k), kontoer: opt.kontoer ? "1" : "0", nokkeltall: opt.nokkeltall ? "1" : "0", kommentarer: opt.kommentarer ? "1" : "0", oppfolging: opt.oppfolging ? "1" : "0", ...o }).toString();
  const toggle = (key: keyof typeof opt, label: string) => `<a class="opt ${opt[key] ? "on" : ""}" href="${q({ [key]: opt[key] ? "0" : "1" })}">${opt[key] ? "✓ " : ""}${label}</a>`;

  const html = `<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Resultatregnskap ${esc(company)} ${esc(per)}</title>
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
.band h1,.band h2{margin:0;font-size:18px;letter-spacing:.04em;text-transform:uppercase}.band .sub{font-size:11.5px;opacity:.85;margin-top:3px;width:100%}
.band img{max-height:40px;max-width:160px;object-fit:contain}
table{width:100%;border-collapse:collapse;font-size:${small ? "8.6pt" : "9.6pt"};margin-top:10px;font-variant-numeric:tabular-nums}
th,td{padding:${small ? "3px 5px" : "4px 7px"};text-align:right;white-space:nowrap;border-bottom:1px solid #e6e6e6}
th{background:var(--head);color:var(--hi);font-size:.92em;line-height:1.2}
th.ytd{background:var(--acc);color:var(--ai)}td.ytd{background:color-mix(in srgb,var(--acc) 10%,#fff);font-weight:700}
.l{text-align:left;white-space:normal;min-width:${small ? "170px" : "220px"}}
tr.sec td{background:color-mix(in srgb,var(--acc) 17%,#fff);text-align:left;font-weight:800;font-size:.85em;letter-spacing:.06em;text-transform:uppercase}
tr.acc td{color:#555}tr.acc td.l{padding-left:16px}.ano{display:inline-block;min-width:34px;color:#888}
tr.sub td{font-weight:700;background:#f3f3f1}tr.tot td{font-weight:800;background:color-mix(in srgb,var(--head) 9%,#fff)}
tr.res td,tr.fin td{font-weight:800;background:var(--head);color:var(--hi)}tr.res td.ytd,tr.fin td.ytd{background:color-mix(in srgb,var(--acc) 60%,var(--head));color:#fff}
tr.fin td{border-top:2px solid var(--acc);font-size:1.05em}
tr.pct td{font-size:.85em;color:#666;font-style:italic;border-bottom-style:dotted}tr.pct td.l{padding-left:16px}
h3{font-size:12pt;margin:16px 0 6px;color:var(--head);border-bottom:2px solid var(--acc);padding-bottom:3px}
.kpi{margin-top:18px}.kpi .band{padding:9px 14px}.kpi .band h2{font-size:14px}
.c{padding:6px 0 8px;border-bottom:1px solid #eee;font-size:10pt;break-inside:avoid}.cl{font-weight:700}.ct{white-space:pre-wrap}.cs{color:#555;font-size:9pt;margin-top:2px}.cf{color:var(--acc);font-size:8.5pt;font-style:italic;margin-top:2px}
.fu{margin:5px 0 0 14px;padding:5px 8px;border-left:3px solid color-mix(in srgb,var(--acc) 50%,#fff);background:#faf9f7;font-size:9pt}.fu span{white-space:pre-wrap;color:#333}
.comments{margin-top:24px}.warn{margin-top:10px;padding:8px 10px;background:#fff4e0;border-left:3px solid #d08a00;font-size:9pt}
.foot{margin-top:14px;font-size:8.5pt;color:#777}
@page{size:A4 landscape;margin:9mm}
@media print{body{background:#fff}.tools{display:none}.page{box-shadow:none;margin:0;max-width:none;padding:0}.comments{break-before:page}.kpi{break-inside:avoid}thead{display:table-header-group}tr{break-inside:avoid}}
</style></head><body>
<div class="tools"><button onclick="window.print()">Skriv ut / lagre som PDF</button>${toggle("kontoer", "Med kontoer")}${toggle("nokkeltall", "Med nøkkeltall")}${toggle("kommentarer", "Med kommentarer")}${opt.kommentarer ? toggle("oppfolging", "Med oppfølgingsspørsmål") : ""}<a class="opt ${k === 1000 ? "on" : ""}" href="${q({ k: k === 1000 ? "1" : "1000" })}">${k === 1000 ? "✓ " : ""}Tusen kr</a><span class="hint">Velg «Lagre som PDF» i utskriftsvinduet for å få en PDF.</span></div>
<div class="page">
<div class="band"><div><h1>Resultatregnskap · ${esc(per)}</h1></div>${logo ? `<img src="${esc(logo)}" alt="">` : ""}<div class="sub">${esc(company)} · ${k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr"} · Prosent av salgsinntektene (netto) · Negative tall i parentes · Kilde: ${esc(doc.source.type === "tripletex" ? "Tripletex" : doc.source.fileName ?? "fil")}</div></div>
${bad.length ? `<div class="warn">${bad.length} sum${bad.length === 1 ? "" : "mer"} i originaldokumentet stemmer ikke med summen av linjene. Sjekk tallene før de brukes.</div>` : ""}
<table><thead>${head}</thead><tbody>${stmt}</tbody></table>
${opt.nokkeltall ? `<div class="kpi"><div class="band"><h2>Nøkkeltall</h2></div><table><thead>${head.replace(k === 1000 ? "Beløp i 1 000 kr" : "Beløp i kr", "")}</thead><tbody>${kpi}</tbody></table></div>` : ""}
${comments}
<div class="foot">Laget i Restoq ${new Date().toLocaleDateString("nb-NO")} av ${esc(u.name || u.email)}. Tallene er regnet ut fra kontolinjene i regnskapet.</div>
</div>
${opt.skriv ? `<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),400))</script>` : ""}
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
