/* Restoq – P/L-analyse (tilleggsmodul).
 * Lastes bare for kundens administrator når modulen er slått på (se app/app/pl-modul.js/route.ts).
 * Bruker hjelpefunksjonene i public/restoq-app.js (esc, kr, nf1, api, toast, modal, drawer, render, S …).
 * Alle summer og nøkkeltall er regnet ut på serveren (lib/pl/compute.ts); forklaringene kommer fra Claude. */
(function(){
'use strict';
/* Brukere med bare P/L-tilgang (BOOT.plOnly) ser alt, men alle knapper som endrer noe er skjult. Serveren avviser endringer uansett. */
const PL_RO = typeof BOOT !== 'undefined' && !!(BOOT && BOOT.plOnly);
if (PL_RO){ const st = document.createElement('style'); st.textContent = '#plImport,#plRename,#plDel,#plSaveMoves,[data-plexplain],[data-plmove],[data-stpick],[data-stdel],[data-cadd],[data-cedit],[data-cdel],[data-cask],[data-creset],[data-cuse],[data-pltour="ask"]{display:none!important}'; document.head.appendChild(st); }
const PLS = { q:'', col:null, loaded:false, loading:false, items:[], ai:false, tripletex:false, meta:null, sel:null, per:null, busy:'', pending:{}, asking:false, err:'' };
window.PLS = PLS;

const pctF = v => v == null ? '–' : nf1.format(v) + ' %';
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + nf0.format(Math.abs(Math.round(v || 0)));
/* Periodenavn kommer fra regnskapet på norsk («januar 2026», «Sum jan–nov 2026»). På andre språk byttes månedsnavnene ut her. */
const PL_MON = {
  nb: ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember'],
  nbS: ['jan','feb','mar','apr','mai','jun','jul','aug','sep','okt','nov','des'],
  en: ['January','February','March','April','May','June','July','August','September','October','November','December'],
  enS: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
  de: ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'],
  deS: ['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'],
  pl: ['styczeń','luty','marzec','kwiecień','maj','czerwiec','lipiec','sierpień','wrzesień','październik','listopad','grudzień'],
  plS: ['sty','lut','mar','kwi','maj','cze','lip','sie','wrz','paź','lis','gru'],
  es: ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'],
  esS: ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'],
};
const PL_SUM = {en: 'Total', de: 'Summe', pl: 'Suma', es: 'Total'};
const PL_MON_RE = new RegExp('(^|[^\\p{L}])(' + [...PL_MON.nb, ...PL_MON.nbS.filter(m => m !== 'mai')].join('|') + ')(?![\\p{L}])', 'giu');
const plLang = () => { const l = (document.documentElement.getAttribute('lang') || 'nb').slice(0, 2); return PL_MON[l] ? l : 'nb'; };
/** Periodenavn på brukerens språk. */
const plL = s => {
  const l = plLang(); if (l === 'nb' || !s) return s || '';
  return String(s).replace(/^Sum(?= )/, PL_SUM[l]).replace(PL_MON_RE, (m, pre, w) => {
    const lw = w.toLowerCase(); let i = PL_MON.nb.indexOf(lw);
    if (i > -1) return pre + PL_MON[l][i];
    i = PL_MON.nbS.indexOf(lw); return i > -1 ? pre + PL_MON[l + 'S'][i] : m;
  });
};
/** Periodenavn klart til HTML, merket så ordboka ikke prøver å oversette det på nytt. */
const plLb = s => `<span translate="no">${esc(plL(s))}</span>`;
/** Visningsnavn: regnskap hentet fra Tripletex heter «P/L …» (kilden står under navnet) */
const plName = s => String(s || '').replace(/^Tripletex(?= )/, 'P/L');
const cur = () => PLS.items.find(x => x.id === PLS.sel) || PLS.items[0] || null;
const G = id => (PLS.meta && PLS.meta.groups.find(g => g.id === id)) || {id, name:id, about:'', kind:'cost', section:''};
const T = id => (PLS.meta && PLS.meta.totals[id]) || {name:id, formula:''};
const K = id => (PLS.meta && PLS.meta.kpis[id]) || {name:id, formula:'', about:''};

async function plLoad(){
  if (PLS.loading) return; PLS.loading = true;
  try {
    const j = await api('GET', '/api/pl');
    PLS.items = j.items || []; PLS.ai = !!j.ai; PLS.tripletex = !!j.tripletex; PLS.meta = j.meta; PLS.loaded = true; PLS.err = '';
    if (!PLS.items.some(x => x.id === PLS.sel)) { PLS.sel = PLS.items[0] ? PLS.items[0].id : null; PLS.per = null; PLS.col = null; }
  } catch(e){ PLS.err = e.message || 'Kunne ikke hente P/L.'; PLS.loaded = true; }
  finally { PLS.loading = false; if (view === 'pl' || view === 'oversikt') render(); }
}
function upsert(doc){ const i = PLS.items.findIndex(x => x.id === doc.id); if (i >= 0) PLS.items[i] = doc; else PLS.items.unshift(doc); PLS.sel = doc.id; }

/** Standardperiode: siste periode med regnskapstall */
function defPer(d){
  const P = d.statement.periods; for (let i = P.length - 1; i >= 0; i--) if (P[i].kind === 'actual' && !d.calc.periods[i].empty) return i;
  return 0;
}
/** Forrige sammenlignbare periode (samme type, før i lista) */
function prevPer(d, pi){
  const P = d.statement.periods; for (let i = pi - 1; i >= 0; i--) if (P[i].kind === P[pi].kind && !d.calc.periods[i].empty) return i;
  return null;
}
/** Verdi for en nøkkel (gruppe, sum eller nøkkeltall) i en periode */
function val(d, key, pi){
  const c = d.calc.periods[pi]; if (!c) return null;
  if (key in c.groups) return c.groups[key];
  if (key in c.totals) return c.totals[key];
  if (key in c.kpis) return c.kpis[key];
  if (key === 'other_opex') return c.totals.annen_drift - c.groups.lokaler;
  if (key === 'opex') return c.groups.lonn + c.totals.annen_drift;
  return null;
}
const isKpi = key => !!(PLS.meta && PLS.meta.kpis[key]);
const expl = (d, key) => d.view && (d.view.items || []).find(x => x.key === key);

/* ================= Oppstillingen (lib/pl/report.ts) ================= */
const PLX = { k: null, open: {} };
try { const x = JSON.parse(localStorage.getItem('rq-pl-view') || '{}'); if (x.k === 1 || x.k === 1000) PLX.k = x.k; if (x.open && typeof x.open === 'object') PLX.open = x.open; } catch(e){}
const saveView = () => { try { localStorage.setItem('rq-pl-view', JSON.stringify({k: PLX.k, open: PLX.open})); } catch(e){} };
const defCol = rep => { for (let i = rep.cols.length - 1; i >= 0; i--) if (rep.cols[i].kind === 'actual') return i; return 0; };
const prevCol = (rep, ci) => { const k = rep.cols[ci].kind; if (k === 'ytd' || k === 'total') return null; for (let i = ci - 1; i >= 0; i--) if (rep.cols[i].kind === k) return i; return null; };
const rowVal = (rep, key, ci) => { const r = rep.rows.find(x => x.key === key && x.kind !== 'pct' && x.kind !== 'account' && x.kind !== 'share'); return r ? r.values[ci] : null; };
/** Beløp som i About Contrasts sin P/L: negative i parentes, null som strek. k = 1 (kroner) eller 1000 (hele tusen). */
function fmtA(v, k){ if (v == null) return ''; const x = Math.round(v / k); if (x === 0) return '–'; return x < 0 ? `(${nf0.format(-x)})` : nf0.format(x); }
/** Kolonnerekkefølge: på smal skjerm kommer sumkolonnen først, så den synes uten å rulle */
const colOrder = rep => { const idx = rep.cols.map((_, i) => i); const y = rep.cols.findIndex(c => c.kind === 'ytd'); return y >= 0 && window.innerWidth < 700 ? [y, ...idx.filter(i => i !== y)] : idx; };
const fmtD = v => v == null ? '' : `${nf1.format(v)} d`;
const fmtP = v => v == null ? '' : `${v < 0 ? '−' : ''}${nf1.format(Math.abs(v))} %`;

/* Farger i regnskapet: kundens farger, men ikke rødt – i et regnskap leses rødt som tap eller avvik (samme regel som lib/pl/colors.ts) */
function plSafeColor(c, neutral){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim()); if (!m) return c && String(c).trim() ? String(c).trim() : neutral;
  const n = parseInt(m[1], 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return '#' + m[1];
  const sat = d / (1 - Math.abs(2 * l - 1)); let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
  return (h <= 20 || h >= 335) && sat >= 0.3 && l >= 0.1 && l <= 0.85 ? neutral : '#' + m[1];
}
function plColors(){
  const cs = getComputedStyle(document.documentElement), root = document.documentElement.style;
  const head = plSafeColor(cs.getPropertyValue('--head'), '#1F2933'), acc = plSafeColor(cs.getPropertyValue('--brand'), '#3D5A73');
  const ink = h => { const m = /^#([0-9a-f]{6})$/i.exec(h); if (!m) return '#FFFFFF'; const n = parseInt(m[1], 16); return 0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) > 160 ? '#141A18' : '#FFFFFF'; };
  root.setProperty('--plh', head); root.setProperty('--plhi', head === '#1F2933' ? '#FFFFFF' : cs.getPropertyValue('--head-ink').trim() || ink(head)); root.setProperty('--pla', acc);
}
function ensureStyle(){
  plColors();
  if (document.getElementById('plStyle')) return;
  const st = document.createElement('style'); st.id = 'plStyle';
  st.textContent = `
  .pltile{cursor:pointer}.pltile-v{font-size:24px;font-weight:700}
  .pltiles{gap:8px!important;margin-top:0}.pltiles .pltile{padding:10px 12px;gap:2px}.pltiles .pltile-v{font-size:19px;line-height:1.25;margin:1px 0}.pltiles .small{font-size:12px;line-height:1.35}
  .pk-wrap{display:grid;grid-template-columns:140px 1fr;gap:16px;align-items:center}@media(max-width:560px){.pk-wrap{grid-template-columns:1fr}.pk-donut{max-width:150px;margin:0 auto}}.pk-donut{width:100%;height:auto}.pk-dt{font:700 20px var(--display);fill:var(--ink)}.pk-ds{font-size:11px;fill:var(--muted)}.pk-rows{display:grid;gap:4px}.pk-row{display:grid;grid-template-columns:10px 150px 1fr 60px 84px;gap:10px;align-items:center;padding:8px 6px;border-bottom:1px solid var(--line);border-radius:6px}.pk-row:last-child{border-bottom:0}.pk-row:hover,.pk-li:hover{background:var(--surface2)}.pk-dot{width:10px;height:10px;border-radius:3px}.pk-name{font-weight:600}.pk-track{position:relative;height:8px;background:var(--grey-bg);border-radius:99px}.pk-track i{position:absolute;left:0;top:0;bottom:0;border-radius:99px}.pk-track b{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);opacity:.55}.pk-v{font-weight:700;text-align:right}.pk-goal{font-size:12px;font-weight:700;padding:3px 8px;border-radius:99px;text-align:center;white-space:nowrap}.pk-goal.ok{background:var(--green-bg);color:var(--green)}.pk-goal.over{background:var(--red-bg);color:var(--red)}@media(max-width:560px){.pk-row{grid-template-columns:10px 1fr auto auto;row-gap:6px}.pk-dot{grid-row:1;grid-column:1}.pk-name{grid-row:1;grid-column:2}.pk-v{grid-row:1;grid-column:3}.pk-goal{grid-row:1;grid-column:4}.pk-track{grid-row:2;grid-column:2/5}}.pk-radar{width:100%;max-height:260px}.pk-grid{fill:none;stroke:var(--line);stroke-width:1}.pk-goalring{fill:none;stroke:var(--muted);stroke-width:1.5;stroke-dasharray:4 4}.pk-area{fill:var(--brand);fill-opacity:.16;stroke:var(--brand);stroke-width:2}.pk-pt.ok{fill:var(--green)}.pk-pt.over{fill:var(--red)}.pk-al{font-size:12px;fill:var(--muted)}.pk-list{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px}@media(max-width:560px){.pk-list{grid-template-columns:1fr}}.pk-li{display:grid;grid-template-columns:1fr auto 60px;gap:8px;align-items:baseline;padding:4px 6px;border-radius:6px}.pk-li .num{font-weight:700;text-align:right}.pk-li .pos{color:var(--green)}.pk-li .neg{color:var(--red)}.plcard .pltiles{gap:10px!important}.plcard .pltiles .pltile{border:1px solid var(--line);border-radius:12px;padding:12px 14px;gap:4px;box-shadow:none;background:var(--surface)}.plcard .pltiles .pltile:hover{border-color:var(--pla)}.plcard .pltiles .pltile>.small.muted:first-child{font-weight:700;font-size:14px;color:var(--ink)}.plcard .pltiles .pltile-v{font-size:24px}.plcard .plfj{margin-top:0}
  .plsel .f{margin:0}.plsel select{padding-top:6px;padding-bottom:6px}.plhint{margin:-4px 0 -2px;line-height:1.45}.plfj{margin-top:-4px;font-size:12px;line-height:1.5}.plnav h2{font-size:22px}
  .plrep{padding:0;overflow:hidden}
  .plrep .plhead{background:var(--plh);color:var(--plhi);padding:14px 16px;border-bottom:3px solid var(--pla)}
  .plrep .plhead h3{margin:0;color:inherit;letter-spacing:.04em;text-transform:uppercase;font-size:16px}
  .plrep .plhead .sub{font-size:13px;opacity:.85;margin-top:3px}
  .plrep .pltools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line)}
  .plseg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.plseg button{border:0;background:none;padding:5px 10px;font-size:13px;cursor:pointer;color:var(--muted);font-weight:600}.plseg button.on{background:var(--plh);color:var(--plhi)}
  .pltab{width:100%;border-collapse:separate;border-spacing:0;font-size:13.5px}
  .pltab th,.pltab td{padding:6px 10px;white-space:nowrap;border-bottom:1px solid var(--line)}
  .pltab thead th{position:sticky;top:0;z-index:2;background:var(--plh);color:var(--plhi);text-align:right;font-size:12px;line-height:1.25;text-transform:none;letter-spacing:0}
  .pltab thead th:first-child{text-align:left;left:0;z-index:3}
  .pltab th.ytd,.pltab td.ytd{background:color-mix(in srgb,var(--pla) 10%,var(--surface));font-weight:700}
  .pltab thead th.ytd{background:var(--pla);color:#fff}
  .pltab th.sel{box-shadow:inset 0 -3px 0 var(--pla)}
  .pltab td:first-child{position:sticky;left:0;z-index:1;background:var(--surface);min-width:240px;max-width:340px;white-space:normal}
  .pltab td.n{text-align:right;font-variant-numeric:tabular-nums}
  .pltab tr.sec td{background:color-mix(in srgb,var(--pla) 16%,var(--surface));font-weight:800;font-size:12px;letter-spacing:.06em;text-transform:uppercase;cursor:pointer;color:var(--ink)}
  .pltab tr.sec td:first-child{background:color-mix(in srgb,var(--pla) 16%,var(--surface))}
  .pltab tr.acc td{color:var(--muted);font-size:13px}.pltab tr.acc td:first-child{padding-left:26px}
  .pltab tr.acc .ano{display:inline-block;min-width:40px;font-variant-numeric:tabular-nums;opacity:.8}
  .pltab tr.sub td{font-weight:700;background:var(--grey-bg)}.pltab tr.sub td:first-child{background:var(--grey-bg)}
  .pltab tr.tot td{font-weight:800;background:color-mix(in srgb,var(--plh) 9%,var(--surface));border-bottom:2px solid color-mix(in srgb,var(--plh) 30%,transparent)}.pltab tr.tot td:first-child{background:color-mix(in srgb,var(--plh) 9%,var(--surface))}
  .pltab tr.res td,.pltab tr.fin td{font-weight:800;background:var(--plh);color:var(--plhi);border-bottom:0}
  .pltab tr.res td.ytd,.pltab tr.fin td.ytd{background:color-mix(in srgb,var(--pla) 55%,var(--plh));color:#fff}
  .pltab tr.fin td{font-size:15px;border-top:3px solid var(--pla)}
  .pltab tr.pct td,.pltab tr.shr td{font-size:12px;color:var(--muted);font-style:italic;background:var(--surface);border-bottom-style:dotted}.pltab tr.pct td:first-child,.pltab tr.shr td:first-child{padding-left:26px}
  .pltab tr.neg td.n:not(.ytd){color:var(--red)}.pltab tr.res.neg td.n,.pltab tr.fin.neg td.n{color:#ffb4ab}
  .pltab tr[data-plkey]{cursor:pointer}.pltab tr.acc[data-plkey]:hover td,.pltab tr.sub[data-plkey]:hover td{background:color-mix(in srgb,var(--pla) 7%,var(--surface))}
  .pltab .tw{display:inline-block;width:14px;color:var(--pla)}
  .plkpi td:first-child{min-width:220px}
  @media (max-width:700px){.pltab td:first-child{min-width:170px;max-width:200px}.pltab{font-size:12.5px}}`;
  document.head.appendChild(st);
}

/** Selve resultatregnskapet: perioder som kolonner, sum hittil til slutt, seksjoner med kontoer som kan foldes ut */
function stmtHtml(d, rep, ci){
  ensureStyle();
  const cols = rep.cols; const nP = cols.filter(c => c.kind === 'actual').length;
  const k = PLX.k || (cols.length > 6 ? 1000 : 1);
  const open = PLX.open[d.id] || {};
  const secCount = {}; rep.rows.forEach(r => { if (r.kind === 'account' && r.section) secCount[r.section] = (secCount[r.section] || 0) + 1; });
  const allOpen = Object.keys(secCount).every(sx => open[sx]);
  const ord = colOrder(rep);
  const head = `<tr><th>${k === 1000 ? 'Beløp i 1 000 kr' : 'Beløp i kr'}</th>${ord.map(i => [cols[i], i]).map(([c, i]) => `<th class="${c.kind === 'ytd' ? 'ytd' : ''} ${i === ci ? 'sel' : ''}"><span translate="no">${esc(plL(c.label)).replace(/ (\d{4})$/, '<br>$1')}</span>${c.kind === 'budget' ? '<br><span style="opacity:.8">budsjett</span>' : ''}</th>`).join('')}</tr>`;
  const cell = (r, i) => `<td class="n ${cols[i].kind === 'ytd' ? 'ytd' : ''}">${r.unit === 'days' ? fmtD(r.values[i]) : r.pct ? fmtP(r.values[i]) : fmtA(r.values[i], k)}</td>`;
  let body = '';
  for (const r of rep.rows){
    if (r.kind === 'section'){
      const n = secCount[r.section] || 0; const o = !!open[r.section];
      body += `<tr class="sec" data-plsec="${esc(r.section)}"><td colspan="${cols.length + 1}"><span class="tw">${n ? (o ? '▾' : '▸') : ''}</span>${esc(r.label)}${n ? ` <span style="font-weight:600;text-transform:none;letter-spacing:0;opacity:.7">· ${n} <span>${n === 1 ? 'konto' : 'kontoer'}</span></span>` : ''}</td></tr>`;
      continue;
    }
    if (r.kind === 'account' && r.section && !open[r.section]) continue;
    const cls = {account: 'acc', subtotal: 'sub', total: 'tot', result: 'res', final: 'fin', pct: 'pct', share: 'shr'}[r.kind];
    const neg = !r.pct && ['result', 'final', 'total'].includes(r.kind) && r.values.some(x => x < 0) ? ' neg' : '';
    // Kontolinjer (navn fra regnskapet) oversettes ikke; beregnede linjer uten kontonummer (varelager) oversettes
    const label = r.kind === 'account' ? (r.account ? `<span class="ano" translate="no">${esc(r.account)}</span> <span translate="no">${esc(r.label)}</span>` : `<span>${esc(r.label)}</span>`) : `<span>${esc(r.label)}</span>`;
    body += `<tr class="${cls}${neg}" ${r.key ? `data-plkey="${esc(r.key)}"` : ''}><td>${label}</td>${ord.map(i => cell(r, i)).join('')}</tr>`;
  }
  // Periodiseringsvarsel: måneder der lønn eller husleie åpenbart ikke er bokført i riktig måned, gir misvisende månedsresultat
  const rowBy = key => rep.rows.find(r => r.key === key && r.kind === 'subtotal');
  const sal = rowBy('salg'), lon = rowBy('lonn'), lok = rowBy('lokaler'), avs = rowBy('avskrivning');
  const act = cols.map((c, i) => [c, i]).filter(([c]) => c.kind === 'actual');
  const warn = [];
  if (act.length > 1 && sal && lon){
    const low = act.filter(([, i]) => sal.values[i] > 0 && (lon.values[i] || 0) / sal.values[i] < 0.15).map(([c]) => plL(c.label));
    const high = act.filter(([, i]) => sal.values[i] > 0 && (lon.values[i] || 0) / sal.values[i] > 0.9).map(([c]) => plL(c.label));
    if (low.length) warn.push(`<li><span>Svært lave lønnskostnader i</span> <b translate="no">${esc(low.join(', '))}</b> – <span>lønnen er trolig ikke bokført eller bokført i en annen måned.</span></li>`);
    if (high.length) warn.push(`<li><span>Svært høye lønnskostnader i</span> <b translate="no">${esc(high.join(', '))}</b> – <span>trolig flere måneders lønn, feriepenger eller etterbetaling i samme måned.</span></li>`);
  }
  if (act.length > 2 && lok){
    const vals = act.map(([, i]) => lok.values[i] || 0).sort((a, b) => a - b); const med = vals[Math.floor(vals.length / 2)];
    const low = med > 0 ? act.filter(([, i]) => (lok.values[i] || 0) < med * 0.5).map(([c]) => plL(c.label)) : [];
    if (low.length) warn.push(`<li><span>Lokalkostnadene er under halvparten av det normale i</span> <b translate="no">${esc(low.join(', '))}</b> – <span>husleien kan mangle eller være bokført i en annen måned.</span></li>`);
  }
  if (act.length > 2 && avs){
    const nz = act.filter(([, i]) => Math.abs(avs.values[i] || 0) > 0);
    if (nz.length === 1) warn.push(`<li><span>Avskrivningene er bokført i én måned</span> (<b translate="no">${esc(plL(nz[0][0].label))}</b>) <span>og ikke fordelt per måned. Driftsresultatet per måned blir derfor skjevt; summen for perioden er riktig.</span></li>`);
  }
  const warnHtml = warn.length ? `<div class="note warn small" style="margin:8px 0"><div><b>Periodisering:</b> <span>Månedstallene bør leses med forsiktighet. Summen for hele perioden påvirkes ikke.</span><ul style="margin:6px 0 0 18px;padding:0">${warn.join('')}</ul></div></div>` : '';
  return `<div class="card plrep">
    <div class="plhead"><h3><span>Resultatregnskap</span> · ${plLb(periodLabel(d))}</h3><div class="sub"><span translate="no">${esc(d.statement.company || S.me?.org || BOOT.org || '')}</span> · ${nP} <span>${nP === 1 ? 'periode' : 'perioder'}</span> · <span>Kilde:</span> <span translate="no">${esc(d.source.type === 'tripletex' ? 'Tripletex' : (d.source.fileName || 'fil'))}</span></div></div>
    <div class="pltools" data-pltour="tools"><div class="plseg" role="group" aria-label="Enhet"><button data-plk="1" class="${k === 1 ? 'on' : ''}">Kroner</button><button data-plk="1000" class="${k === 1000 ? 'on' : ''}">Tusen kr</button></div>
      ${Object.keys(secCount).length ? `<button class="btn sm" data-plexp="${allOpen ? 0 : 1}">${allOpen ? 'Skjul kontoene' : 'Vis alle kontoer'}</button>` : ''}
      <details class="plprint"><summary class="btn sm">Skriv ut / PDF ▾</summary><div class="plprint-menu">${[
        ['Bare P/L-tabellen', 'kommentarer=0&nokkeltall=0'],
        ['P/L-tabellen og nøkkeltall', 'kommentarer=0&nokkeltall=1'],
        ['Med kommentarer, uten spørsmål', 'kommentarer=1&oppfolging=0&nokkeltall=1'],
        ['Alt: kommentarer og oppfølgingsspørsmål', 'kommentarer=1&oppfolging=1&nokkeltall=1'],
      ].map(([t, q]) => `<a href="/app/pl-utskrift/${encodeURIComponent(d.id)}?k=${k}&kontoer=${allOpen ? 1 : 0}&${q}&skriv=1" target="_blank" rel="noopener">${t}</a>`).join('')}</div></details>
      <a class="btn sm" href="/api/pl/${encodeURIComponent(d.id)}/xlsx?k=${k}">Excel</a>
      <a class="btn sm" href="/api/pl/${encodeURIComponent(d.id)}/csv?k=${k}">CSV</a>
      <span class="small muted" style="margin-left:auto">Negative tall i parentes. Trykk på en linje for forklaring.</span></div>
    ${warnHtml}
    <div class="tblwrap" style="max-height:75vh"><table class="pltab" data-pltour="stmt"><thead>${head}</thead><tbody>${body}</tbody></table></div></div>`;
}
/** Nøkkeltall per periode (KPI-tabellen) */
function kpiHtml(d, rep, ci){
  const cols = rep.cols; const k = PLX.k || (cols.length > 6 ? 1000 : 1);
  const ord = colOrder(rep);
  const rowsH = rep.kpis.map(r => `<tr class="${r.pct || r.unit ? 'kp' : 'sub'}" ${r.key ? `data-plkey="${esc(r.key)}"` : ''}><td><span>${esc(r.label)}</span></td>${ord.map(i => [cols[i], i]).map(([c, i]) => `<td class="n ${c.kind === 'ytd' ? 'ytd' : ''}">${r.unit === 'days' ? fmtD(r.values[i]) : r.pct ? fmtP(r.values[i]) : fmtA(r.values[i], k)}</td>`).join('')}</tr>`).join('');
  return `<div class="card plrep" data-pltour="kpi"><div class="plhead"><h3>Nøkkeltall</h3><div class="sub">Prosent av salgsinntektene (netto). ${k === 1000 ? 'Beløp i 1 000 kr.' : 'Beløp i kr.'}</div></div>
    <div class="tblwrap"><table class="pltab plkpi"><thead><tr><th></th>${ord.map(i => [cols[i], i]).map(([c, i]) => `<th class="${c.kind === 'ytd' ? 'ytd' : ''} ${i === ci ? 'sel' : ''}"><span translate="no">${esc(plL(c.label)).replace(/ (\d{4})$/, '<br>$1')}</span></th>`).join('')}</tr></thead><tbody>${rowsH}</tbody></table></div></div>`;
}
function periodLabel(d){ const a = d.statement.periods.filter(p => p.kind === 'actual'); return !a.length ? d.name : a.length === 1 ? a[0].label : `${a[0].label} – ${a[a.length - 1].label}`; }


/* ================= Budsjett for neste år =================
 * Administrator legger inn budsjettet selv (tomt eller med fjorårets tall som start) eller lar Claude lage et forslag
 * ut fra regnskapet som er lest inn. Andre med P/L-tilgang kan se budsjettet. */
const CUR_YEAR = () => +new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Oslo'}).format(new Date()).slice(0, 4);
const BUDGET_YEAR = () => CUR_YEAR() + 1;
/** Budsjettet sammenlignes med faktiske tall: inneværende år mot årets faktiske tall, senere år mot siste faktiske år (i år) */
const CMP_YEAR = y => Math.min(y, CUR_YEAR());
const PL_ADMIN = typeof BOOT !== 'undefined' && !!(BOOT && BOOT.perms && BOOT.perms.admin);
const PLB = { year: null, data: null, loading: false, err: '', draft: null, busy: false, dirty: false };
async function budgetLoad(){
  PLB.loading = true; PLB.err = '';
  try { const r = await api('GET', `/api/pl/budsjett?ar=${PLB.year}`); PLB.data = r; PLB.draft = r.budget ? JSON.parse(JSON.stringify(r.budget.lines)) : null; PLB.dirty = false; }
  catch(e){ PLB.err = e.message || 'Kunne ikke hente budsjettet.'; }
  finally { PLB.loading = false; if (view === 'pl') render(); }
}
const BMON = () => (PL_MON[plLang() + 'S'] || PL_MON.nbS);
/** Fjorårets tall per måned (år før budsjettåret, ellers året før det) som utgangspunkt */
function budgetFromActuals(actuals, keys){
  const L = {}; for (const k of keys) L[k] = Array(12).fill(0);
  for (let i = 0; i < 12; i++){
    const mm = String(i + 1).padStart(2, '0');
    let a = null; for (let y = PLB.year - 1; y >= PLB.year - 4 && !a; y--) a = actuals[`${y}-${mm}`];
    if (a) for (const k of keys) L[k][i] = Math.round((a[k] || 0) / 100) * 100;
  }
  return L;
}
function vBudget(){
  if (PLB.year == null) PLB.year = BUDGET_YEAR();
  if (!PLB.data && !PLB.loading && !PLB.err) budgetLoad();
  const Y = PLB.year;
  let h = plNavHtml('budget', `<span>Budsjett</span> ${Y}`) + `<div class="row between" style="align-items:end;gap:10px;flex-wrap:wrap"><div class="muted small" style="flex:1;min-width:240px">Budsjett per måned for hovedpostene i resultatregnskapet. ${PL_ADMIN ? 'Legg det inn selv, eller la AI lage et forslag ut fra regnskapet dere har lest inn.' : 'Administratoren lager budsjettet.'}</div>
    <div class="f" data-pltour="budyear"><span class="small muted">Vis budsjett for</span><div class="plseg" role="group" aria-label="Budsjettår">${[0, 1, 2, 3].map(n => { const y = CUR_YEAR() + n; return `<button data-pby="${y}" class="${y === Y ? 'on' : ''}">${n ? `+${n}` : 'I år'} (${y})</button>`; }).join('')}</div></div></div>`;
  if (PLB.err) h += `<div class="note bad"><div>${esc(PLB.err)}</div></div>`;
  if (!PLB.data){ $('#view').innerHTML = h + (PLB.err ? '' : '<div class="empty"><span class="spin"></span> Henter budsjettet …</div>'); bindBudget(); return; }
  const D = PLB.data; const B = D.budget; const keys = D.lines.map(l => l.key);
  const nAct = Object.keys(D.actuals || {}).length;
  const lastYear = Object.keys(D.actuals || {}).filter(k => k.startsWith(String(Y - 1)));
  const CY = CMP_YEAR(Y), VS = CY === Y;

  if (!PLB.draft){
    if (!PL_ADMIN){ $('#view').innerHTML = h + `<div class="card"><div class="empty">Det er ikke laget budsjett for ${Y} ennå.</div></div>`; bindBudget(); return; }
    h += `<div class="grid g2" data-pltour="budstart">
      <div class="card grid" style="gap:10px"><h3>Legg inn selv</h3><div class="small muted">Fyll inn tall per måned for hver post. Summer, bruttofortjeneste, EBITDA og resultat regnes ut automatisk.</div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="pbEmpty">Start med tomt budsjett</button>${nAct ? `<button class="btn primary" id="pbCopy">Start med siste faktiske tall</button>` : ''}</div>
        ${nAct ? `<div class="small muted">${lastYear.length ? `<span>Faktiske tall:</span> <span>${lastYear.length} måneder fra ${Y - 1}</span><span>; siste tilgjengelige år brukes for månedene som mangler.</span>` : `<span>Bruker siste tilgjengelige år med faktiske tall for hver måned.</span>`}</div>` : ''}</div>
      <div class="card grid" style="gap:10px"><h3>La AI lage forslag</h3><div class="small muted">Claude lager et forslag per måned ut fra sesong, nivå og kostnadsandeler i regnskapet dere har lest inn${nAct ? ` (${nAct} måneder)` : ''}. Du kan endre alle tall etterpå.</div>
        ${!D.ai ? '<div class="note warn small"><div>AI-hjelp er ikke satt opp.</div></div>' : !nAct ? '<div class="note warn small"><div>Les inn et resultatregnskap med månedstall først.</div></div>' : `
        <div class="row" style="gap:10px;flex-wrap:wrap"><label class="f" style="width:170px">Forventet salgsvekst (%)<input id="pbGrowth" inputmode="decimal" placeholder="f.eks. 5"></label><label class="f" style="width:170px">Prisøkning kostnader (%)<input id="pbCost" inputmode="decimal" placeholder="f.eks. 3"></label></div>
        <label class="f">Andre forhold (valgfritt)<textarea id="pbNotes" rows="3" placeholder="F.eks. stengt i juli, ny meny fra mars, en kokk til fra mai, husleien øker 1. april"></textarea></label>
        <div><button class="btn primary" id="pbAi" ${PLB.busy ? 'disabled' : ''}>${PLB.busy ? '<span class="spin"></span> Lager forslag … (ca. 1 min)' : 'Lag forslag'}</button></div>`}</div></div>`;
    $('#view').innerHTML = h; bindBudget(); return;
  }

  ensureStyle();
  const {rows, lyN, idx} = budgetRowsJs(PLB.draft, D.actuals || {}, Y, CY);
  const chgLbl = idx && idx.length && idx.length < 12 ? `${BMON()[idx[0]]}–${BMON()[idx[idx.length - 1]]}` : '';
  const k = PLB.k || 1;
  const unit = k === 1000 ? 'Beløp i 1 000 kr' : 'Beløp i kr';
  h += `<div class="row between" style="gap:8px;flex-wrap:wrap"><div class="small">${B ? `<span class="pill ${B.source === 'ai' ? 'p-snart' : ''}">${B.source === 'ai' ? 'AI-forslag' : 'Lagt inn manuelt'}</span> <span class="muted">sist endret ${esc(String(B.updatedAt).slice(0, 10))} av</span> <span class="muted" translate="no">${esc(B.updatedBy || '')}</span>` : '<span class="pill">Ikke lagret</span>'}</div>
    ${PL_ADMIN ? `<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn primary" id="pbSave" ${PLB.dirty || !B ? '' : 'disabled'}>Lagre budsjett</button>${D.ai && nAct ? '<button class="btn" id="pbNewAi">Nytt AI-forslag</button>' : ''}${B ? '<button class="btn" id="pbDel">Slett</button>' : '<button class="btn" id="pbCancel">Avbryt</button>'}</div>` : ''}</div>`;
  const hasAss = B && ((B.assumptions || []).length || B.comment);
  const exp = B && !PLB.dirty;
  h += `<div class="card plrep" data-pltour="budtab">
    <div class="plhead"><h3><span>Budsjett</span> ${Y}</h3><div class="sub"><span translate="no">${esc(S.me?.org || BOOT.org || '')}</span> · <span>${unit}</span> · <span>Prosent av salgsinntektene</span> · <span>Negative tall i parentes</span></div></div>
    <div class="pltools"><div class="plseg" role="group" aria-label="Enhet"><button data-pbk="1" class="${k === 1 ? 'on' : ''}">Kroner</button><button data-pbk="1000" class="${k === 1000 ? 'on' : ''}">Tusen kr</button></div>
      ${exp ? `<details class="plprint"><summary class="btn sm">Skriv ut / PDF ▾</summary><div class="plprint-menu">${[['Bare budsjettet', 'forutsetninger=0'], ...(hasAss ? [['Med forutsetninger', 'forutsetninger=1']] : [])].map(([t, q]) => `<a href="/app/pl-budsjett-utskrift/${Y}?k=${k}&${q}&skriv=1" target="_blank" rel="noopener">${t}</a>`).join('')}</div></details>
      <a class="btn sm" href="/api/pl/budsjett/xlsx?ar=${Y}&k=${k}">Excel</a><a class="btn sm" href="/api/pl/budsjett/csv?ar=${Y}&k=${k}">CSV</a>` : `<span class="small muted">${B ? 'Lagre endringene for å skrive ut eller laste ned.' : 'Lagre budsjettet for å skrive ut eller laste ned.'}</span>`}
      <span class="small muted" style="margin-left:auto">${PL_ADMIN && k === 1 ? 'Skriv inn tall i feltene. Summer og resultater regnes ut automatisk.' : ''}</span></div>
    <div class="tblwrap"><table class="pltab pbtab"><thead><tr><th>${unit}</th>${BMON().map(m => `<th>${esc(m)}</th>`).join('')}<th class="ytd">Sum ${Y}</th><th>${CY}<br><span class="small">faktisk${lyN && lyN < 12 ? ` (${lyN} mnd)` : ''}</span></th><th>${VS ? 'Avvik faktisk<br>mot budsjett' : 'Endring'}<br><span class="small">${chgLbl ? esc(chgLbl) : VS ? '' : `${Y} mot ${CY}`}</span></th></tr></thead><tbody>
    ${rows.map((r, ri) => {
      if (r.kind === 'section') return `<tr class="sec"><td colspan="16">${esc(r.label)}</td></tr>`;
      const pct = r.kind === 'pct';
      const f = v => pct ? (v == null ? '' : pctF(v)) : fmtA(v, k);
      const cells = r.values.map((v, i) => r.key && k === 1 ? `<td class="n"><input class="pb-in" data-b="${r.key}:${i}" value="${v ? nf0.format(v) : ''}" inputmode="numeric" ${PL_ADMIN ? '' : 'disabled'} aria-label="${esc(r.label)} ${BMON()[i]}"></td>` : `<td class="n" id="pbC-${ri}-${i}">${f(v)}</td>`).join('');
      return `<tr class="${r.kind}"><td>${esc(r.label)}</td>${cells}<td class="n ytd" id="pbC-${ri}-t">${f(r.total)}</td><td class="n" id="pbC-${ri}-ly">${f(r.lastYear)}</td><td class="n pbchg" id="pbC-${ri}-c">${chgHtml(r)}</td></tr>`;
    }).join('')}
    </tbody></table></div></div>
  <div class="small muted">${k === 1000 && PL_ADMIN ? '<span>Bytt til «Kroner» for å endre tallene.</span> ' : ''}<span>Kostnader skrives som positive tall. Netto finansposter er finansinntekter minus finanskostnader (oftest negativt).</span> ${VS ? `<span>Avviket viser faktiske tall mot budsjettet for de månedene som er bokført</span>${chgLbl ? ` (<span>${esc(chgLbl)}</span>)` : ''}<span>. Grønn er bedre enn budsjett, rød er dårligere.</span>` : chgLbl ? `<span>Endringen sammenligner budsjettet for</span> <span>${esc(chgLbl)}</span> <span>med de samme månedene i</span> ${CY}<span>, fordi faktiske tall bare finnes for disse månedene.</span>` : ''} <span>Prosentlinjene viser endring i prosentpoeng (pp).</span> ${lyN ? `<span>${CY}-kolonnen viser faktiske tall fra regnskapet som er lest inn</span>${lyN < 12 ? `<span>, bare ${lyN} måneder</span>` : ''}<span>.</span>` : `<span>Det finnes ingen faktiske tall for</span> ${CY} <span>ennå.</span>`}</div>`;
  // Forutsetningene (fra AI-forslaget) nederst – administrator kan fjerne dem
  if (hasAss) h += `<div class="card grid" style="gap:8px"><div class="row between"><h3>Forutsetninger</h3>${PL_ADMIN ? '<button class="btn sm" id="pbAssAll">Fjern alle</button>' : ''}</div>
    ${B.comment ? `<div class="row between" style="gap:8px;align-items:flex-start"><div>${esc(B.comment)}</div>${PL_ADMIN ? '<button class="btn sm" data-pbass="c" aria-label="Fjern">✕</button>' : ''}</div>` : ''}
    ${(B.assumptions || []).map((a, i) => `<div class="row between" style="gap:8px;align-items:flex-start;border-top:1px solid var(--line);padding-top:6px"><div>• ${esc(a)}</div>${PL_ADMIN ? `<button class="btn sm" data-pbass="${i}" aria-label="Fjern">✕</button>` : ''}</div>`).join('')}
    ${B.source === 'ai' ? '<div class="small muted">Forslaget er laget av Claude og kan inneholde feil. Sjekk tallene før dere bruker dem.</div>' : ''}</div>`;
  $('#view').innerHTML = h; bindBudget();
}
/** Endring mot fjoråret: % for beløp, prosentpoeng for andeler. Grønn = bedre (lavere for kostnader), rød = dårligere. */
function chgHtml(r){
  if (r.change == null) return '<span class="muted">–</span>';
  const v = r.change; const good = r.cost ? v < 0 : v > 0;
  const txt = `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf1.format(Math.abs(v))} ${r.kind === 'pct' ? 'pp' : '%'}`;
  return Math.abs(v) < 0.05 ? `<span class="muted">${txt}</span>` : `<span class="${good ? 'pbup' : 'pbdown'}">${txt}</span>`;
}
/** Oppstillingen av budsjettet, samme disposisjon som P/L (speiler lib/pl/budget.ts → budgetRows) */
function budgetRowsJs(L, actuals, year, cmpYear){
  if (cmpYear == null) cmpYear = CMP_YEAR(year); const vs = cmpYear === year;
  const sum = a => a.reduce((t, x) => t + (x || 0), 0);
  const zip = f => Array.from({length: 12}, (_, i) => f(i));
  const brutto = zip(i => L.salg[i] - L.varekost[i]);
  const opex = zip(i => L.lonn[i] + L.lokaler[i] + L.other_opex[i]);
  const ebitda = zip(i => brutto[i] + L.annen_inntekt[i] - opex[i]);
  const ebit = zip(i => ebitda[i] - L.avskrivning[i]);
  const res = zip(i => ebit[i] + L.netto_finans[i]);
  const lyAll = Array.from({length: 12}, (_, i) => actuals[`${cmpYear}-${String(i + 1).padStart(2, '0')}`]);
  const lyM = lyAll.filter(Boolean);
  // Endring mot fjoråret regnes på de samme månedene som har faktiske tall (f.eks. jan–nov)
  const idx = lyAll.map((a, i) => a ? i : -1).filter(i => i >= 0);
  const same = vals => idx.reduce((t, i) => t + (vals[i] || 0), 0);
  // Samme år: avvik faktisk mot budsjett; senere år: budsjett mot siste faktiske år
  const chg = (vals, lyv) => { if (lyv == null || !idx.length) return null; const b = same(vals); if (vs) return b ? Math.round((lyv - b) / Math.abs(b) * 1000) / 10 : null; return lyv ? Math.round((b - lyv) / Math.abs(lyv) * 1000) / 10 : null; };
  const ly = f => lyM.length ? lyM.reduce((t, a) => t + f(a), 0) : null;
  const g = (a, k) => a[k] || 0;
  const lyBr = ly(a => g(a, 'salg') - g(a, 'varekost'));
  const lyOp = ly(a => g(a, 'lonn') + g(a, 'lokaler') + g(a, 'other_opex'));
  const lyEb = ly(a => g(a, 'salg') - g(a, 'varekost') + g(a, 'annen_inntekt') - g(a, 'lonn') - g(a, 'lokaler') - g(a, 'other_opex'));
  const lyEt = lyEb == null ? null : lyEb - (ly(a => g(a, 'avskrivning')) || 0);
  const lyRes = lyEt == null ? null : lyEt + (ly(a => g(a, 'netto_finans')) || 0);
  const salgT = sum(L.salg), lySalg = ly(a => g(a, 'salg'));
  const pctOf = (v, s) => v == null || !s ? null : Math.round(v / s * 1000) / 10;
  const pctRow = (label, vals, lyv, cost) => { const a = pctOf(same(vals), same(L.salg)), b = pctOf(lyv, lySalg); return {kind: 'pct', label, values: vals.map((v, i) => pctOf(v, L.salg[i])), total: pctOf(sum(vals), salgT), lastYear: b, change: a == null || b == null || !idx.length ? null : Math.round((vs ? b - a : a - b) * 10) / 10, cost: !!cost}; };
  const COST = ['varekost', 'lonn', 'lokaler', 'other_opex', 'avskrivning'];
  const input = (key, label) => { const lyv = ly(a => g(a, key)); return {kind: 'sub', label, key, values: L[key], total: sum(L[key]), lastYear: lyv, change: chg(L[key], lyv), cost: COST.includes(key)}; };
  const calc = (kind, label, vals, lyv, cost) => ({kind, label, values: vals, total: sum(vals), lastYear: lyv, change: chg(vals, lyv), cost: !!cost});
  const sec = label => ({kind: 'section', label, values: []});
  const rows = [
    sec('Driftsinntekter'), input('salg', 'Salgsinntekter'),
    sec('Varekostnad'), input('varekost', 'Varekostnad'), pctRow('Varekostnad i % av salg', L.varekost, ly(a => g(a, 'varekost')), true),
    calc('res', 'Bruttofortjeneste', brutto, lyBr), pctRow('Bruttomargin', brutto, lyBr),
    sec('Andre driftsinntekter'), input('annen_inntekt', 'Andre driftsinntekter'),
    sec('Lønnskostnader'), input('lonn', 'Lønnskostnader'), pctRow('Lønnskostnader i % av salg', L.lonn, ly(a => g(a, 'lonn')), true),
    sec('Lokaler'), input('lokaler', 'Lokaler'), pctRow('Lokaler i % av salg', L.lokaler, ly(a => g(a, 'lokaler')), true),
    sec('Andre driftskostnader'), input('other_opex', 'Andre driftskostnader'), pctRow('Andre driftskostnader i % av salg', L.other_opex, ly(a => g(a, 'other_opex')), true),
    calc('tot', 'Sum driftskostnader (lønn, lokaler og andre)', opex, lyOp, true),
    calc('res', 'Resultat før avskrivninger (EBITDA)', ebitda, lyEb), pctRow('EBITDA-margin', ebitda, lyEb),
    sec('Av- og nedskrivninger'), input('avskrivning', 'Av- og nedskrivninger'),
    calc('res', 'Driftsresultat (EBIT)', ebit, lyEt), pctRow('EBIT-margin', ebit, lyEt),
    sec('Finansposter'), input('netto_finans', 'Netto finansposter (inntekter − kostnader)'),
    calc('fin', 'Resultat før skatt', res, lyRes), pctRow('Resultatmargin før skatt', res, lyRes),
  ];
  return {rows, lyN: lyM.length, idx};
}
function budgetRecalc(){
  const k = PLB.k || 1;
  const {rows} = budgetRowsJs(PLB.draft, PLB.data.actuals || {}, PLB.year);
  rows.forEach((r, ri) => {
    if (r.kind === 'section') return;
    const f = v => r.kind === 'pct' ? (v == null ? '' : pctF(v)) : fmtA(v, k);
    if (!r.key) r.values.forEach((v, i) => { const el = document.getElementById(`pbC-${ri}-${i}`); if (el) el.textContent = f(v); });
    const t = document.getElementById(`pbC-${ri}-t`); if (t) t.textContent = f(r.total);
    const c = document.getElementById(`pbC-${ri}-c`); if (c) c.innerHTML = chgHtml(r);
  });
  const sv = $('#pbSave'); if (sv) sv.disabled = false;
}
function bindBudget(){
  const on = (sel, fn) => { const el = document.querySelector(sel); if (el) el.onclick = fn; };
  const leave = () => { PLS.mode = null; render(); };
  bindNav();
  const year = n => { const go2 = () => { PLB.year += n; PLB.data = null; PLB.draft = null; PLB.err = ''; render(); }; if (PLB.dirty) confirmBox('Bytte år?', 'Endringene er ikke lagret.', 'Bytt uten å lagre', go2); else go2(); };
  document.querySelectorAll('[data-pby]').forEach(b => b.onclick = () => { const n = +b.dataset.pby - PLB.year; if (n) year(n); });
  const keys = PLB.data ? PLB.data.lines.map(l => l.key) : [];
  on('#pbEmpty', () => { PLB.draft = Object.fromEntries(keys.map(k => [k, Array(12).fill(0)])); PLB.dirty = true; render(); });
  on('#pbCopy', () => { PLB.draft = budgetFromActuals(PLB.data.actuals || {}, keys); PLB.dirty = true; render(); });
  on('#pbCancel', () => { PLB.draft = null; PLB.dirty = false; render(); });
  const ai = async () => {
    PLB.busy = true; render();
    try { const r = await api('POST', '/api/pl/budsjett', {year: PLB.year, ai: true, growth: ($('#pbGrowth') || {}).value ?? '', costGrowth: ($('#pbCost') || {}).value ?? '', notes: ($('#pbNotes') || {}).value ?? ''}); PLB.data.budget = r.budget; PLB.draft = JSON.parse(JSON.stringify(r.budget.lines)); PLB.dirty = false; toast('Budsjettforslaget er klart.'); }
    catch(e){ if (e.status !== 402) toast(e.message || 'Budsjettforslaget feilet.'); }
    finally { PLB.busy = false; render(); }
  };
  on('#pbAi', ai);
  on('#pbNewAi', () => confirmBox('Lage nytt AI-forslag?', 'Det nye forslaget erstatter budsjettet som er lagret nå.', 'Lag nytt forslag', () => { PLB.draft = null; PLB.data.budget = null; PLB.dirty = false; render(); }));
  on('#pbSave', async () => { const b = $('#pbSave'); b.disabled = true; try { const r = await api('POST', '/api/pl/budsjett', {year: PLB.year, lines: PLB.draft}); PLB.data.budget = r.budget; PLB.dirty = false; toast(`Budsjett ${PLB.year} er lagret.`); render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); b.disabled = false; } });
  on('#pbDel', () => confirmBox(`Slette budsjett ${PLB.year}?`, 'Budsjettet slettes for alle. Dette kan ikke angres.', 'Slett', async () => { try { await api('DELETE', `/api/pl/budsjett?ar=${PLB.year}`); PLB.data.budget = null; PLB.draft = null; PLB.dirty = false; render(); } catch(e){ toast(e.message || 'Kunne ikke slette.'); } }));
  document.querySelectorAll('[data-pbk]').forEach(b => b.onclick = () => { PLB.k = Number(b.dataset.pbk); render(); });
  const saveAss = async (assumptions, comment) => { try { const r = await api('POST', '/api/pl/budsjett', {year: PLB.year, assumptions, comment}); PLB.data.budget = r.budget; render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
  document.querySelectorAll('[data-pbass]').forEach(b => b.onclick = () => { const B = PLB.data.budget; if (b.dataset.pbass === 'c') saveAss(B.assumptions || [], ''); else saveAss((B.assumptions || []).filter((_, i) => i !== +b.dataset.pbass), B.comment || ''); });
  on('#pbAssAll', () => confirmBox('Fjerne alle forutsetningene?', 'Forutsetningene og kommentaren fra forslaget fjernes. Tallene i budsjettet endres ikke.', 'Fjern', () => saveAss([], '')));
  document.querySelectorAll('.pb-in').forEach(inp => {
    // Tusenskille: tallet vises formatert, kan skrives fritt, og formateres igjen når feltet forlates
    inp.onfocus = () => { inp.select(); };
    inp.onblur = () => { const [k, i] = inp.dataset.b.split(':'); const v = PLB.draft[k][+i]; inp.value = v ? nf0.format(v) : ''; };
    inp.oninput = () => { const [k, i] = inp.dataset.b.split(':'); const raw = String(inp.value).replace(/[\s  .]/g, '').replace(',', '.').replace(/^−/, '-'); const n = Number(raw); PLB.draft[k][+i] = Number.isFinite(n) ? Math.round(n) : 0; PLB.dirty = true; budgetRecalc(); };
    inp.onkeydown = e => { if (e.key === 'Enter'){ e.preventDefault(); const all = [...document.querySelectorAll('.pb-in')]; const nx = all[all.indexOf(inp) + 1]; if (nx) nx.focus(); } };
  });
}

/* ================= Balanse =================
 * Eiendeler, egenkapital og gjeld fra Tripletex: valgt dato i år (standard i dag) mot 31.12. i fjor. */
const PLBAL = { per: null, data: null, loading: false, err: '' };
async function balLoad(){
  PLBAL.loading = true; PLBAL.err = '';
  try { PLBAL.data = await api('GET', `/api/pl/balanse?per=${PLBAL.per}`); }
  catch(e){ PLBAL.err = e.message || 'Kunne ikke hente balansen.'; PLBAL.data = null; }
  finally { PLBAL.loading = false; if (view === 'pl' && PLS.mode === 'balanse') render(); }
}
function vBalanse(){
  ensureStyle();
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Oslo'}).format(new Date());
  if (!PLBAL.per) PLBAL.per = today;
  if (!PLBAL.data && !PLBAL.loading && !PLBAL.err) balLoad();
  const D = PLBAL.data;
  const fd = d => { const [y, m, dd] = d.split('-'); return `${+dd}.${+m}.${y}`; };
  let h = plNavHtml('balanse', 'Balanse') + `<div class="row between" style="align-items:end;gap:10px;flex-wrap:wrap"><div class="muted small" style="flex:1;min-width:240px">Eiendeler, egenkapital og gjeld fra Tripletex – i år mot 31.12. i fjor.</div>
    <div class="row" style="gap:6px;align-items:end" data-pltour="balper"><label class="f" style="width:170px">Balanse per<input type="date" id="balPer" value="${PLBAL.per}" max="${today}"></label><button class="btn" id="balRef" ${PLBAL.loading ? 'disabled' : ''}>${PLBAL.loading ? '<span class="spin"></span> Henter …' : 'Hent på nytt'}</button></div></div>`;
  if (PLBAL.err) h += `<div class="note bad"><div>${esc(PLBAL.err)}</div></div>`;
  if (!D){ $('#view').innerHTML = h + (PLBAL.err ? '' : '<div class="empty"><span class="spin"></span> Henter balansen fra Tripletex …</div>'); bindBal(); return; }
  const k = PLBAL.k || 1;
  const unit = k === 1000 ? 'Beløp i 1 000 kr' : 'Beløp i kr';
  const chg = (a, b, inv) => { if (a == null || b == null || !b) return '<span class="muted">–</span>'; const v = Math.round((a - b) / Math.abs(b) * 1000) / 10; const txt = `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf1.format(Math.abs(v))} %`; return Math.abs(v) < 0.05 ? `<span class="muted">${txt}</span>` : `<span class="${(inv ? v < 0 : v > 0) ? 'pbup' : 'pbdown'}">${txt}</span>`; };
  const row = (cls, label, a, b, inv, acc) => `<tr class="${cls}"><td>${acc ? `<span class="ano" translate="no">${esc(acc)}</span> ` : ''}<span ${acc != null ? 'translate="no"' : ''}>${esc(label)}</span></td><td class="n ytd">${fmtA(a, k)}</td><td class="n">${fmtA(b, k)}</td><td class="n">${fmtA(a == null || b == null ? (a ?? 0) - (b ?? 0) : a - b, k)}</td><td class="n">${chg(a, b, inv)}</td></tr>`;
  const open = PLBAL.open || (PLBAL.open = {});
  const grp = (g, inv) => {
    if (!g.lines.length) return '';
    const tw = `<span class="tw">${open[g.id] ? '▾' : '▸'}</span>`;
    return `<tr class="sub" data-balg="${g.id}" style="cursor:pointer"><td>${tw}${esc(g.label)}</td><td class="n ytd">${fmtA(g.total[0], k)}</td><td class="n">${fmtA(g.total[1], k)}</td><td class="n">${fmtA(g.total[0] - g.total[1], k)}</td><td class="n">${chg(g.total[0], g.total[1], inv)}</td></tr>`
      + (open[g.id] ? g.lines.map(l => row('acc', l.name, l.values[0], l.values[1], inv, l.account || '')).join('') : '');
  };
  const G = id => D.groups.find(g => g.id === id);
  const T = D.totals;
  const sec = t => `<tr class="sec"><td colspan="5">${t}</td></tr>`;
  const tot = (cls, label, v, inv) => row(cls, label, v[0], v[1], inv);
  let body = sec('Eiendeler')
    + ['immaterielle', 'varige', 'finansielle'].map(id => grp(G(id))).join('') + tot('tot', 'Sum anleggsmidler', T.anlegg)
    + ['varer', 'kundefordringer', 'andre_fordringer', 'investeringer', 'bank'].map(id => grp(G(id))).join('') + tot('tot', 'Sum omløpsmidler', T.omlop)
    + tot('res', 'Sum eiendeler', T.eiendeler)
    + sec('Egenkapital og gjeld')
    + grp(G('egenkapital')) + tot('tot', 'Sum egenkapital', T.egenkapital)
    + ['avsetninger', 'langsiktig'].map(id => grp(G(id), true)).join('') + tot('tot', 'Sum langsiktig gjeld', T.langsiktig, true)
    + ['leverandorgjeld', 'skatt', 'offentlig', 'utbytte', 'annen_kortsiktig'].map(id => grp(G(id), true)).join('') + tot('tot', 'Sum kortsiktig gjeld', T.kortsiktig, true)
    + tot('tot', 'Sum gjeld', T.gjeld, true)
    + tot('fin', 'Sum egenkapital og gjeld', T.ek_og_gjeld);
  // Nøkkeltall
  const pc = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
  const ratio = (a, b) => b ? Math.round(a / b * 100) / 100 : null;
  const kp = i => ({ek: pc(T.egenkapital[i], T.eiendeler[i]), lg1: ratio(T.omlop[i], T.kortsiktig[i]), ak: T.omlop[i] - T.kortsiktig[i], bank: (G('bank') || {total: [0, 0]}).total[i]});
  const K = [kp(0), kp(1)];
  const diff = [0, 1].map(i => T.eiendeler[i] - T.ek_og_gjeld[i]);
  h += `<div class="card plrep" data-pltour="baltab">
    <div class="plhead"><h3><span>Balanse</span> · ${fd(D.dates[0])}</h3><div class="sub"><span translate="no">${esc(S.me?.org || BOOT.org || '')}</span> · <span>Sammenlignet med</span> ${fd(D.dates[1])} · <span>Kilde: Tripletex</span> · <span>hentet</span> ${esc(String(D.fetchedAt).slice(0, 16).replace('T', ' '))}</div></div>
    <div class="pltools"><div class="plseg" role="group" aria-label="Enhet"><button data-balk="1" class="${k === 1 ? 'on' : ''}">Kroner</button><button data-balk="1000" class="${k === 1000 ? 'on' : ''}">Tusen kr</button></div>
      <button class="btn sm" id="balAll">${Object.values(open).some(Boolean) ? 'Skjul kontoene' : 'Vis alle kontoer'}</button><button class="btn sm" id="balPrint">Skriv ut / PDF</button>
      <span class="small muted" style="margin-left:auto">Trykk på en linje for å se kontoene.</span></div>
    <div class="tblwrap"><table class="pltab baltab"><thead><tr><th>${unit}</th><th class="ytd">${fd(D.dates[0])}</th><th>${fd(D.dates[1])}</th><th>Endring kr</th><th>Endring %</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  h += `<div class="grid g4">
    <div class="card"><div class="small muted">Egenkapitalandel</div><div class="pltile-v">${K[0].ek == null ? '–' : pctF(K[0].ek)}</div><div class="small muted">${K[1].ek == null ? '' : `<span>i fjor</span> ${pctF(K[1].ek)}`}</div></div>
    <div class="card"><div class="small muted">Likviditetsgrad 1</div><div class="pltile-v">${K[0].lg1 == null ? '–' : nf1.format(K[0].lg1)}</div><div class="small muted"><span>omløpsmidler ÷ kortsiktig gjeld</span>${K[1].lg1 == null ? '' : ` · <span>i fjor</span> ${nf1.format(K[1].lg1)}`}</div></div>
    <div class="card"><div class="small muted">Arbeidskapital</div><div class="pltile-v" style="${K[0].ak < 0 ? 'color:var(--red)' : ''}">${kr(K[0].ak)}</div><div class="small muted"><span>i fjor</span> ${kr(K[1].ak)}</div></div>
    <div class="card"><div class="small muted">Bankinnskudd og kontanter</div><div class="pltile-v">${kr(K[0].bank)}</div><div class="small muted"><span>i fjor</span> ${kr(K[1].bank)}</div></div></div>`;
  h += `<div class="small muted"><span>Egenkapitalen inkluderer resultatet som ikke er overført ennå (resultatkontoene lukkes først ved årsoppgjøret).</span> <span>Bilag som ikke er bokført i Tripletex, er ikke med.</span>${diff.some(x => Math.abs(x) > 1) ? ' <b>Balansen går ikke opp – sjekk Tripletex.</b>' : ''}</div>`;
  $('#view').innerHTML = h; bindBal();
}
function bindBal(){
  const on = (sel, fn) => { const el = document.querySelector(sel); if (el) el.onclick = fn; };
  bindNav();
  on('#balRef', () => { PLBAL.data = null; PLBAL.err = ''; render(); });
  const per = $('#balPer'); if (per) per.onchange = () => { if (/^\d{4}-\d{2}-\d{2}$/.test(per.value)){ PLBAL.per = per.value; PLBAL.data = null; PLBAL.err = ''; render(); } };
  document.querySelectorAll('[data-balk]').forEach(b => b.onclick = () => { PLBAL.k = Number(b.dataset.balk); render(); });
  document.querySelectorAll('[data-balg]').forEach(r => r.onclick = () => { PLBAL.open[r.dataset.balg] = !PLBAL.open[r.dataset.balg]; render(); });
  on('#balAll', () => { const any = Object.values(PLBAL.open).some(Boolean); PLBAL.open = any ? {} : Object.fromEntries((PLBAL.data?.groups || []).map(g => [g.id, true])); render(); });
  on('#balPrint', () => window.print());
}
/* ================= Navigasjon mellom sidene i Nøkkeltall =================
 * Samme knapperad på alle sidene (Nøkkeltall, P/L, Balanse, Budsjett) med siden man er på uthevet,
 * og «Vis meg rundt» (pluss «Les inn P/L» på P/L-siden) til høyre. */
function plNavHtml(active, title){
  const d = cur();
  const tab = (id, key, label) => `<button class="btn sm${active === key ? ' primary' : ''}" id="${id}" ${active === key ? 'aria-current="page"' : ''}>${label}</button>`;
  const imp = active === 'pl' ? `<button class="btn sm" id="plImport" ${PLS.busy ? 'disabled' : ''}>${PLS.busy ? `<span class="spin"></span> ${esc(PLS.busy)}` : '+ Les inn P/L'}</button>` : '';
  return `<div class="row between plnav" style="align-items:center;gap:10px;flex-wrap:wrap"><h2 style="margin:0">${title}</h2>
    <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center"><div class="row" style="gap:6px;flex-wrap:wrap" data-pltour="nav" role="navigation" aria-label="Nøkkeltall">${tab('plHome', 'home', 'Nøkkeltall')}${d ? tab('plOpen', 'pl', 'P/L') : ''}${tab('plBalanse', 'balanse', 'Balanse')}${tab('plBudget', 'budget', 'Budsjett')}</div>${imp}<button class="btn sm" id="plTour">Vis meg rundt</button></div></div>`;
}
function bindNav(){
  const on = (sel, fn) => { const el = document.querySelector(sel); if (el) el.onclick = fn; };
  const go = mode => { const doGo = () => { if (PLS.mode === 'budget'){ PLB.dirty = false; PLB.draft = null; PLB.data = null; } PLS.mode = mode; $('#main').scrollTop = 0; render(); };
    if (PLS.mode === mode) return;
    if (PLS.mode === 'budget' && PLB.dirty) confirmBox('Forlate budsjettet?', 'Endringene er ikke lagret.', 'Forlat uten å lagre', doGo); else doGo(); };
  on('#plHome', () => go(null)); on('#plOpen', () => go('pl')); on('#plBalanse', () => go('balanse')); on('#plBudget', () => go('budget'));
  on('#plImport', () => importDialog());
  on('#plTour', () => plTour());
}

/* ================= Fjorårets tall (justert sammenligning) =================
 * Samme måneder i fjor, fra andre innleste regnskap eller Tripletex (app/api/pl/[id]/fjor). */
const PLFJ = {};
async function fjorLoad(id){
  PLFJ[id] = {loading: true};
  try { PLFJ[id] = await api('GET', `/api/pl/${encodeURIComponent(id)}/fjor`); }
  catch(e){ PLFJ[id] = {months: {}, error: e.message || ''}; }
  if (view === 'pl' && !PLS.mode && cur() && cur().id === id) render();
}
const ymPrev = k => `${+k.slice(0, 4) - 1}${k.slice(4)}`;
const ymLbl = k => `${PL_MON.nbS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
/** «jan–nov 2025», «nov 2025», «nov 2024–okt 2025»; måneder som ikke henger sammen listes */
function ymRange(keys){
  const k = [...keys].sort(); if (!k.length) return '';
  const n = x => +x.slice(0, 4) * 12 + +x.slice(5) - 1;
  if (k.length > 1 && k.some((x, i) => i && n(x) !== n(k[i - 1]) + 1)) return k.map(ymLbl).join(', ');
  const a = k[0], b = k[k.length - 1];
  return a === b ? ymLbl(a) : a.slice(0, 4) === b.slice(0, 4) ? `${PL_MON.nbS[+a.slice(5) - 1]}–${ymLbl(b)}` : `${ymLbl(a)}–${ymLbl(b)}`;
}
const FJ_KEYS = ['salg', 'varekost', 'lonn', 'bruttofortjeneste', 'ebitda', 'driftsresultat', 'resultat_for_skatt'];
/** Fjorårets summer for kolonnen. Bare måneder som finnes begge år sammenlignes; mangler noen fjorårsmåneder
 *  (f.eks. fordi stedet åpnet i løpet av fjoråret), regnes også årets tall bare for de samme månedene (now). */
function fjorCol(d, rep, ci){
  const F = PLFJ[d.id]; if (!F || !F.months) return null;
  const c = rep.cols[ci];
  const idx = c.kind === 'ytd' ? rep.cols.map((x, i) => x.kind === 'actual' ? i : -1).filter(i => i >= 0) : c.kind === 'actual' ? [ci] : [];
  if (!idx.length || !idx.every(i => /^\d{4}-\d{2}$/.test(rep.cols[i].key))) return null;
  const both = idx.filter(i => F.months[ymPrev(rep.cols[i].key)]);
  if (!both.length) return null;
  const v = {}, now = {};
  for (const i of both){ const m = F.months[ymPrev(rep.cols[i].key)]; for (const k of FJ_KEYS){ v[k] = (v[k] || 0) + (m[k] || 0); now[k] = (now[k] || 0) + (rowVal(rep, k, i) || 0); } }
  const partial = both.length < idx.length;
  const keysLy = both.map(i => ymPrev(rep.cols[i].key));
  return {v, now: partial ? now : null, partial, label: ymRange(keysLy),
    curLabel: partial ? ymRange(both.map(i => rep.cols[i].key)) : null,
    missing: partial ? ymRange(idx.filter(i => !both.includes(i)).map(i => ymPrev(rep.cols[i].key))) : '',
    src: [...new Set(keysLy.map(k => F.source && F.source[k]).filter(Boolean))]};
}
/** Merknad når fjoråret ikke er et helt driftsår */
function startedNote(F){ return F && F.started ? `<span>Stedet åpnet i</span> ${plLb(ymLbl(F.started))} <span>(første måned med vanlig drift), så tallene for</span> ${F.started.slice(0, 4)} <span>er ikke komplette.</span>` : ''; }
/** «+3,5 % mot jan–nov 2025»: kroner i %, andeler i prosentpoeng. Grønn = bedre, rød = dårligere. */
function fjorTxt(a, b, label, opt, curLabel){
  if (a == null || b == null) return '';
  let x, unit;
  if (opt.pp){ x = Math.round((a - b) * 10) / 10; unit = 'pp'; }
  else { if (!b) return ''; x = Math.round((a - b) / Math.abs(b) * 1000) / 10; unit = '%'; }
  const good = opt.cost ? x < 0 : x > 0;
  const txt = `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf1.format(Math.abs(x))} ${unit}`;
  const cls = Math.abs(x) < 0.05 ? '' : good ? 'color:var(--green)' : 'color:var(--red)';
  return `<b style="${cls}">${txt}</b> ${curLabel ? plLb(curLabel) + ' ' : ''}<span>mot</span> ${plLb(label)}`;
}

/* ================= Hovedvisning ================= */
// På Oversikt: trykk på en linje i kostnadskortene åpner Økonomi med forklaringen for den posten
document.addEventListener('click', e => { const el = e.target.closest && e.target.closest('[data-pkhome] [data-plkey]'); if (!el) return; const key = el.dataset.plkey; PLS.mode = 'home'; go('pl'); setTimeout(() => { const d = cur(); if (d) detail(d, key); }, 0); });
/* ================= KOSTNADSKONTROLL OG RESULTATPROFIL (Økonomi og Oversikt) =================
   Fra resultatregnskapet for samme periode som nøkkeltallene under (valgt kolonne, ellers sum hittil i år).
   Energi = kontogruppe 62 + strøm/varme ført under lokaler (6340–6359 eller navn med strøm/energi/varme).
   Målene er veiledende tommelfingerregler for serveringssteder. */
const PL_GOALS = {lonn: 32, varekost: 30, energi: 3, prime: 62, lokaler: 10, ebitda: 10};
const isEnergyRow = r => r.kind === 'account' && (r.key === 'energi' || (r.key === 'lokaler' && ((n => n >= 6340 && n <= 6359)(parseInt(String(r.account || ''), 10)) || (!r.account && /strøm|energi|lys og varme|fjernvarme|oppvarming/i.test(r.label || '')))));
function plCostCardsHtml(d){
  if (!d || !d.report) return '';
  const rep = d.report, cols = rep.cols;
  const ci = PLS.col != null && PLS.col < cols.length ? PLS.col : (rep.hasYtd ? cols.length - 1 : defCol(rep));
  const col = cols[ci]; if (!col || col.kind === 'budget') return '';
  const salg = rowVal(rep, 'salg', ci), drInnt = salg + (rowVal(rep, 'annen_inntekt', ci) || 0);
  if (!salg || salg <= 0) return '';
  const lonn = rowVal(rep, 'lonn', ci) || 0, vare = rowVal(rep, 'varekost', ci) || 0, lok = rowVal(rep, 'lokaler', ci) || 0, ebitda = rowVal(rep, 'ebitda', ci);
  const energi = rep.rows.filter(isEnergyRow).reduce((a, r) => a + (r.values[ci] || 0), 0);
  const lokEx = lok - rep.rows.filter(r => isEnergyRow(r) && r.key === 'lokaler').reduce((a, r) => a + (r.values[ci] || 0), 0);
  const pc = v => v / salg * 100;
  const G = PL_GOALS;
  // Kostnadskontroll: tre kostnader i % av salget, med mål
  const items = [
    {k: 'lonn_pst', name: 'Personalkostnader', v: lonn, pct: pc(lonn), goal: G.lonn, color: 'var(--green)'},
    {k: 'varekost_pst', name: 'Varekostnad', v: vare, pct: pc(vare), goal: G.varekost, color: 'var(--amber)'},
    {k: 'energi', name: 'Energi', v: energi, pct: pc(energi), goal: G.energi, color: 'var(--blue)'},
  ];
  const tot = items.reduce((a, x) => a + Math.max(0, x.v), 0);
  const R = 52, C = 2 * Math.PI * R; let off = 0;
  const donut = tot > 0 ? `<svg viewBox="0 0 140 140" class="pk-donut" role="img" aria-label="Fordeling av kostnadene">${items.map(x => { const len = Math.max(0, x.v) / tot * C; const seg = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${x.color}" stroke-width="22" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)"><title>${x.name}: ${kr(x.v)}</title></circle>`; off += len; return seg; }).join('')}<text x="70" y="66" text-anchor="middle" class="pk-dt">${nf1.format(pc(tot))} %</text><text x="70" y="84" text-anchor="middle" class="pk-ds">av salget</text></svg>` : '';
  const bar = x => { const over = x.pct > x.goal; const max = Math.max(x.goal * 1.5, x.pct); return `<div class="pk-row click" data-plkey="${x.k}" role="button" tabindex="0"><span class="pk-dot" style="background:${x.color}"></span><span class="pk-name">${x.name}</span><span class="pk-track"><i style="width:${Math.min(100, x.pct / max * 100).toFixed(1)}%;background:${x.color}"></i><b style="left:${(x.goal / max * 100).toFixed(1)}%" title="Mål ${x.goal} %"></b></span><span class="pk-v num">${nf1.format(x.pct)} %</span><span class="pk-goal ${over ? 'over' : 'ok'}"><span>Mål</span> ≤ ${x.goal} %</span></div>`; };
  const card1 = `<div class="card grid" style="gap:12px" data-pltour="kostnad"><div><h3 style="margin:0">Kostnadskontroll</h3><div class="small muted"><span>I prosent av salget</span> · <span translate="no">${esc(plL(col.label))}</span></div></div>
    <div class="pk-wrap">${donut}<div class="pk-rows">${items.map(bar).join('')}</div></div>
    <div class="small muted"><span>Sum</span> ${kr(tot)} <span>av</span> ${kr(salg)} <span>i salg. Energi er kontogruppe 62 og strøm/varme ført under lokaler (6340–6359). Trykk på en linje for kontoene bak.</span></div></div>`;
  // Resultatprofil: hvor nær målet hver post er (100 = på målet, ytterst = 25 % bedre enn målet)
  const ax = [
    {k: 'ebitda_pst', name: 'EBITDA', v: ebitda == null ? null : ebitda / (drInnt || salg) * 100, goal: G.ebitda, hi: true},
    {k: 'lonn_pst', name: 'Personal', v: pc(lonn), goal: G.lonn},
    {k: 'varekost_pst', name: 'Varekost', v: pc(vare), goal: G.varekost},
    {k: 'prime_pst', name: 'Prime cost', v: pc(lonn + vare), goal: G.prime},
    {k: 'energi', name: 'Energi', v: pc(energi), goal: G.energi},
    {k: 'lokaler_pst', name: 'Lokaler', v: pc(lokEx), goal: G.lokaler},
  ];
  const score = a => a.v == null ? 0 : a.hi ? (a.v <= 0 ? 0 : a.v / a.goal * 100) : (a.v <= 0 ? 125 : a.goal / a.v * 100);
  const S0 = 125, cx = 170, cy = 122, rr = 84;
  const pt = (i, sc) => { const ang = -Math.PI / 2 + i * 2 * Math.PI / ax.length; const r = Math.max(0, Math.min(S0, sc)) / S0 * rr; return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)]; };
  const ring = sc => ax.map((_, i) => pt(i, sc).map(n => n.toFixed(1)).join(',')).join(' ');
  const poly = ax.map((a, i) => pt(i, score(a)).map(n => n.toFixed(1)).join(',')).join(' ');
  const lab = (a, i) => { const [x, y] = pt(i, S0 + 36); const anc = Math.abs(x - cx) < 4 ? 'middle' : x > cx ? 'start' : 'end'; return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anc}" class="pk-al">${a.name}</text>`; };
  const radar = `<svg viewBox="0 0 340 244" class="pk-radar" role="img" aria-label="Resultatprofil mot målene">${[25, 50, 75, 125].map(sc => `<polygon points="${ring(sc)}" class="pk-grid"/>`).join('')}<polygon points="${ring(100)}" class="pk-goalring"/>${ax.map((_, i) => { const [x, y] = pt(i, S0); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="pk-grid"/>`; }).join('')}<polygon points="${poly}" class="pk-area"/>${ax.map((a, i) => { const [x, y] = pt(i, score(a)); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" class="pk-pt ${score(a) >= 100 ? 'ok' : 'over'}"/>`; }).join('')}${ax.map(lab).join('')}</svg>`;
  const list = ax.map(a => { const ok = score(a) >= 100; return `<div class="pk-li click" data-plkey="${a.k}" role="button" tabindex="0"><span>${a.name}</span><span class="num ${a.v == null ? '' : ok ? 'pos' : 'neg'}">${a.v == null ? '–' : nf1.format(a.v) + ' %'}</span><span class="small muted">${a.hi ? '≥' : '≤'} ${a.goal} %</span></div>`; }).join('');
  const card2 = `<div class="card grid" style="gap:10px" data-pltour="profil"><div><h3 style="margin:0">Resultatprofil</h3><div class="small muted"><span>Hvor nær målet hver post er</span> · <span translate="no">${esc(plL(col.label))}</span></div></div>
    ${radar}<div class="pk-list">${list}</div>
    <div class="small muted"><span>Den stiplede linjen er målet. Innenfor den er posten dårligere enn målet, utenfor er den bedre. Målene er veiledende for serveringssteder.</span></div></div>`;
  return `<div class="grid g2 pk-grid2">${card1}${card2}</div>`;
}

function vPL(){
  if (PLS.mode === 'budget') return vBudget();
  if (PLS.mode === 'balanse') return vBalanse();
  if (!PLS.loaded){ $('#view').innerHTML = '<div class="empty"><span class="spin"></span> Henter resultatregnskap …</div>'; plLoad(); return; }
  const d = cur();
  // Nøkkeltall er forsiden; resultatregnskapet (P/L) har egen visning bak knappen «P/L»
  const ISPL = PLS.mode === 'pl' && !!d;
  let h = plNavHtml(ISPL ? 'pl' : 'home', ISPL ? 'Resultatregnskap (P/L)' : 'Nøkkeltall');
  if (d && !ISPL && !plTourSeen(true)) h += `<div class="note info small"><div><b>Ny på denne siden?</b> <span>Ta en kort omvisning, så viser vi hva du finner hvor.</span></div><div class="row" style="gap:6px"><button class="btn sm primary" id="plTourGo">Vis meg rundt</button><button class="btn sm" id="plTourNo">Nei takk</button></div></div>`;
  if (PLS.err) h += `<div class="note bad"><div>${esc(PLS.err)}</div></div>`;
  // Restoq-innsikt: avvik med forklaring og tiltak (samme kort som på Oversikt)
  if (!ISPL && typeof insightsCardHtml === 'function' && typeof NO_RESTOQ !== 'undefined' && !NO_RESTOQ) h += insightsCardHtml({tour: true});
  // Kassen (Katria): dagens og gårsdagens omsetning øverst på forsiden (samme kort som på Oversikt)
  if (!ISPL && typeof katriaCardHtml === 'function'){ const kc = katriaCardHtml(); if (kc) h += kc.replace('<div class="card grid home-card"', '<div data-pltour="kassen" class="card grid home-card"'); }
  // Omsetning per dag denne uka mot forrige uke og samme uke i fjor (samme kort som på Oversikt)
  if (!ISPL && typeof revPeriodCardHtml === 'function') h += revPeriodCardHtml() + benchCardHtml();
  // Personal (vaktplan fra Planday denne uka, med perioden synlig) – for dem med tilgang til Personal
  if (!ISPL && typeof staffCardHtml === 'function' && typeof BOOT !== 'undefined' && BOOT && BOOT.staffPlan) h += staffCardHtml().replace('<div class="card grid home-card"', '<div data-pltour="personal" class="card grid home-card"');
  // RevPASH (omsetning per setetime) fra kassetallene og kapasiteten
  if (!ISPL && typeof revpashCardHtml === 'function') h += revpashCardHtml();
  // Kostnadskontroll og resultatprofil fra resultatregnskapet (samme periode som P/L-nøkkeltallene)
  if (!ISPL && d) h += plCostCardsHtml(d);
  // Vare og lager (varekost %, lagerverdi med omløp og siste telling, avskrivning %) – samme kort som på Oversikt
  if (!ISPL && typeof vlCard === 'function' && typeof NO_RESTOQ !== 'undefined' && !NO_RESTOQ) h += vlCard({tour: true});
  // Nøkkeltall som på Proff (samme som på Oversikt), med mulighet for å bore ned – når Tripletex er koblet til
  if (!ISPL && PLS.tripletex && typeof kfHomeHtml === 'function') h += `<div class="card grid" style="gap:10px" data-pltour="kf"><h3 style="margin:0">Lønnsomhet, likviditet og soliditet</h3>${kfHomeHtml(true)}${typeof kfPeriodHtml === 'function' ? kfPeriodHtml(d && PLFJ[d.id] && PLFJ[d.id].started, PL_ADMIN) : ''}</div>`;
  if (!PLS.ai) h += `<div class="note warn small"><div>AI-lesing er ikke satt opp (ANTHROPIC_API_KEY i Render). Bare henting fra Tripletex virker, og uten forklaringer.</div></div>`;
  if (!d){
    h += `<div class="card grid" style="gap:10px"><h3>Kom i gang</h3>
      <div>Last opp et resultatregnskap fra regnskapsføreren eller regnskapssystemet – gjerne med flere perioder (måneder eller år) så utviklingen kan sammenlignes.</div>
      <ul class="wtips"><li>PDF, Excel (.xlsx, .ods) eller CSV. Fra Tripletex: Rapporter → Resultatregnskap → eksporter, eller hent direkte nedenfor når Tripletex er koblet til.</li>
      <li>Claude leser dokumentet og fordeler kontoene på postene i Norsk Standard kontoplan (NS 4102). Alle summer og nøkkeltall regnes ut av Restoq og kontrolleres mot summene i dokumentet.</li>
      <li>Hver post, sum og nøkkeltall kan åpnes: du ser kontoene bak tallet, utviklingen og en forklaring.</li></ul>
      <div class="row"><button class="btn primary" data-plimp="fil">Last opp fil</button>${PLS.tripletex ? '<button class="btn" data-plimp="ttx">Hent fra Tripletex</button>' : ''}</div></div>`;
    $('#view').innerHTML = h; bindMain(null); return;
  }
  const rep = d.report; const cols = rep.cols;
  if (PLS.col == null || PLS.col >= cols.length) PLS.col = rep.hasYtd ? cols.length - 1 : defCol(rep);
  const ci = PLS.col; const col = cols[ci];
  PLS.per = col.pi != null ? col.pi : defPer(d);
  const pc = prevCol(rep, ci);
  ensureStyle();
  // På forsiden står P/L-nøkkeltallene i et eget kort, med samme utseende som «Lønnsomhet, likviditet og soliditet»
  if (!ISPL) h += '<div class="card grid plcard" style="gap:10px">';
  h += `<div class="row plsel" style="gap:10px;flex-wrap:wrap;align-items:end">
    ${PLS.items.length > 1 ? `<label class="f" style="min-width:240px;flex:1">Regnskap<select id="plSel">${PLS.items.map(x => `<option value="${esc(x.id)}" ${x.id === d.id ? 'selected' : ''} translate="no">${esc(plL(plName(x.name)))} · ${x.statement.periods.length} per.</option>`).join('')}</select></label>` : `<div style="flex:1">${ISPL ? '<b translate="no">' : '<h3 style="margin:0" translate="no">'}P/L ${esc(plL(col.kind === 'ytd' ? periodLabel(d) : col.label))}${ISPL ? '</b>' : '</h3>'}<div class="isub">${esc(d.source.type === 'tripletex' ? 'Hentet fra Tripletex' : (d.source.fileName || ''))} · ${fmtDL(String(d.at).slice(0, 10))}</div></div>`}
    <label class="f" style="min-width:200px" data-pltour="col">Nøkkeltall for<select id="plCol">${cols.map((c, i) => `<option value="${i}" ${i === ci ? 'selected' : ''}>${esc(plL(c.label))}${c.kind === 'budget' ? ' (budsjett)' : ''}</option>`).join('')}</select></label></div>`;

  // Kontroll og datakvalitet
  const bad = (d.calc.checks || []).filter(c => !c.ok); const nOk = (d.calc.checks || []).length - bad.length;
  if (!ISPL){} else if ((d.calc.warnings || []).length || bad.length) h += `<div class="note warn"><div><b>Sjekk tallene</b><ul class="wtips" style="margin-top:6px">${d.calc.warnings.map(w => `<li>${esc(w)}</li>`).join('')}${bad.slice(0, 6).map(c => `<li><span translate="no">${esc(c.label)}</span> · ${esc(c.period)}: <span>i dokumentet</span> ${kr(c.printed)}, <span>sum av linjene</span> ${kr(c.computed)} (<span>avvik</span> ${sgn(c.diff)} kr)</li>`).join('')}</ul></div></div>`;
  else if ((d.calc.checks || []).length) h += `<div class="note good small"><div>✓ ${nOk} <span>summer i dokumentet stemmer med summen av linjene.</span></div></div>`;
  // Kort hjelpetekst: tallene kan åpnes
  if (ISPL && d.stale) h += `<div class="note info small"><div>Tallene er endret etter at forklaringen ble laget (kontoer flyttet eller varelager lagt inn). Tallene er oppdatert, men teksten kan være utdatert. <button class="btn sm" data-plexplain>Lag ny forklaring</button></div></div>`;

  if (!ISPL){
  // Nøkkeltall for valgt kolonne (samme tall som nøkkeltalltabellen), med endring mot forrige periode og mot samme periode i fjor
  const KP = rep.kpis; const kv = (i, c) => KP[i].values[c];
  const dKr = i => { if (pc == null) return ''; const a = kv(i, ci), b = kv(i, pc); if (a == null || b == null) return ''; return `${sgn(a - b)} kr <span>mot</span> ${plLb(cols[pc].label)}`; };
  const dPt = i => { if (pc == null) return ''; const a = kv(i, ci), b = kv(i, pc); if (a == null || b == null) return ''; const x = Math.round((a - b) * 10) / 10; return `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf1.format(Math.abs(x))} <span>prosentpoeng mot</span> ${plLb(cols[pc].label)}`; };
  const dSalg = () => { if (pc == null) return ''; const a = kv(0, ci), b = kv(0, pc); if (a == null || !b) return ''; const x = Math.round((a - b) / b * 1000) / 10; return `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf1.format(Math.abs(x))} % <span>mot</span> ${plLb(cols[pc].label)}`; };
  if (!PLFJ[d.id]) fjorLoad(d.id);
  const FJ = fjorCol(d, rep, ci); const L = FJ && FJ.v;
  const lyPct = (n) => L && L.salg ? Math.round(n / L.salg * 1000) / 10 : null;
  // Mangler noen fjorårsmåneder, sammenlignes bare de samme månedene i år (A), ellers kolonnens tall
  const A = FJ && FJ.now; const pN = (n, sl) => sl ? Math.round(n / sl * 1000) / 10 : null;
  const nw = (colVal, f) => A ? f(A) : colVal;
  const yo = (a, b, opt) => FJ ? fjorTxt(a, b, FJ.label, opt || {}, FJ.curLabel) : '';
  const tile = (key, title, main, sub, neg, yoy) => `<div class="card click pltile" data-plkey="${key}"><div class="small muted">${esc(title)}</div><div class="pltile-v num" style="${neg ? 'color:var(--red)' : ''}">${main}</div>${yoy ? `<div class="small">${yoy}</div>` : ''}<div class="small muted">${sub || ''}</div></div>`;
  h += `<div class="grid g4 pltiles" data-pltour="tiles">
    ${tile('salg', 'Salgsinntekter (netto)', kr(kv(0, ci)), dSalg(), false, L && yo(nw(kv(0, ci), x => x.salg), L.salg))}
    ${tile('bruttofortjeneste', 'Bruttomargin', pctF(kv(2, ci)), dPt(2), false, L && yo(nw(kv(2, ci), x => pN(x.bruttofortjeneste, x.salg)), lyPct(L.bruttofortjeneste), {pp: true}))}
    ${tile('varekost_pst', 'Varekostnad i % av salg', pctF(kv(3, ci)), dPt(3), false, L && yo(nw(kv(3, ci), x => pN(x.varekost, x.salg)), lyPct(L.varekost), {pp: true, cost: true}))}
    ${tile('lonn_pst', 'Lønnskostnader i % av salg', pctF(kv(4, ci)), dPt(4), false, L && yo(nw(kv(4, ci), x => pN(x.lonn, x.salg)), lyPct(L.lonn), {pp: true, cost: true}))}
    ${tile('prime_pst', 'Prime cost i % av salg', pctF(kv(5, ci)), dPt(5), false, L && yo(nw(kv(5, ci), x => pN(x.varekost + x.lonn, x.salg)), lyPct(L.varekost + L.lonn), {pp: true, cost: true}))}
    ${tile('ebitda', 'Resultat før avskrivninger (EBITDA)', kr(rowVal(rep, 'ebitda', ci)), `${pctF(kv(8, ci))} <span>av salget</span>`, rowVal(rep, 'ebitda', ci) < 0, L && yo(nw(rowVal(rep, 'ebitda', ci), x => x.ebitda), L.ebitda))}
    ${tile('driftsresultat', 'Driftsresultat (EBIT)', kr(kv(9, ci)), [pctF(kv(10, ci)), dKr(9)].filter(Boolean).join(' · '), kv(9, ci) < 0, L && yo(nw(kv(9, ci), x => x.driftsresultat), L.driftsresultat))}
    ${tile('resultat_for_skatt', 'Resultat før skatt', kr(kv(11, ci)), dKr(11), kv(11, ci) < 0, L && yo(nw(kv(11, ci), x => x.resultat_for_skatt), L.resultat_for_skatt))}
  </div>`;
  // Info under boksene, kompakt: sammenligningen mot i fjor, hjelpetekst og når kassetallene sist ble hentet
  const FS = PLFJ[d.id];
  const src = FJ ? ` <span>Kilde:</span> <span translate="no">${esc(FJ.src.map(x => x === 'tripletex' ? 'Tripletex' : 'P/L').join(' + '))}</span>.` : '';
  const info = [];
  if (FJ && !FJ.partial) info.push(`<span>Sammenlignet med samme måneder i fjor</span> (${plLb(FJ.label)})<span>, justert for periodelengde og sesong.</span>${src}`);
  else if (FJ) info.push(`<span>Sammenligningen mot i fjor gjelder bare</span> ${plLb(FJ.curLabel)} <span>mot</span> ${plLb(FJ.label)} <span>(ingen tall for</span> ${plLb(FJ.missing)}<span>); tallet i boksen er hele perioden.</span> ${startedNote(FS)}${src}`);
  else if (FS && !FS.loading && ['actual', 'ytd'].includes(col.kind)) info.push(FS.error ? `<span>Fant ikke fjorårets tall:</span> ${esc(FS.error)}` : FS.started ? `<span>Ingen sammenligning mot samme periode i fjor.</span> ${startedNote(FS)}` : '<span>Sammenligning mot i fjor vises når tallene for de samme månedene i fjor finnes.</span>');
  if (FJ) info.push('<span>Kroner i %, andeler i prosentpoeng (pp); grønn er bedre, rød dårligere.</span>');
  info.push('<span>Trykk på et tall for å få forklart hva som ligger bak.</span>');
  h += `<div class="small muted plfj">${info.join(' ')}</div></div>`;
  $('#view').innerHTML = h; bindMain(d); return;
  }

  // Oppstillingen (malens linjer, disposisjon som About Contrasts sin P/L, kundens farger)
  h += stmtHtml(d, rep, ci);
  h += `<div class="small muted plfj"><span>Trykk på et tall eller en linje for å få forklart hva som ligger bak – kontoene, utviklingen og hva tallet betyr.</span></div>`;
  h += stockHtml(d);
  h += kpiHtml(d, rep, ci);

  // Oppsummering og kommentarer fra Claude, med administratorens rettelser (d.view)
  const V = d.view;
  if (V && (V.summary || (V.highlights || []).length)){
    h += `<div class="card grid" style="gap:10px" data-pltour="summary"><div class="row between"><h3>Hva tallene viser</h3><span class="small muted">Claude · ${fmtDL(String(d.explainedAt || d.at).slice(0, 10))}</span></div>
      ${V.summary ? cmt(d, 'summary', `<p style="margin:0">${esc(V.summary)}</p>`) : addBtn('summary', 'Skriv oppsummering')}
      ${(V.highlights || []).length ? `<div class="grid g2" style="gap:8px">${V.highlights.map((x, i) => `<div class="note ${x.tone === 'positiv' ? 'good' : x.tone === 'negativ' ? 'bad' : 'info'} small" style="margin:0"><div style="width:100%">${cmt(d, V.paths.highlights[i], `<b>${esc(x.title)}</b><div>${esc(x.detail)}</div>`)}</div></div>`).join('')}</div>` : ''}
      <div class="row between" style="gap:8px;flex-wrap:wrap"><div class="small muted">Forklaringene er laget av Claude ut fra tallene i regnskapet og kan inneholde feil. Du kan rette dem (✎) eller stille oppfølgingsspørsmål (💬). Sjekk viktige beslutninger med regnskapsføreren.</div>${addBtn('highlights', '+ Legg til funn')}</div></div>`;
  } else if (PLS.ai && !d.explanation) h += `<div class="card row between"><div>Forklaringen mangler${d.explainError ? `: ${esc(d.explainError)}` : '.'}</div><button class="btn primary" data-plexplain ${PLS.busy ? 'disabled' : ''}>Lag forklaring</button></div>`;

  if (V){
    h += `<div class="card grid" style="gap:8px"><div class="row between"><h3>Forslag til tiltak</h3>${addBtn('actions', '+ Legg til tiltak')}</div>${(V.actions || []).map((a, i) => `<div class="wzinv">${cmt(d, V.paths.actions[i], `<b>${esc(a.title)}</b><div>${esc(a.detail)}</div>${a.effect ? `<div class="small muted">${esc(a.effect)}</div>` : ''}`)}</div>`).join('') || '<div class="small muted">Ingen tiltak.</div>'}</div>`;
    h += `<div class="card grid" style="gap:8px"><div class="row between"><h3>Spørsmål til regnskapsføreren</h3><div class="row" style="gap:6px">${(V.questions || []).length ? '<button class="btn sm" id="plCopyQ">Kopier spørsmålene</button>' : ''}${addBtn('questions', '+ Legg til spørsmål')}</div></div>${(V.questions || []).map((q, i) => `<div class="wzinv">${cmt(d, V.paths.questions[i], `<div>${i + 1}. ${esc(q)}</div>`)}</div>`).join('') || '<div class="small muted">Ingen spørsmål.</div>'}</div>`;
    if ((V.dataQuality || []).length) h += `<div class="card grid" style="gap:8px"><div class="row between"><h3>Usikkerhet i tallgrunnlaget</h3>${addBtn('dataQuality', '+ Legg til merknad')}</div>${V.dataQuality.map((q, i) => `<div class="wzinv">${cmt(d, V.paths.dataQuality[i], `<div>${esc(q)}</div>`)}</div>`).join('')}</div>`;
  }
  if ((d.statement.notes || []).length) h += `<div class="card"><h3>Merknader fra innlesingen</h3><ul class="wtips">${d.statement.notes.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>`;

  // Spør om tallene
  if (PLS.ai) h += `<div class="card grid" style="gap:10px" data-pltour="ask"><h3>Spør om tallene</h3>
    ${(d.qa || []).filter(x => !x.about).slice(-6).map(x => `<div class="wzinv"><div class="small muted">${esc(x.by)} · ${fmtDL(String(x.at).slice(0, 10))}</div><b>${esc(x.q)}</b><div style="white-space:pre-wrap;margin-top:4px">${esc(x.a)}</div></div>`).join('')}
    <label class="f">Spørsmål<textarea id="plQ" rows="2" placeholder="F.eks. Hvorfor økte lønnskostnadene i mars?"></textarea></label>
    <div class="row"><button class="btn primary" id="plAsk" ${PLS.asking ? 'disabled' : ''}>${PLS.asking ? '<span class="spin"></span> Tenker …' : 'Spør'}</button></div></div>`;

  h += `<div class="row" style="justify-content:flex-end;gap:8px">${d.source.fileId ? `<a class="btn sm" href="/api/pl/${encodeURIComponent(d.id)}/file">Last ned originalfil</a>` : ''}<button class="btn sm" id="plRename">Gi nytt navn</button>${d.explanation && PLS.ai ? `<button class="btn sm" data-plexplain ${PLS.busy ? 'disabled' : ''}>Lag ny forklaring</button>` : ''}<button class="btn sm danger" id="plDel">Slett</button></div>`;
  $('#view').innerHTML = h;
  bindMain(d);
}

function bindMain(d){
  const on = (sel, fn) => { const el = document.querySelector(sel); if (el) el.onclick = fn; };
  if (typeof bindKf === 'function') bindKf($('#view'));
  bindNav();
  // Åpningsmåned (administrator): brukes når fjoråret ikke er et helt driftsår
  document.querySelectorAll('[data-kfopened]').forEach(a => a.onclick = e => { e.preventDefault();
    const F = d && PLFJ[d.id] || {};
    modal(`<h3>Åpningsmåned</h3><div class="small muted">Måneden stedet åpnet (startet vanlig drift). Fjorårets tall før denne måneden sammenlignes ikke, og nøkkeltallene for åpningsåret merkes som ufullstendige.${F.auto ? ` <span>Anslått ut fra omsetningen:</span> <span translate="no">${esc(ymLbl(F.auto))}</span>.` : ''}</div>
      <label class="f">Åpnet<input type="month" id="kfOpened" value="${esc(F.opened || F.started || '')}"></label>
      <div class="row between"><button class="btn" id="kfOpenedAuto">Bruk automatisk</button><div class="row" style="gap:6px"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="kfOpenedOk">Lagre</button></div></div>`, m => {
      const save = async v => { try { await api('POST', '/api/pl/oppsett', {opened: v}); closeModal(); for (const k in PLFJ) delete PLFJ[k]; render(); toast('Åpningsmåneden er lagret.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
      m.querySelector('#kfOpenedOk').onclick = () => save(m.querySelector('#kfOpened').value || null);
      m.querySelector('#kfOpenedAuto').onclick = () => save(null);
    });
  });
  document.querySelectorAll('[data-plimp]').forEach(b => b.onclick = () => importDialog(b.dataset.plimp));
  if (!d) return;
  const sel = $('#plSel'); if (sel) sel.onchange = () => { PLS.sel = sel.value; PLS.per = null; PLS.col = null; render(); };
  const cs = $('#plCol'); if (cs) cs.onchange = () => { PLS.col = Number(cs.value); render(); };
  document.querySelectorAll('[data-plsec]').forEach(el => el.onclick = () => { const o = PLX.open[d.id] = {...(PLX.open[d.id] || {})}; o[el.dataset.plsec] = !o[el.dataset.plsec]; saveView(); render(); });
  document.querySelectorAll('[data-plk]').forEach(b => b.onclick = () => { PLX.k = Number(b.dataset.plk); saveView(); render(); });
  document.querySelectorAll('[data-plexp]').forEach(b => b.onclick = () => { const on = b.dataset.plexp === '1'; const o = {}; d.report.rows.forEach(r => { if (r.kind === 'section') o[r.section] = on; }); PLX.open[d.id] = o; saveView(); render(); });
  document.querySelectorAll('[data-plkey]').forEach(el => el.onclick = () => detail(d, el.dataset.plkey));
  document.querySelectorAll('[data-plexplain]').forEach(b => b.onclick = () => reExplain(d));
  bindComments(document.getElementById('view'), d);
  bindStock(document.getElementById('view'), d);
  on('#plCopyQ', () => { const t = (d.view.questions || []).map((q, i) => `${i + 1}. ${q}`).join('\n'); navigator.clipboard?.writeText(t).then(() => toast('Spørsmålene er kopiert.'), () => toast('Kunne ikke kopiere.')); });
  on('#plAsk', () => ask(d));
  const qa = $('#plQ'); if (qa){ qa.value = PLS.q || ''; qa.oninput = () => { PLS.q = qa.value; }; }
  on('#plTourGo', () => { plTourSeen(); render(); setTimeout(plTour, 60); });
  on('#plTourNo', () => { plTourSeen(); render(); });
  on('#plRename', () => modal(`<h3>Gi nytt navn</h3><label class="f">Navn<input id="plName" value="${esc(d.name)}" maxlength="80"></label><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="plNameOk">Lagre</button></div>`, m => {
    m.querySelector('#plNameOk').onclick = async () => { const name = m.querySelector('#plName').value.trim(); if (!name) return; try { upsert(await api('PATCH', `/api/pl/${encodeURIComponent(d.id)}`, {name})); closeModal(); render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
  }));
  on('#plDel', () => confirmBox('Slette dette resultatregnskapet?', 'Analysen, forklaringen, spørsmålene og originalfilen slettes. Kan ikke angres.', 'Slett', async () => {
    try { await api('DELETE', `/api/pl/${encodeURIComponent(d.id)}`); PLS.items = PLS.items.filter(x => x.id !== d.id); PLS.sel = PLS.items[0] ? PLS.items[0].id : null; PLS.per = null; render(); toast('Slettet.'); } catch(e){ toast(e.message || 'Kunne ikke slette.'); }
  }));
}

/* ================= Innlesing ================= */
function lastMonths(n){ const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); const to = iso(d).slice(0, 7); d.setMonth(d.getMonth() - (n - 1)); return {from: iso(d).slice(0, 7), to}; }
function importDialog(tab){
  if (PLS.busy) return;
  const lm = lastMonths(12);
  modal(`<h3>Les inn resultatregnskap</h3>
    ${PLS.tripletex ? `<div class="row" style="gap:6px"><button class="btn sm ${tab !== 'ttx' ? 'primary' : ''}" data-pltab="fil">Fra fil</button><button class="btn sm ${tab === 'ttx' ? 'primary' : ''}" data-pltab="ttx">Fra Tripletex</button></div>` : ''}
    <div id="plTabFil" ${tab === 'ttx' ? 'hidden' : ''} class="grid" style="gap:10px">
      <div class="small muted">PDF, Excel (.xlsx, .ods) eller CSV, maks 10 MB. Gjerne flere måneder eller år i samme fil. Dokumentet leses av Claude (Anthropic bruker ikke dataene til å trene modeller) og tar vanligvis 1–3 minutter.</div>
      <label class="f">Fil<input type="file" id="plFile" accept=".pdf,.xlsx,.xlsm,.ods,.csv,.txt,application/pdf,text/csv"></label>
      <label class="f">Navn (valgfritt)<input id="plFName" maxlength="80" placeholder="F.eks. Resultat 2025 per måned"></label>
      ${PLS.ai ? '' : '<div class="note warn small"><div>AI-lesing er ikke satt opp, så filer kan ikke leses ennå.</div></div>'}
    </div>
    ${PLS.tripletex ? `<div id="plTabTtx" ${tab === 'ttx' ? '' : 'hidden'} class="grid" style="gap:10px">
      <div class="small muted">Henter bokførte tall per måned for kontoklasse 3–8 (saldobalanse) direkte fra Tripletex. Maks 24 måneder.</div>
      <div class="row"><label class="f">Fra måned<input type="month" id="plFrom" value="${lm.from}"></label><label class="f">Til måned<input type="month" id="plTo" value="${lm.to}"></label></div>
    </div>` : ''}
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="plGo">Les inn</button></div>`, m => {
    let t = tab === 'ttx' ? 'ttx' : 'fil';
    m.querySelectorAll('[data-pltab]').forEach(b => b.onclick = () => { t = b.dataset.pltab; m.querySelector('#plTabFil').hidden = t !== 'fil'; const tt = m.querySelector('#plTabTtx'); if (tt) tt.hidden = t !== 'ttx'; m.querySelectorAll('[data-pltab]').forEach(x => x.classList.toggle('primary', x.dataset.pltab === t)); });
    m.querySelector('#plGo').onclick = () => {
      if (t === 'fil'){
        const f = m.querySelector('#plFile').files[0]; if (!f){ toast('Velg en fil.'); return; }
        if (f.size > 10 * 1024 * 1024){ toast('Filen er større enn 10 MB.'); return; }
        if (!PLS.ai){ toast('AI-lesing er ikke satt opp.'); return; }
        const fd = new FormData(); fd.append('file', f); fd.append('name', m.querySelector('#plFName').value.trim());
        closeModal(); runImport(fd, f.name);
      } else {
        const from = m.querySelector('#plFrom').value, to = m.querySelector('#plTo').value;
        if (!from || !to || from > to){ toast('Velg gyldige måneder.'); return; }
        closeModal(); runImport({tripletex: {from, to}}, 'Tripletex');
      }
    };
  });
}
async function runImport(body, what){
  PLS.busy = 'Leser regnskapet …'; render();
  toast(`Leser ${what} – det tar vanligvis 1–3 minutter …`);
  try {
    let j;
    if (body instanceof FormData){
      const res = await fetch('/api/pl', {method: 'POST', body, credentials: 'same-origin'});
      if (res.status === 401){ location.href = '/login?next=/app%23pl'; return; }
      j = await res.json().catch(() => ({}));
      if (res.status === 402 && j.credit && typeof creditNotice === 'function') creditNotice(j.error);
      if (!res.ok) throw {message: j.error || `Innlesingen feilet (HTTP ${res.status}).`};
    } else j = await api('POST', '/api/pl', body);
    upsert(j); PLS.per = null; PLS.col = null;
    toast(j.explainError ? 'Regnskapet er lest, men forklaringen feilet: ' + j.explainError : 'Regnskapet er lest og forklart.');
  } catch(e){ toast(e.message || 'Innlesingen feilet.'); PLS.err = e.message || ''; setTimeout(() => { PLS.err = ''; }, 15000); }
  finally { PLS.busy = ''; render(); }
}
async function reExplain(d){
  if (PLS.busy) return;
  PLS.busy = 'Lager forklaring …'; closeModal(); render(); toast('Claude forklarer regnskapet – 1–2 minutter …');
  try { upsert(await api('POST', `/api/pl/${encodeURIComponent(d.id)}/explain`)); toast('Forklaringen er klar.'); }
  catch(e){ toast(e.message || 'Forklaringen feilet.'); }
  finally { PLS.busy = ''; render(); }
}
async function ask(d){
  const qEl = $('#plQ'); const q = (qEl && qEl.value || '').trim(); if (q.length < 3){ toast('Skriv et spørsmål.'); return; }
  PLS.asking = true; qEl.blur(); render();
  try { upsert(await api('POST', `/api/pl/${encodeURIComponent(d.id)}/ask`, {question: q})); PLS.q = ''; }
  catch(e){ toast(e.message || 'Fikk ikke svar.'); }
  finally { PLS.asking = false; render(); }
}

/* ================= Detaljer: hva ligger bak tallet ================= */
/** Komponentene i en sum: [nøkkel, fortegn] */
function parts(d, key){
  const gs = sec => PLS.meta.groups.filter(g => g.section === sec).map(g => [g.id, 1]);
  return ({
    driftsinntekter: gs('drift_inntekt'),
    bruttofortjeneste: [['salg', 1], ['varekost', -1]],
    annen_drift: gs('annen_drift'),
    driftskostnader: [['varekost', 1], ['lonn', 1], ['annen_drift', 1], ['avskrivning', 1]],
    ebitda: [['bruttofortjeneste', 1], ['annen_inntekt', 1], ['lonn', -1], ['lokaler', -1], ['other_opex', -1]],
    driftsresultat: [['ebitda', 1], ['avskrivning', -1]],
    netto_finans: [['finansinntekt', 1], ['finanskostnad', -1]],
    resultat_for_skatt: [['driftsresultat', 1], ['finansinntekt', 1], ['finanskostnad', -1]],
    resultat: [['resultat_for_skatt', 1], ['skatt', -1]],
    varekost_pst: [['varekost', 1], ['salg', 0]], lonn_pst: [['lonn', 1], ['salg', 0]], prime_pst: [['varekost', 1], ['lonn', 1], ['salg', 0]],
    lokaler_pst: [['lokaler', 1], ['salg', 0]], ebitda_pst: [['ebitda', 1], ['driftsinntekter', 0]], drift_pst: [['driftsresultat', 1], ['driftsinntekter', 0]],
    varekost_mat_pst: [], varekost_drikke_pst: [],
    other_opex: PLS.meta.groups.filter(g => g.section === 'annen_drift' && g.id !== 'lokaler').map(g => [g.id, 1]),
    opex: [['lonn', 1], ['lokaler', 1], ['other_opex', 1]],
  })[key] || [];
}
const DERIVED = { other_opex: {name: 'Sum andre driftskostnader', formula: 'Alle kostnader i kontoklasse 6 og 7 unntatt lokaler og av- og nedskrivninger (frakt, leie av utstyr, inventar, vedlikehold, regnskap og andre tjenester, kontor og IT, transport, markedsføring, forsikring, lisenser, bank- og kortgebyrer, tap)'}, opex: {name: 'Sum driftskostnader (lønn, lokaler og andre)', formula: 'Lønnskostnader + lokaler + andre driftskostnader (uten varekostnad og avskrivninger)'} };
const nameOf = key => DERIVED[key] ? DERIVED[key].name : PLS.meta.kpis[key] ? K(key).name : PLS.meta.totals[key] ? T(key).name : G(key).name;

/** Restoq-tall for perioden: registrerte leverandørfakturaer og avskrivninger (kassert vare) */
function restoqFor(p){
  if (!p.from || !p.to) return null;
  try {
    const inv = (S.invoices || []).filter(i => i.invoiceDate && i.invoiceDate >= p.from && i.invoiceDate <= p.to);
    const invEx = inv.reduce((s, i) => s + (i.amountExVat != null ? i.amountExVat : 0), 0);
    const price = Object.fromEntries((typeof getItems === 'function' ? getItems() : []).map(i => [i.id, i.price || 0]));
    const uttak = new Set(['personalmat', 'representasjon']);
    const w = (S.waste || []).filter(x => (x.date || '') >= p.from && (x.date || '') <= p.to);
    const waste = w.filter(x => !uttak.has(String(x.reason || '').toLowerCase())).reduce((s, x) => s + (x.qty || 0) * (price[x.id || x.itemId] || 0), 0);
    return {nInv: inv.length, invEx, nWaste: w.length, waste};
  } catch(e){ return null; }
}

function detail(d, key){
  PLS.pending = {};
  const draw = () => {
    const P = d.statement.periods; const pi = PLS.per ?? defPer(d); const pp = prevPer(d, pi);
    const isG = !!PLS.meta.groups.find(g => g.id === key) && !PLS.meta.totals[key];
    const kpi = isKpi(key); const fmt = v => v == null ? '–' : kpi ? pctF(v) : kr(v);
    const ex = expl(d, key);
    let h = `<div class="row between"><h3 style="margin:0">${esc(nameOf(key))}</h3><button class="btn sm" data-close>Lukk</button></div>`;
    // Hva er dette
    const about = DERIVED[key] ? `${DERIVED[key].formula}.` : kpi ? `${K(key).formula}. ${K(key).about}` : isG ? G(key).about : `${T(key).formula}.`;
    h += `<div class="note info small"><div><b>Hva er dette?</b> ${esc(about)}</div></div>`;
    // Utvikling
    h += `<div class="tblwrap"><table><thead><tr><th>Periode</th><th class="n">${kpi ? 'Andel' : 'Beløp'}</th>${kpi ? '' : '<th class="n">% av salg</th>'}<th class="n">Endring</th></tr></thead><tbody>${P.map((p, i) => {
      if (d.calc.periods[i].empty) return '';
      const v = val(d, key, i); const pr = prevPer(d, i); const pv = pr != null ? val(d, key, pr) : null; const s = d.calc.periods[i].groups.salg;
      const chg = v != null && pv != null ? (kpi ? `${v - pv > 0 ? '+' : v - pv < 0 ? '−' : ''}${nf1.format(Math.abs(Math.round((v - pv) * 10) / 10))} pp` : `${sgn(v - pv)} kr`) : '';
      return `<tr style="${i === pi ? 'font-weight:700;background:var(--grey-bg)' : ''}"><td>${plLb(p.label)}${p.kind === 'budget' ? ' <span class="isub">budsjett</span>' : ''}</td><td class="n">${fmt(v)}</td>${kpi ? '' : `<td class="n">${s > 0 && v != null ? pctF(Math.round(v / s * 1000) / 10) : '–'}</td>`}<td class="n small">${chg}</td></tr>`;
    }).join('')}</tbody></table></div>`;
    // Claude sin forklaring
    if (ex) h += `<div class="card" style="margin:0"><div class="small muted">Forklaring fra Claude${d.stale ? ' (laget før kontoer ble flyttet)' : ''}</div>${cmt(d, `items.${key}`, `<p style="margin:6px 0 0">${esc(ex.explanation)}</p>${ex.watch ? `<p class="small" style="margin:6px 0 0"><b>Følg med:</b> ${esc(ex.watch)}</p>` : ''}`)}</div>`;
    else h += `<div class="row">${addBtn(`items.${key}`, '+ Skriv kommentar til denne posten')}</div>`;
    // Hva ligger bak tallet
    if (isG){
      const L = d.statement.lines.filter(l => l.group === key).map(l => ({l, v: l.amounts[pi]})).sort((a, b) => Math.abs(b.v || 0) - Math.abs(a.v || 0));
      const tot = val(d, key, pi) || 0;
      const note = id => ((d.view && d.view.accounts) || []).find(a => a.lineId === id);
      const subSel = key === 'salg' || key === 'varekost';
      h += `<div><h3 style="margin:6px 0"><span>Kontoene bak tallet</span> · ${plLb(P[pi].label)}</h3><div class="small muted">Står en konto i feil post, kan du flytte den. Summer og nøkkeltall regnes ut på nytt.</div></div>
        <div class="tblwrap"><table><thead><tr><th>Konto</th><th class="n">${plLb(P[pi].label)}</th>${pp != null ? `<th class="n">${plLb(P[pp].label)}</th>` : ''}<th class="n">Andel</th></tr></thead><tbody>${L.map(({l, v}) => { const n = note(l.id); const pend = PLS.pending[l.id] || {}; return `<tr><td style="min-width:200px"><div translate="no"><b>${esc(l.account || '')}</b> ${esc(l.name)}</div>${n ? `<div class="isub" style="color:var(--ink)">${cmt(d, `accounts.${l.id}`, `💬 ${esc(n.note)}`, true)}</div>` : `<div>${addBtn(`accounts.${l.id}`, '+ Kommentar', true)}</div>`}${l.groupSource === 'ai' ? '<div class="isub">plassert ut fra navnet</div>' : l.groupSource === 'bruker' ? '<div class="isub">flyttet manuelt</div>' : ''}
          <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap"><select data-plmove="${esc(l.id)}" aria-label="Post" style="max-width:220px;font-size:13px;padding:4px 8px">${PLS.meta.groups.map(g => `<option value="${g.id}" ${(pend.group || l.group) === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>${subSel ? `<select data-plsub="${esc(l.id)}" aria-label="Mat eller drikke" style="max-width:180px;font-size:13px;padding:4px 8px"><option value="">Mat/drikke: ikke delt</option><option value="mat" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'mat' ? 'selected' : ''}>Mat</option><option value="drikke" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'drikke' ? 'selected' : ''}>Drikke</option><option value="annet" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'annet' ? 'selected' : ''}>Annet</option></select>` : ''}</div></td>
          <td class="n">${v == null ? '–' : nf0.format(Math.round(v))}</td>${pp != null ? `<td class="n">${l.amounts[pp] == null ? '–' : nf0.format(Math.round(l.amounts[pp]))}</td>` : ''}<td class="n small">${tot && v ? pctF(Math.round(v / tot * 1000) / 10) : '–'}</td></tr>`; }).join('') || '<tr><td colspan="4"><div class="empty">Ingen kontoer.</div></td></tr>'}</tbody></table></div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" id="plSaveMoves" ${Object.keys(PLS.pending).length ? '' : 'disabled'}>Lagre endringer</button></div>`;
      if (key === 'varekost'){
        const r = restoqFor(P[pi]);
        if (r) h += `<div class="note info small"><div><b><span>Sammenlignet med Restoq</span> · ${plLb(P[pi].label)}</b><br>Leverandørfakturaer registrert i Restoq: ${r.nInv} <span>stk.</span>, ${kr(r.invEx)} <span>eks. mva</span>${val(d, 'varekost', pi) ? ` (${pctF(Math.round(r.invEx / val(d, 'varekost', pi) * 1000) / 10)} <span>av varekostnaden</span>)` : ''}. <span>Avskrevet (kassert) vare:</span> ${kr(r.waste)}${val(d, 'varekost', pi) ? ` (${pctF(Math.round(r.waste / val(d, 'varekost', pi) * 1000) / 10)} <span>av varekostnaden</span>)` : ''}.<br><span class="muted">Fakturaene i Restoq er ikke nødvendigvis alle innkjøp, og de er ført etter fakturadato – regnskapet kan være periodisert annerledes.</span></div></div>`;
      }
    } else {
      const pa = parts(d, key);
      if (pa.length) h += `<div><h3 style="margin:6px 0"><span>Slik er tallet regnet ut</span> · ${plLb(P[pi].label)}</h3></div><div class="tblwrap"><table><tbody>${pa.map(([k, s]) => { const v = val(d, k, pi); return `<tr class="click" data-plsub-key="${k}" style="cursor:pointer"><td>${s === 0 ? '÷' : s < 0 ? '−' : '+'} <span>${esc(nameOf(k))}</span></td><td class="n">${v == null ? '–' : kr(v)}</td></tr>`; }).join('')}<tr style="font-weight:700;background:var(--grey-bg)"><td>= <span>${esc(nameOf(key))}</span></td><td class="n">${fmt(val(d, key, pi))}</td></tr></tbody></table></div>`;
    }
    return h;
  };
  const bind = el => {
    bindComments(el, d, () => detail(cur() || d, key));
    el.querySelectorAll('[data-close]').forEach(b => b.onclick = closeLayer);
    el.querySelectorAll('[data-plmove]').forEach(s => s.onchange = () => { const id = s.dataset.plmove; const l = d.statement.lines.find(x => x.id === id); PLS.pending[id] = {...(PLS.pending[id] || {}), group: s.value}; if (s.value === l.group && (PLS.pending[id].sub === undefined)) delete PLS.pending[id]; el.querySelector('#plSaveMoves').disabled = !Object.keys(PLS.pending).length; });
    el.querySelectorAll('[data-plsub]').forEach(s => s.onchange = () => { const id = s.dataset.plsub; PLS.pending[id] = {...(PLS.pending[id] || {}), sub: s.value || null}; el.querySelector('#plSaveMoves').disabled = false; });
    el.querySelectorAll('[data-plsub-key]').forEach(r => r.onclick = () => { key = r.dataset.plsubKey; el.innerHTML = draw(); bind(el); el.scrollTop = 0; });
    const sv = el.querySelector('#plSaveMoves'); if (sv) sv.onclick = async () => {
      sv.disabled = true;
      try {
        const lines = Object.entries(PLS.pending).map(([id, x]) => ({id, ...x}));
        const doc = await api('PATCH', `/api/pl/${encodeURIComponent(d.id)}`, {lines});
        upsert(doc); d = doc; PLS.pending = {}; toast('Lagret. Summene er regnet ut på nytt.');
        el.innerHTML = draw(); bind(el); render();
      } catch(e){ sv.disabled = false; toast(e.message || 'Kunne ikke lagre.'); }
    };
  };
  drawer(draw(), bind);
}


/* ================= Varelager per periode (lib/pl/stock.ts) ================= */
const SRC = {fil: 'Lagerliste', restoq: 'Varetelling i Restoq', manuell: 'Skrevet inn'};
const addDays = (iso, n) => { const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** Fullførte varetellinger i Restoq med verdi (signert verdi, ellers antall × pris) og mat/drikke etter hovedkategori */
function restoqCounts(){
  try {
    const its = getItems(); const byId = Object.fromEntries(its.map(i => [i.id, i]));
    return (S.counts || []).filter(c => c.status === 'fullført' && c.date).map(c => {
      let v = 0, mat = 0, drikke = 0, n = 0;
      for (const [id, l] of Object.entries(c.lines || {})) {
        const i = byId[id]; if (!i || l == null || l.q == null || l.q === '') continue;
        const x = Number(l.q) * Number(l.p != null ? l.p : (i.price || 0)); if (!x) continue;
        v += x; n++; const g = String(i.group || '').toLowerCase(); if (g === 'drikke') drikke += x; else if (g === 'mat') mat += x;
      }
      const sv = c.signed && typeof c.signed.actualValue === 'number' ? c.signed.actualValue : null;
      const split = mat || drikke;
      return {id: c.id, date: c.date, value: sv != null ? sv : Math.round(v), mat: split ? Math.round(mat) : null, drikke: split ? Math.round(drikke) : null, lines: n, signed: !!c.signed};
    }).sort((a, b) => b.date.localeCompare(a.date));
  } catch(e){ return []; }
}
/** Tellinger som passer for en periode: tatt i perioden eller inntil 10 dager etter slutten (inngående: rundt starten) */
function countsFor(d, key){
  const P = d.statement.periods; const all = restoqCounts();
  if (key === 'opening') { const f = P.find(p => p.kind === 'actual'); if (!f || !f.from) return all.slice(0, 5); return all.filter(c => c.date >= addDays(f.from, -15) && c.date <= addDays(f.from, 5)); }
  const p = P.find(x => x.key === key); if (!p || !p.from || !p.to) return all.slice(0, 5);
  return all.filter(c => c.date >= p.from && c.date <= addDays(p.to, 10));
}
function stockHtml(d){
  const P = d.statement.periods.filter((p, i) => p.kind === 'actual' && !d.calc.periods[i].empty);
  if (!P.length) return '';
  const st = d.stock || {opening: null, periods: {}};
  const n = P.filter(p => st.periods[p.key]).length + (st.opening ? 1 : 0);
  const open = PLX.stockOpen != null ? PLX.stockOpen : n < P.length + 1;
  const row = (key, labelHtml, e) => `<tr><td><b>${labelHtml}</b></td><td class="n">${e ? kr(e.value) : '<span class="muted">–</span>'}</td>
    <td class="small">${e ? `${esc(SRC[e.source] || e.source)}${e.fileName ? ` · <span translate="no">${esc(e.fileName)}</span>` : ''}${e.lines ? ` · ${e.lines} <span>varer</span>` : ''}${e.date ? ` · ${fmtDL(e.date)}` : ''}${e.mat != null || e.drikke != null ? `<div class="isub"><span>Mat</span> ${kr(e.mat || 0)} · <span>Drikke</span> ${kr(e.drikke || 0)}</div>` : ''}` : '<span class="muted">Ikke lagt inn</span>'}</td>
    <td class="n" style="white-space:nowrap"><button class="btn sm ${e ? '' : 'primary'}" data-stpick="${esc(key)}">${e ? 'Endre' : 'Legg inn'}</button>${e ? ` <button class="btn sm" data-stdel="${esc(key)}" title="Fjern" aria-label="Fjern">✕</button>` : ''}</td></tr>`;
  const first = P[0];
  return `<div class="card grid" style="gap:10px" data-pltour="stock"><div class="row between" style="cursor:pointer" data-sttoggle="${open ? 1 : 0}"><div><h3 style="margin:0">Varelager</h3><div class="small muted"><span>Varelagerets verdi ved slutten av hver periode gir varekostnaden korrigert for endring i varelageret, og lagerdager.</span> ${n} <span>av</span> ${P.length + 1} <span>lagt inn.</span></div></div><span class="tw" style="color:var(--pla)">${open ? '▾' : '▸'}</span></div>
    ${open ? `<div class="small muted">Tidligere perioder: last opp lagerlisten (Excel eller CSV) eller skriv inn verdien fra regnskapsføreren. Inneværende periode: last opp en lagerliste eller bruk en varetelling fra Restoq.</div>
    <div class="tblwrap"><table><thead><tr><th>Periode</th><th class="n">Varelager</th><th>Kilde</th><th></th></tr></thead><tbody>
    ${row('opening', `<span>Inngående varelager</span> (<span>start</span> ${plLb(first.label)})`, st.opening)}
    ${P.map(p => row(p.key, `<span>Ved slutten av</span> ${plLb(p.label)}`, st.periods[p.key])).join('')}
    </tbody></table></div>` : ''}</div>`;
}
const stockLabel = (d, key) => key === 'opening' ? `Inngående varelager (start ${plL((d.statement.periods.find(p => p.kind === 'actual') || {}).label || '')})` : `Varelager ved slutten av ${plL((d.statement.periods.find(p => p.key === key) || {}).label || key)}`;
/** Samme som stockLabel, men som HTML der faste ord oversettes og periodenavnet ikke. */
const stockLabelH = (d, key) => key === 'opening' ? `<span>Inngående varelager</span> (<span>start</span> ${plLb((d.statement.periods.find(p => p.kind === 'actual') || {}).label || '')})` : `<span>Varelager ved slutten av</span> ${plLb((d.statement.periods.find(p => p.key === key) || {}).label || key)}`;
const stockDate = (d, key) => { if (key === 'opening') { const f = d.statement.periods.find(p => p.kind === 'actual'); return f && f.from ? addDays(f.from, -1) : ''; } const p = d.statement.periods.find(x => x.key === key); return (p && p.to) || ''; };
/** Samme tallregel som serveren (parseNum i stock.ts), brukt til forhåndsvisning */
function pnum(s){ let t = String(s == null ? '' : s).trim().replace(/\s|kr|nok| /gi, ''); if (!t) return null; const neg = /^\(.*\)$/.test(t) || /^[-−]/.test(t); t = t.replace(/[()−-]/g, ''); if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else if (/\.\d{1,2}$/.test(t)) t = t.replace(/,/g, ''); else t = t.replace(/[.,](?=\d{3}(\D|$))/g, ''); const n = Number(t); return Number.isFinite(n) ? (neg ? -n : n) : null; }

function bindStock(root, d){
  const saveStock = async body => { try { const doc = await api('POST', `/api/pl/${encodeURIComponent(d.id)}/stock`, body); upsert(doc); d = doc; closeModal(); render(); toast('Varelageret er lagret.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
  const t = root.querySelector('[data-sttoggle]'); if (t) t.onclick = () => { PLX.stockOpen = t.dataset.sttoggle !== '1'; render(); };
  root.querySelectorAll('[data-stdel]').forEach(b => b.onclick = () => confirmBox('Fjerne varelageret for perioden?', stockLabel(d, b.dataset.stdel), 'Fjern', async () => { try { const doc = await api('DELETE', `/api/pl/${encodeURIComponent(d.id)}/stock`, {period: b.dataset.stdel}); upsert(doc); render(); } catch(e){ toast(e.message || 'Kunne ikke fjerne.'); } }));
  // Velg kilde: lagerliste, varetelling i Restoq eller skriv inn
  root.querySelectorAll('[data-stpick]').forEach(b => b.onclick = () => {
    const key = b.dataset.stpick; const near = countsFor(d, key); const any = restoqCounts().length > 0;
    modal(`<h3>${stockLabelH(d, key)}</h3><div class="grid" style="gap:8px">
      <button class="btn" data-stsrc="fil" style="text-align:left;justify-content:flex-start;padding:12px 14px"><b>Fra fil</b><div class="small muted" style="font-weight:400">Lagerliste i Excel eller CSV (varer med antall og pris, eller verdi)</div></button>
      ${any ? `<button class="btn" data-stsrc="count" style="text-align:left;justify-content:flex-start;padding:12px 14px"><b>Fra varetelling i Restoq</b><div class="small muted" style="font-weight:400">${near.length ? `${near.length} <span>${near.length === 1 ? 'telling passer' : 'tellinger passer'}</span> <span>med perioden</span>` : 'Ingen telling i perioden – velg blant alle'}</div></button>` : ''}
      <button class="btn" data-stsrc="man" style="text-align:left;justify-content:flex-start;padding:12px 14px"><b>Skriv inn verdien</b><div class="small muted" style="font-weight:400">For eksempel fra regnskapsføreren eller årsoppgjøret</div></button></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button></div>`, m => {
      m.querySelectorAll('[data-stsrc]').forEach(x => x.onclick = () => ({fil: openFile, count: openCount, man: openMan})[x.dataset.stsrc](key));
    });
  });
  const openMan = key => { const e = (d.stock && (key === 'opening' ? d.stock.opening : d.stock.periods[key])) || {};
    modal(`<h3>${stockLabelH(d, key)}</h3><div class="small muted">Skriv inn varelagerets verdi (innkjøpspris eks. mva), for eksempel fra regnskapsføreren eller årsoppgjøret.</div>
      <label class="f">Verdi (kr)<input id="smV" inputmode="decimal" value="${e.value != null ? esc(String(e.value)) : ''}"></label>
      <div class="row"><label class="f">Herav mat (valgfritt)<input id="smM" inputmode="decimal" value="${e.mat != null ? esc(String(e.mat)) : ''}"></label><label class="f">Herav drikke (valgfritt)<input id="smD" inputmode="decimal" value="${e.drikke != null ? esc(String(e.drikke)) : ''}"></label></div>
      <div class="row"><label class="f">Dato<input type="date" id="smDt" value="${esc(e.date || stockDate(d, key))}"></label><label class="f" style="flex:2">Merknad (valgfritt)<input id="smN" maxlength="300" value="${esc(e.note || '')}"></label></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="smOk">Lagre</button></div>`, m => {
      m.querySelector('#smOk').onclick = () => saveStock({period: key, source: 'manuell', value: m.querySelector('#smV').value, mat: m.querySelector('#smM').value || null, drikke: m.querySelector('#smD').value || null, date: m.querySelector('#smDt').value, note: m.querySelector('#smN').value});
    });
  };
  const openCount = key => { const near = countsFor(d, key); const all = restoqCounts(); const list = near.length ? near : all;
    if (!list.length) { toast('Ingen fullførte varetellinger i Restoq.'); return; }
    modal(`<h3>${stockLabelH(d, key)}</h3><div class="small muted">${near.length ? 'Varetellinger i Restoq som passer med perioden:' : 'Ingen varetelling i Restoq passer med perioden. Alle fullførte tellinger:'}</div>
      <div class="grid" style="gap:6px">${list.slice(0, 12).map((c, i) => `<label class="wzinv row" style="gap:10px;cursor:pointer;align-items:center"><input type="radio" name="smC" value="${esc(c.id)}" ${i === 0 ? 'checked' : ''}><div style="flex:1"><b>${fmtDL(c.date)}</b> · ${c.lines} <span>varer</span>${c.signed ? '' : ' · <span class="muted">ikke signert</span>'}${c.mat != null ? `<div class="isub"><span>Mat</span> ${kr(c.mat)} · <span>Drikke</span> ${kr(c.drikke)}</div>` : ''}</div><b class="num">${kr(c.value)}</b></label>`).join('')}</div>
      <div class="small muted">Verdien er den signerte verdien fra tellingen (antall × innkjøpspris).</div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="smOk">Bruk tellingen</button></div>`, m => {
      m.querySelector('#smOk').onclick = () => { const id = (m.querySelector('input[name=smC]:checked') || {}).value; const c = list.find(x => x.id === id); if (!c) return; saveStock({period: key, source: 'restoq', countId: c.id, value: c.value, mat: c.mat, drikke: c.drikke, lines: c.lines}); };
    });
  };
  const openFile = key => {
    modal(`<h3>${stockLabelH(d, key)}</h3><div class="small muted">Last opp lagerlisten (Excel .xlsx/.ods eller CSV) med varene og antall og pris, eller verdi per vare. Telleliste fra Restoq, regnskapssystemet eller kassasystemet kan brukes.</div>
      <label class="f">Fil<input type="file" id="sfF" accept=".xlsx,.xlsm,.ods,.csv,.txt"></label>
      <label class="f">Dato for varelageret<input type="date" id="sfDt" value="${esc(stockDate(d, key))}"></label>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="sfGo">Les filen</button></div>`, m => {
      m.querySelector('#sfGo').onclick = async () => {
        const f = m.querySelector('#sfF').files[0]; if (!f) { toast('Velg en fil.'); return; }
        const date = m.querySelector('#sfDt').value; const go = m.querySelector('#sfGo'); go.disabled = true; go.innerHTML = '<span class="spin"></span> Leser …';
        try {
          const fd = new FormData(); fd.append('file', f);
          const res = await fetch(`/api/pl/${encodeURIComponent(d.id)}/stock`, {method: 'POST', body: fd, credentials: 'same-origin'});
          const j = await res.json().catch(() => ({})); if (!res.ok) throw {message: j.error || `Kunne ikke lese filen (HTTP ${res.status}).`};
          mapDialog(key, date, j);
        } catch(e){ toast(e.message || 'Kunne ikke lese filen.'); go.disabled = false; go.textContent = 'Les filen'; }
      };
    });
  };
  /** Steg 2: velg ark og kolonner, se summen før lagring */
  const mapDialog = (key, date, j) => {
    let si = 0; let m0 = j.sheets[0].guess;
    const draw = mm => {
      const sh = j.sheets[si]; const rows = sh.rows; const hdr = m0.header >= 0 ? rows[m0.header] || [] : [];
      const ncol = Math.max(...rows.slice(0, 30).map(r => r.length), 0);
      const opt = (f, lab, req) => `<label class="f">${esc(lab)}<select data-sfm="${f}"><option value="">${req ? '– velg –' : '– ingen –'}</option>${Array.from({length: ncol}, (_, c) => `<option value="${c}" ${m0[f] === c ? 'selected' : ''}>${esc(hdr[c] || `Kolonne ${c + 1}`)}</option>`).join('')}</select></label>`;
      // Forhåndsvisning av summen med samme regel som serveren
      let v = 0, n = 0;
      for (const r of rows.slice(m0.header + 1)) { const nm = m0.name != null ? String(r[m0.name] || '') : ''; if (/^(sum|totalt?|total)\b/i.test(nm) || /^eksempel:/i.test(nm)) continue; let x = m0.value != null ? pnum(r[m0.value]) : null; if (x == null && m0.qty != null && m0.price != null) { const q = pnum(r[m0.qty]), p = pnum(r[m0.price]); x = q != null && p != null ? q * p : null; } if (x) { v += x; n++; } }
      const ok = m0.value != null || (m0.qty != null && m0.price != null);
      mm.innerHTML = `<h3>${stockLabelH(d, key)}</h3><div class="small muted"><span translate="no">${esc(j.fileName || '')}</span> · <span>Sjekk at kolonnene stemmer. Verdi per vare brukes hvis den er valgt, ellers antall × pris.</span></div>
        ${j.sheets.length > 1 ? `<label class="f">Ark<select id="sfS">${j.sheets.map((s, i) => `<option value="${i}" ${i === si ? 'selected' : ''} translate="no">${esc(s.name)}</option>`).join('')}</select></label>` : ''}
        <div class="row" style="flex-wrap:wrap"><label class="f">Overskriftsrad<input type="number" id="sfH" min="0" max="${rows.length}" value="${m0.header + 1}" style="width:90px"></label>${opt('name', 'Varenavn')}${opt('qty', 'Antall')}${opt('price', 'Pris per enhet')}${opt('value', 'Verdi per vare')}${opt('cat', 'Kategori (mat/drikke)')}</div>
        <div class="tblwrap" style="max-height:220px"><table><thead><tr>${hdr.slice(0, ncol).map((h, c) => `<th>${esc(h || `Kolonne ${c + 1}`)}</th>`).join('')}</tr></thead><tbody>${rows.slice(m0.header + 1, m0.header + 9).map(r => `<tr>${Array.from({length: ncol}, (_, c) => `<td class="small">${esc(r[c] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <div class="note ${ok && n ? 'good' : 'warn'} small"><div>${ok ? `${n} <span>varer med verdi</span> · <b>${kr(v)}</b>` : 'Velg kolonnen for verdi, eller både antall og pris.'}</div></div>
        <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="sfOk" ${ok && n ? '' : 'disabled'}>Lagre ${ok && n ? kr(v) : ''}</button></div>`;
      mm.querySelectorAll('[data-close]').forEach(x => x.onclick = closeModal);
      const s = mm.querySelector('#sfS'); if (s) s.onchange = () => { si = Number(s.value); m0 = j.sheets[si].guess; draw(mm); };
      mm.querySelector('#sfH').onchange = e => { m0 = {...m0, header: Math.max(0, Number(e.target.value) - 1)}; draw(mm); };
      mm.querySelectorAll('[data-sfm]').forEach(x => x.onchange = () => { m0 = {...m0, [x.dataset.sfm]: x.value === '' ? null : Number(x.value)}; draw(mm); });
      mm.querySelector('#sfOk').onclick = () => saveStock({period: key, source: 'fil', fileName: j.fileName, rows: rows, mapping: m0, date});
    };
    modal('<div></div>', mm => draw(mm));
  };
}

/* ================= Rette kommentarer og stille oppfølgingsspørsmål ================= */
const KIND = path => path.split('.')[0];
const FORM = {
  summary: [['text', 'Oppsummering', 'area']],
  highlights: [['title', 'Overskrift', 'input'], ['detail', 'Tekst', 'area'], ['tone', 'Type', 'tone']],
  items: [['explanation', 'Forklaring', 'area'], ['watch', 'Følg med (valgfritt)', 'input']],
  accounts: [['note', 'Kommentar til kontoen', 'area']],
  actions: [['title', 'Tiltak', 'input'], ['detail', 'Beskrivelse', 'area'], ['effect', 'Effekt (valgfritt)', 'input']],
  questions: [['text', 'Spørsmål til regnskapsføreren', 'area']],
  dataQuality: [['text', 'Merknad', 'area']],
};
const MAIN = {summary: 'text', highlights: 'detail', items: 'explanation', accounts: 'note', actions: 'detail', questions: 'text', dataQuality: 'text'};
/** Gjeldende verdi for en kommentar, som felt-objekt */
function curVal(d, path){
  const V = d.view; if (!V) return {};
  const kind = KIND(path); const id = path.slice(kind.length + 1);
  if (kind === 'summary') return {text: V.summary || ''};
  if (kind === 'items') { const x = (V.items || []).find(i => i.key === id); return x ? {explanation: x.explanation, watch: x.watch} : {}; }
  if (kind === 'accounts') { const x = (V.accounts || []).find(a => a.lineId === id); return x ? {note: x.note} : {}; }
  const i = (V.paths[kind] || []).indexOf(path); if (i < 0) return {};
  const x = V[kind][i];
  return typeof x === 'string' ? {text: x} : {...x};
}
/* ---- Omvisning på P/L-siden: lyser opp én del av siden om gangen med en kort forklaring ---- */
const PL_TOUR_KEY = 'restoq.plTourSeen';
/** Har brukeren sett (eller avslått) omvisningen? Med check=true bare leses verdien; ellers lagres den som sett. */
function plTourSeen(check){
  try { if (check) return localStorage.getItem(PL_TOUR_KEY) === '1'; localStorage.setItem(PL_TOUR_KEY, '1'); } catch(e){ return true; }
  return true;
}
const PL_TOUR = [
  {sel: '[data-pltour="nav"]', t: 'Sidene i Nøkkeltall', x: 'Bytt mellom Nøkkeltall, P/L (resultatregnskapet), Balanse og Budsjett. Siden du er på, er uthevet. «Vis meg rundt» viser hva som finnes på siden du er på.'},
  {sel: '[data-pltour="innsikt"]', t: 'Restoq-innsikt', x: 'Restoq sjekker tallene deres hver gang siden åpnes og viser avvikene som krever oppmerksomhet: varekost over målet, avskrivning, overlager, varer som går ut, prisøkninger og gamle tellinger. «Forklar med AI» lar Claude foreslå mulige årsaker og konkrete tiltak med anslått effekt i kroner. Trykk «Vis» for detaljene, og gi gjerne tommel opp eller ned. Stjernen på et nøkkeltall betyr at det finnes en innsikt for det.'},
  {sel: '[data-pltour="kassen"]', t: 'Kassen (Katria)', x: 'Omsetningen fra kassasystemet i dag så langt og i går, med gjester, kvitteringer, snitt per gjest og endring mot i fjor. Hentes automatisk hver time; tidspunktet står øverst til høyre i kortet. Administrator kan hente med en gang med «Hent nå».'},
  {sel: '[data-pltour="periode"]', t: 'Velg periode', x: 'Velg uke, måned, kvartal, år eller en egen periode, og bla med pilene. «Mot i fjor» sammenligner med samme ukedager i fjor (uke og egen periode) eller samme kalenderperiode i fjor; «Mot forrige» med perioden før. Valget gjelder både her og på Oversikt.'},
  {sel: '[data-pltour="omsuke"]', t: 'Omsetning og timer', x: 'Nøkkeltallene for perioden: omsetning, timer, effektivitet (omsetning per arbeidstime), RevPASH (omsetning per tilgjengelige setetime) og snitt per gjest, med endringen mot sammenligningen. Budsjettet står som stiplet strek i omsetningsgrafen. Grafen viser omsetningen øverst (mørk søyle) mot sammenligningen (blå), og timene under (grønn, stiplet = planlagt) med effektiviteten som oransje linje og tall under hver dag. Været står over dagene og merkedagene under. Trykk på en dag for å skrive et dagsnotat; dager med notat får en prikk.'},
  {sel: '[data-pltour="benchmark"]', t: 'Benchmark', x: 'Egne tall mot restauranter med samme næringskode i samme kommune og med omtrent samme omsetning, fra de offentlige årsregnskapene i Brønnøysundregistrene. Streken er medianen, det grå feltet den midtre halvdelen og prikken dere. Marginer sammenlignes i prosentpoeng. Varekost og EBITDA finnes ikke i de offentlige tallene.'},
  {sel: '[data-pltour="planfaktisk"]', t: 'Plan mot faktisk', x: 'Bytt mellom grafen og «Plan mot faktisk». Der ser du omsetning og timer mot planen i Planday per dag (uke eller måned for lange perioder): omsetningsplanen mot kassen, og vaktplanen mot stemplet tid fra stempelklokka. Avviket står i kroner, timer og prosent; grønt er bra, oransje bør sjekkes. Velg «Diagram» for søyler og en kurve for akkumulert omsetning, eller «Tabell» for tallene.'},
  {sel: '[data-pltour="personal"]', t: 'Personal', x: 'Planlagte timer og effektivitet (omsetning per planlagte time) fra Planday denne uka. Perioden står øverst i kortet og i hver boks. «Åpne Personal» viser hele vaktplanen.'},
  {sel: '[data-pltour="revpash"]', t: 'RevPASH', x: 'Omsetning per setetime: netto salg fra kassen delt på seter × åpne timer. Viser i går, uka hittil, forrige uke og snittet per ukedag de siste fire ukene – lave ukedager kan tyde på for lange åpningstider eller for mye bemanning. Seter og åpningstider legges inn under Innstillinger.'},
  {sel: '[data-pltour="kostnad"]', t: 'Kostnadskontroll', x: 'Personalkostnader, varekostnad og energi i prosent av salget for samme periode som P/L-nøkkeltallene, med veiledende mål (personal ≤ 32 %, varekost ≤ 30 %, energi ≤ 3 %). Streken på linjen er målet. Trykk på en linje for kontoene bak.'},
  {sel: '[data-pltour="profil"]', t: 'Resultatprofil', x: 'Seks nøkkeltall sammenlignet med målene: EBITDA-margin, personal, varekost, prime cost, energi og lokaler. Den stiplede linjen er målet – punkter innenfor er dårligere enn målet, utenfor bedre. Trykk på et tall for å se hva som ligger bak.'},
  {sel: '[data-pltour="varelager"]', t: 'Vare og lager', x: 'Varekost i prosent av omsetningen (mål: 30 % eller lavere), lagerverdien nå med omløp i uker og når det sist ble talt, og avskrivning i prosent av varekjøpet. Velg måned, kvartal eller år med pilene. Hovedsammenligningen er mot samme periode i fjor, med forrige periode i en mindre linje under – bytt med knappene. Om regnskap, Planday og kassen er oppdatert, ser du på lampene i topplinjen ved «Koblet til server».'},
  {sel: '[data-pltour="kf"]', t: 'Lønnsomhet, likviditet og soliditet', x: 'Nøkkeltallene fra Tripletex for perioden hittil i år, sammenlignet med fjoråret. Periode, tidspunkt og merknader står under målerne. Trykk på et tall for å se hvordan det er regnet ut.'},
  {sel: '[data-pltour="col"]', t: 'Velg periode', x: 'Velg hvilken måned eller sum nøkkeltallene skal gjelde for. Tittelen viser P/L og perioden du har valgt.'},
  {sel: '[data-pltour="tiles"]', t: 'Nøkkeltall', x: 'Salg, bruttomargin, varekostnad, lønn, prime cost og resultat, med endring mot perioden før og mot de samme månedene i fjor. Under boksene står hva sammenligningen bygger på. Trykk på et tall for å se hva som ligger bak.'},
  {sel: '#plImport', t: 'Les inn resultatregnskap', x: 'Last opp et resultatregnskap (PDF, Excel eller CSV) eller hent det rett fra Tripletex. Restoq fordeler kontoene på postene og kontrollerer summene.'},
  {sel: '[data-pltour="tools"]', t: 'Visning og eksport', x: 'Bytt mellom kroner og tusen kroner, vis alle kontoene, eller skriv ut / lagre som PDF og last ned Excel eller CSV.'},
  {sel: '[data-pltour="stmt"]', t: 'Resultatregnskapet', x: 'Alle perioder side om side med sum til slutt. Trykk på en linje for forklaring, utvikling og kontoene bak. Står en konto feil, kan du flytte den.'},
  {sel: '[data-pltour="stock"]', t: 'Varelager', x: 'Legg inn varelageret ved slutten av hver periode (lagerliste, varetelling i Restoq eller beløp). Da blir varekostnaden korrigert for lagerendringer.'},
  {sel: '[data-pltour="kpi"]', t: 'Nøkkeltall per periode', x: 'Nøkkeltallene i prosent av salget for hver periode, så du ser utviklingen over tid.'},
  {sel: '[data-pltour="summary"]', t: 'Hva tallene viser', x: 'Claude forklarer de viktigste funnene, foreslår tiltak og spørsmål til regnskapsføreren. Du kan rette teksten og skrive egne kommentarer.'},
  {sel: '[data-pltour="ask"]', t: 'Spør om tallene', x: 'Still spørsmål med egne ord, for eksempel hvorfor lønnskostnadene økte i en måned.'},
  {sel: '[data-pltour="balper"]', t: 'Velg dato', x: 'Velg hvilken dato balansen skal vises for. Den sammenlignes med 31.12. i fjor. «Hent på nytt» henter ferske tall fra Tripletex.'},
  {sel: '[data-pltour="baltab"]', t: 'Balansen', x: 'Eiendeler, egenkapital og gjeld med endring i kroner og prosent. Trykk på en gruppe for å se kontoene. Under tabellen finner du egenkapitalandel, likviditetsgrad, arbeidskapital og bankinnskudd.'},
  {sel: '[data-pltour="budyear"]', t: 'Velg budsjettår', x: 'Vis budsjettet for i år, neste år (+1) eller de to årene etter (+2, +3). For i år vises avviket mellom faktiske tall og budsjettet; for senere år sammenlignes budsjettet med siste faktiske år.'},
  {sel: '[data-pltour="budstart"]', t: 'Lag budsjett', x: 'Legg inn budsjettet selv (tomt eller med siste faktiske tall som start), eller la AI lage et forslag ut fra regnskapet. Du kan endre alle tall etterpå.'},
  {sel: '[data-pltour="budtab"]', t: 'Budsjettet', x: 'Tall per måned for hovedpostene med summer, marginer og sammenligning mot faktiske tall. Skriv inn tall i feltene (i kroner); resten regnes ut automatisk. Lagre, skriv ut eller last ned Excel og CSV.'},
];
function plTour(){
  const steps = PL_TOUR.filter(st => { const el = document.querySelector(st.sel); return el && el.offsetParent !== null; });
  if (!steps.length) return;
  plTourSeen();
  let i = 0;
  const hole = document.createElement('div'), pop = document.createElement('div');
  hole.className = 'pltour-hole'; pop.className = 'pltour-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-live', 'polite');
  Object.assign(hole.style, {position: 'fixed', zIndex: 9998, borderRadius: '12px', boxShadow: '0 0 0 9999px rgba(20,26,24,.55)', outline: '3px solid var(--pla)', transition: 'all .25s', pointerEvents: 'none'});
  Object.assign(pop.style, {position: 'fixed', zIndex: 9999, background: 'var(--surface)', color: 'var(--ink)', borderRadius: '14px', padding: '16px', width: 'min(360px, calc(100vw - 24px))', boxShadow: '0 10px 30px rgba(0,0,0,.25)', display: 'grid', gap: '10px'});
  document.body.append(hole, pop);
  const place = () => {
    const el = document.querySelector(steps[i].sel); if (!el) return;
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(hole.style, {top: (r.top - pad) + 'px', left: (r.left - pad) + 'px', width: (r.width + pad * 2) + 'px', height: Math.min(r.height + pad * 2, innerHeight - 20) + 'px'});
    const ph = pop.offsetHeight, below = r.bottom + 12 + ph < innerHeight;
    const top = below ? r.bottom + 12 : Math.max(12, r.top - ph - 12);
    pop.style.top = (Math.min(top, innerHeight - ph - 12)) + 'px';
    pop.style.left = Math.max(12, Math.min(r.left, innerWidth - pop.offsetWidth - 12)) + 'px';
  };
  const show = () => {
    const st = steps[i]; const el = document.querySelector(st.sel);
    pop.innerHTML = `<div class="row between"><b>${esc(st.t)}</b><span class="small muted">${i + 1} / ${steps.length}</span></div><div class="small">${esc(st.x)}</div>
      <div class="row between"><button class="btn sm" data-tq>Avslutt</button><div class="row" style="gap:6px">${i ? '<button class="btn sm" data-tp>Forrige</button>' : ''}<button class="btn sm primary" data-tn>${i === steps.length - 1 ? 'Ferdig' : 'Neste'}</button></div></div>`;
    pop.querySelector('[data-tq]').onclick = end;
    pop.querySelector('[data-tn]').onclick = () => { if (i === steps.length - 1) end(); else { i++; show(); } };
    const pb = pop.querySelector('[data-tp]'); if (pb) pb.onclick = () => { i--; show(); };
    if (el) el.scrollIntoView({block: el.getBoundingClientRect().height > innerHeight * .6 ? 'start' : 'center', behavior: 'smooth'});
    place(); setTimeout(place, 350); pop.querySelector('[data-tn]').focus();
  };
  const key = e => { if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight' && i < steps.length - 1){ i++; show(); } else if (e.key === 'ArrowLeft' && i > 0){ i--; show(); } };
  function end(){ hole.remove(); pop.remove(); removeEventListener('scroll', place, true); removeEventListener('resize', place); removeEventListener('keydown', key); render(); }
  addEventListener('scroll', place, true); addEventListener('resize', place); addEventListener('keydown', key);
  show();
}
const addBtn = (path, label, small) => `<button class="btn ${small ? 'link' : 'sm'}" data-cadd="${esc(path)}" style="${small ? 'padding:0;font-size:12px;min-height:0;background:none;border:0;color:var(--pla);cursor:pointer' : ''}">${esc(label)}</button>`;
/** En kommentar med verktøy: rett, spør, merke for rettelse og oppfølgingsspørsmål under */
function cmt(d, path, body, compact){
  const f = (d.view && d.view.flags || {})[path];
  const fu = (d.qa || []).filter(x => x.about === path);
  const tools = `<span class="plct"><button data-cedit="${esc(path)}" title="Rett kommentaren" aria-label="Rett kommentaren">✎</button>${PLS.ai ? `<button data-cask="${esc(path)}" title="Still oppfølgingsspørsmål" aria-label="Still oppfølgingsspørsmål">💬</button>` : ''}</span>`;
  const flag = f && f.edited && !f.deleted ? `<div class="plcf">${f.added ? 'Lagt til' : 'Rettet'} <span>av</span> <span translate="no">${esc(f.by || '')}</span> · ${fmtDL(String(f.at || '').slice(0, 10))}${f.original ? ` · <button data-corig="${esc(path)}">Vis original</button> · <button data-creset="${esc(path)}">Tilbakestill</button>` : ` · <button data-cdel="${esc(path)}">Slett</button>`}</div>` : '';
  const thread = fu.length ? `<div class="plfu">${fu.slice(-4).map((x, j) => `<div class="plfu-i"><div class="small muted"><span translate="no">${esc(x.by)}</span> · ${fmtDL(String(x.at).slice(0, 10))}</div><b>${esc(x.q)}</b><div style="white-space:pre-wrap">${esc(x.a)}</div><button class="btn sm" style="margin-top:4px" data-cuse="${esc(path)}" data-cq="${esc(x.at)}">Bruk svaret som kommentar</button></div>`).join('')}</div>` : '';
  return `<div class="plc${compact ? ' compact' : ''}"><div class="plcb">${body}</div>${tools}</div>${flag}${thread}`;
}
function ensureCmtStyle(){
  if (document.getElementById('plCmtStyle')) return;
  const st = document.createElement('style'); st.id = 'plCmtStyle';
  st.textContent = `.plc{display:flex;gap:8px;align-items:flex-start}.plcb{flex:1;min-width:0}
  .plct{display:inline-flex;gap:2px;flex:none}.plct button{border:1px solid var(--line);background:var(--surface);border-radius:6px;width:28px;height:26px;cursor:pointer;font-size:13px;line-height:1;opacity:.75}.plct button:hover{opacity:1;border-color:var(--pla)}
  .plc.compact .plct button{width:22px;height:20px;font-size:11px}
  .plcf{font-size:11.5px;color:var(--pla);font-style:italic;margin-top:3px}.plcf button{background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit}
  .plfu{margin:6px 0 0 10px;border-left:3px solid color-mix(in srgb,var(--pla) 45%,transparent);padding-left:10px;display:grid;gap:8px;font-size:13px}`;
  document.head.appendChild(st);
}
function bindComments(root, d, after){
  ensureCmtStyle();
  // Modal og skuff deler samme lag: etter et valg i skuffen (detaljvisningen) åpnes den igjen
  const reopen = () => { if (after) setTimeout(after, 0); };
  const save = async (path, body) => { try { const doc = await api('POST', `/api/pl/${encodeURIComponent(d.id)}/comment`, {path, ...body}); upsert(doc); d = doc; render(); return true; } catch(e){ toast(e.message || 'Kunne ikke lagre.'); return false; } };
  const openEdit = (path, isNew) => {
    const kind = KIND(path); const v = isNew ? {} : curVal(d, path);
    const fields = FORM[kind].map(([f, lab, t]) => t === 'area' ? `<label class="f">${esc(lab)}<textarea data-f="${f}" rows="${f === MAIN[kind] ? 5 : 2}">${esc(v[f] || '')}</textarea></label>`
      : t === 'tone' ? `<label class="f">${esc(lab)}<select data-f="tone">${[['positiv', 'Positivt'], ['negativ', 'Negativt'], ['noytral', 'Nøytralt']].map(([x, l]) => `<option value="${x}" ${(v.tone || 'noytral') === x ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`
      : `<label class="f">${esc(lab)}<input data-f="${f}" value="${esc(v[f] || '')}" maxlength="300"></label>`).join('');
    modal(`<h3>${isNew ? 'Ny kommentar' : 'Rett kommentaren'}</h3><div class="small muted">Rettelsen vises med ditt navn. Originalteksten fra Claude kan vises og tilbakestilles. Claude tar hensyn til rettelsene i nye svar.</div>${fields}
      <div class="row" style="justify-content:space-between"><div>${isNew ? '' : '<button class="btn danger" id="cDel">Slett</button>'}</div><div class="row"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="cOk">Lagre</button></div></div>`, m => {
      m.querySelector('#cOk').onclick = async () => { const value = {}; m.querySelectorAll('[data-f]').forEach(x => { value[x.dataset.f] = x.value; }); if (await save(path, {value})) { closeModal(); reopen(); toast('Kommentaren er lagret.'); } };
      const del = m.querySelector('#cDel'); if (del) del.onclick = async () => { if (await save(path, {value: null})) { closeModal(); reopen(); toast('Kommentaren er slettet.'); } };
      m.querySelector('[data-close]').onclick = () => { closeModal(); reopen(); };
    });
  };
  const openAsk = path => {
    const v = curVal(d, path); const text = Object.values(v).filter(Boolean).join(' – ');
    modal(`<h3>Oppfølgingsspørsmål</h3><div class="wzinv small" style="white-space:pre-wrap">${esc(text)}</div>
      <label class="f">Spørsmål<textarea id="cQ" rows="3" placeholder="F.eks. Hvilke kontoer er det som driver dette? Stemmer det når vi vet at …?"></textarea></label>
      <div id="cA"></div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary" id="cGo">Spør</button></div>`, m => {
      m.querySelector('[data-close]').onclick = () => { closeModal(); reopen(); };
      const go = m.querySelector('#cGo');
      go.onclick = async () => {
        const q = m.querySelector('#cQ').value.trim(); if (q.length < 3) { toast('Skriv et spørsmål.'); return; }
        go.disabled = true; go.innerHTML = '<span class="spin"></span> Tenker …';
        try {
          const doc = await api('POST', `/api/pl/${encodeURIComponent(d.id)}/ask`, {question: q, about: path});
          upsert(doc); d = doc; const last = (doc.qa || []).filter(x => x.about === path).pop();
          m.querySelector('#cA').innerHTML = `<div class="note info"><div style="white-space:pre-wrap">${esc(last ? last.a : '')}</div></div><div class="row"><button class="btn sm" id="cUse">Bruk svaret som kommentar</button></div>`;
          m.querySelector('#cQ').value = '';
          m.querySelector('#cUse').onclick = () => { closeModal(); useAnswer(path, last); };
          render();
        } catch(e){ toast(e.message || 'Fikk ikke svar.'); }
        finally { go.disabled = false; go.textContent = 'Spør'; }
      };
    });
  };
  /** Svar fra Claude som ny kommentartekst: «Rettet kommentar: …» brukes hvis Claude har skrevet det, ellers hele svaret */
  const useAnswer = (path, qa) => {
    if (!qa) return;
    const kind = KIND(path); const m = String(qa.a).match(/Rettet kommentar:\s*([\s\S]+)$/i);
    const v = {...curVal(d, path), [MAIN[kind]]: (m ? m[1] : qa.a).trim()};
    if (kind === 'highlights' && !v.title) v.title = 'Funn';
    if (kind === 'actions' && !v.title) v.title = 'Tiltak';
    confirmBox('Erstatte kommentaren med svaret?', String(v[MAIN[kind]]).slice(0, 400), 'Erstatt', () => save(path, {value: v}).then(ok => { if (ok) toast('Kommentaren er oppdatert.'); reopen(); }));
  };
  root.querySelectorAll('[data-cedit]').forEach(b => b.onclick = e => { e.stopPropagation(); openEdit(b.dataset.cedit, false); });
  root.querySelectorAll('[data-cadd]').forEach(b => b.onclick = e => { e.stopPropagation(); const p = b.dataset.cadd; openEdit(p.includes('.') || p === 'summary' ? p : `${p}.n${Date.now().toString(36)}`, true); });
  root.querySelectorAll('[data-cask]').forEach(b => b.onclick = e => { e.stopPropagation(); openAsk(b.dataset.cask); });
  root.querySelectorAll('[data-creset]').forEach(b => b.onclick = e => { e.stopPropagation(); confirmBox('Tilbakestille til teksten fra Claude?', 'Rettelsen din fjernes.', 'Tilbakestill', () => save(b.dataset.creset, {reset: true}).then(reopen)); });
  root.querySelectorAll('[data-cdel]').forEach(b => b.onclick = e => { e.stopPropagation(); confirmBox('Slette kommentaren?', 'Kommentaren du la til, fjernes.', 'Slett', () => save(b.dataset.cdel, {reset: true}).then(reopen)); });
  root.querySelectorAll('[data-corig]').forEach(b => b.onclick = e => { e.stopPropagation(); const f = d.view.flags[b.dataset.corig]; modal(`<h3>Originaltekst fra Claude</h3><div class="wzinv" style="white-space:pre-wrap">${esc(Object.values(f.original || {}).filter(Boolean).join('\n\n'))}</div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`, m => { m.querySelector('[data-close]').onclick = () => { closeModal(); reopen(); }; }); });
  root.querySelectorAll('[data-cuse]').forEach(b => b.onclick = e => { e.stopPropagation(); const qa = (d.qa || []).find(x => x.about === b.dataset.cuse && x.at === b.dataset.cq); useAnswer(b.dataset.cuse, qa); });
}

window.vPL = vPL;
// Oversikt: samme kostnadskort som på Økonomi (henter resultatregnskapet første gang)
window.plHomeCostHtml = () => { if (!PLS.loaded){ plLoad(); return ''; } const d = cur(); if (!d) return ''; ensureStyle(); return plCostCardsHtml(d).replace('<div class="grid g2 pk-grid2">', '<div class="grid g2 pk-grid2" data-pkhome>'); };
if (typeof view !== 'undefined' && (view === 'pl' || view === 'oversikt')) render();
})();
