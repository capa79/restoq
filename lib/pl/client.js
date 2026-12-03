/* Restoq – P/L-analyse (tilleggsmodul).
 * Lastes bare for kundens administrator når modulen er slått på (se app/app/pl-modul.js/route.ts).
 * Bruker hjelpefunksjonene i public/restoq-app.js (esc, kr, nf1, api, toast, modal, drawer, render, S …).
 * Alle summer og nøkkeltall er regnet ut på serveren (lib/pl/compute.ts); forklaringene kommer fra Claude. */
(function(){
'use strict';
const PLS = { q:'', loaded:false, loading:false, items:[], ai:false, tripletex:false, meta:null, sel:null, per:null, busy:'', pending:{}, asking:false, err:'' };
window.PLS = PLS;

const pctF = v => v == null ? '–' : nf1.format(v) + ' %';
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + nf0.format(Math.abs(Math.round(v || 0)));
const cur = () => PLS.items.find(x => x.id === PLS.sel) || PLS.items[0] || null;
const G = id => (PLS.meta && PLS.meta.groups.find(g => g.id === id)) || {id, name:id, about:'', kind:'cost', section:''};
const T = id => (PLS.meta && PLS.meta.totals[id]) || {name:id, formula:''};
const K = id => (PLS.meta && PLS.meta.kpis[id]) || {name:id, formula:'', about:''};

async function plLoad(){
  if (PLS.loading) return; PLS.loading = true;
  try {
    const j = await api('GET', '/api/pl');
    PLS.items = j.items || []; PLS.ai = !!j.ai; PLS.tripletex = !!j.tripletex; PLS.meta = j.meta; PLS.loaded = true; PLS.err = '';
    if (!PLS.items.some(x => x.id === PLS.sel)) { PLS.sel = PLS.items[0] ? PLS.items[0].id : null; PLS.per = null; }
  } catch(e){ PLS.err = e.message || 'Kunne ikke hente P/L.'; PLS.loaded = true; }
  finally { PLS.loading = false; if (view === 'pl') render(); }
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
  return null;
}
const isKpi = key => !!(PLS.meta && PLS.meta.kpis[key]);
const expl = (d, key) => d.explanation && (d.explanation.items || []).find(x => x.key === key);

/* Rekkefølge i oppstillingen: [type, nøkkel] – g = gruppe, t = sum */
function rows(d){
  const has = id => d.statement.lines.some(l => l.group === id && l.amounts.some(v => v));
  const other = PLS.meta.groups.filter(g => g.section === 'annen_drift' && has(g.id)).map(g => ['g', g.id]);
  const R = [['g','salg'], has('annen_inntekt') && ['g','annen_inntekt'], ['t','driftsinntekter'], ['g','varekost'], ['t','bruttofortjeneste'], ['g','lonn'], ...other, ['t','annen_drift'], ['t','ebitda'], has('avskrivning') && ['g','avskrivning'], ['t','driftsresultat'],
    has('finansinntekt') && ['g','finansinntekt'], has('finanskostnad') && ['g','finanskostnad'], (has('finansinntekt') || has('finanskostnad')) && ['t','resultat_for_skatt'], has('skatt') && ['g','skatt'], has('skatt') && ['t','resultat']];
  return R.filter(Boolean);
}
const label = (k, key) => k === 't' ? T(key).name : G(key).name;

/* ================= Hovedvisning ================= */
function vPL(){
  if (!PLS.loaded){ $('#view').innerHTML = '<div class="empty"><span class="spin"></span> Henter resultatregnskap …</div>'; plLoad(); return; }
  const d = cur();
  let h = `<div class="row between" style="align-items:flex-start"><div><h2>Resultatregnskap (P/L)</h2><div class="muted small">Les inn tidligere resultatregnskap og få forklart hva som ligger bak hvert tall. Bare administratorer hos <span translate="no">${esc(S.me?.org || BOOT.org || '')}</span> ser denne siden.</div></div>
    <div class="row"><button class="btn primary" id="plImport" ${PLS.busy ? 'disabled' : ''}>${PLS.busy ? `<span class="spin"></span> ${esc(PLS.busy)}` : '+ Les inn P/L'}</button></div></div>`;
  if (PLS.err) h += `<div class="note bad"><div>${esc(PLS.err)}</div></div>`;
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
  if (PLS.per == null || PLS.per >= d.statement.periods.length) PLS.per = defPer(d);
  const pi = PLS.per; const P = d.statement.periods; const pp = prevPer(d, pi);
  h += `<div class="row" style="gap:10px;flex-wrap:wrap;align-items:end">
    ${PLS.items.length > 1 ? `<label class="f" style="min-width:240px;flex:1">Regnskap<select id="plSel">${PLS.items.map(x => `<option value="${esc(x.id)}" ${x.id === d.id ? 'selected' : ''} translate="no">${esc(x.name)} · ${x.statement.periods.length} per.</option>`).join('')}</select></label>` : `<div style="flex:1"><b translate="no">${esc(d.name)}</b><div class="isub">${esc(d.source.type === 'tripletex' ? 'Hentet fra Tripletex' : (d.source.fileName || ''))} · ${fmtDL(String(d.at).slice(0, 10))}</div></div>`}
    <label class="f" style="min-width:200px">Periode<select id="plPer">${P.map((p, i) => `<option value="${i}" ${i === pi ? 'selected' : ''} ${d.calc.periods[i].empty ? 'disabled' : ''}>${esc(p.label)}${p.kind === 'budget' ? ' (budsjett)' : p.kind === 'total' ? ' (sum)' : ''}</option>`).join('')}</select></label></div>`;

  // Kontroll og datakvalitet
  const bad = (d.calc.checks || []).filter(c => !c.ok); const nOk = (d.calc.checks || []).length - bad.length;
  if ((d.calc.warnings || []).length || bad.length) h += `<div class="note warn"><div><b>Sjekk tallene</b><ul class="wtips" style="margin-top:6px">${d.calc.warnings.map(w => `<li>${esc(w)}</li>`).join('')}${bad.slice(0, 6).map(c => `<li><span translate="no">${esc(c.label)}</span> · ${esc(c.period)}: <span>i dokumentet</span> ${kr(c.printed)}, <span>sum av linjene</span> ${kr(c.computed)} (<span>avvik</span> ${sgn(c.diff)} kr)</li>`).join('')}</ul></div></div>`;
  else if ((d.calc.checks || []).length) h += `<div class="note good small"><div>✓ ${nOk} <span>summer i dokumentet stemmer med summen av linjene.</span></div></div>`;
  if (d.stale) h += `<div class="note info small"><div>Kontoer er flyttet etter at forklaringen ble laget. Tallene er oppdatert, men teksten kan være utdatert. <button class="btn sm" data-plexplain>Lag ny forklaring</button></div></div>`;

  // Nøkkeltall
  const tile = (key, main, sub) => `<div class="card click" data-plkey="${key}" style="cursor:pointer"><div class="small muted">${esc(nameOf(key))}</div><div style="font-size:24px;font-weight:700" class="num">${main}</div><div class="small muted">${sub || ''}</div></div>`;
  const chKr = key => { if (pp == null) return ''; const a = val(d, key, pi), b = val(d, key, pp); if (a == null || b == null) return ''; const pc = b ? Math.round((a - b) / Math.abs(b) * 1000) / 10 : null; return `${sgn(a - b)} kr${pc != null ? ` (${pc > 0 ? '+' : ''}${nf1.format(pc)} %)` : ''} <span>mot</span> ${esc(P[pp].label)}`; };
  const chPt = key => { if (pp == null) return ''; const a = val(d, key, pi), b = val(d, key, pp); if (a == null || b == null) return ''; const diff = Math.round((a - b) * 10) / 10; return `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${nf1.format(Math.abs(diff))} <span>prosentpoeng mot</span> ${esc(P[pp].label)}`; };
  const c = d.calc.periods[pi];
  h += `<div class="grid g4" style="margin-top:4px">
    ${tile('driftsinntekter', kr(c.totals.driftsinntekter), chKr('driftsinntekter'))}
    ${tile('varekost_pst', pctF(c.kpis.varekost_pst), chPt('varekost_pst'))}
    ${tile('lonn_pst', pctF(c.kpis.lonn_pst), chPt('lonn_pst'))}
    ${tile('prime_pst', pctF(c.kpis.prime_pst), chPt('prime_pst'))}
    ${tile('ebitda', kr(c.totals.ebitda), `${pctF(c.kpis.ebitda_pst)} <span>av driftsinntektene</span>`)}
    ${tile('driftsresultat', `<span style="color:${c.totals.driftsresultat < 0 ? 'var(--red)' : 'inherit'}">${kr(c.totals.driftsresultat)}</span>`, `${pctF(c.kpis.drift_pst)} · ${chKr('driftsresultat')}`)}
    ${tile('lokaler_pst', pctF(c.kpis.lokaler_pst), chPt('lokaler_pst'))}
    ${c.kpis.varekost_mat_pst != null || c.kpis.varekost_drikke_pst != null ? tile(c.kpis.varekost_mat_pst != null ? 'varekost_mat_pst' : 'varekost_drikke_pst', `${pctF(c.kpis.varekost_mat_pst)} / ${pctF(c.kpis.varekost_drikke_pst)}`, '<span>mat / drikke</span>') : tile('resultat_for_skatt', kr(c.totals.resultat_for_skatt), chKr('resultat_for_skatt'))}
  </div>`;

  // Oppsummering fra Claude
  const E = d.explanation;
  if (E){
    h += `<div class="card grid" style="gap:10px"><div class="row between"><h3>Hva tallene viser</h3><span class="small muted">Claude · ${fmtDL(String(d.explainedAt || d.at).slice(0, 10))}</span></div><p style="margin:0">${esc(E.summary)}</p>
      ${(E.highlights || []).length ? `<div class="grid g2" style="gap:8px">${E.highlights.map(x => `<div class="note ${x.tone === 'positiv' ? 'good' : x.tone === 'negativ' ? 'bad' : 'info'} small" style="margin:0"><div><b>${esc(x.title)}</b><div>${esc(x.detail)}</div></div></div>`).join('')}</div>` : ''}
      <div class="small muted">Forklaringene er laget av Claude ut fra tallene i regnskapet og kan inneholde feil. Sjekk viktige beslutninger med regnskapsføreren.</div></div>`;
  } else if (PLS.ai) h += `<div class="card row between"><div>Forklaringen mangler${d.explainError ? `: ${esc(d.explainError)}` : '.'}</div><button class="btn primary" data-plexplain ${PLS.busy ? 'disabled' : ''}>Lag forklaring</button></div>`;

  // Oppstillingen
  const R = rows(d); const salg = c.groups.salg;
  h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Resultatregnskap</h3><div class="small muted">Trykk på en linje for å se kontoene bak tallet og forklaringen. Inntekter og kostnader vises som positive tall.</div></div>
    <div class="tblwrap"><table><thead><tr><th>Post</th>${P.map((p, i) => d.calc.periods[i].empty ? '' : `<th class="n" style="${i === pi ? 'background:var(--grey-bg)' : ''}">${esc(p.label)}${p.kind === 'budget' ? '<div class="isub">budsjett</div>' : ''}</th>`).join('')}<th class="n">% av salg</th></tr></thead><tbody>
    ${R.map(([k, key]) => { const tot = k === 't'; return `<tr class="click" data-plkey="${key}" style="cursor:pointer;${tot ? 'font-weight:700;background:var(--grey-bg)' : ''}"><td>${tot ? '' : '<span class="muted" style="margin-right:4px">›</span>'}${esc(label(k, key))}</td>${P.map((p, i) => { if (d.calc.periods[i].empty) return ''; const v = val(d, key, i); return `<td class="n" style="${i === pi ? 'background:rgba(0,0,0,.03);' : ''}${tot && v < 0 ? 'color:var(--red)' : ''}">${v == null ? '–' : nf0.format(Math.round(v))}</td>`; }).join('')}<td class="n small">${salg > 0 ? pctF(Math.round(val(d, key, pi) / salg * 1000) / 10) : '–'}</td></tr>`; }).join('')}
    </tbody></table></div></div>`;

  if (E && (E.actions || []).length) h += `<div class="card grid" style="gap:8px"><h3>Forslag til tiltak</h3>${E.actions.map(a => `<div class="wzinv"><b>${esc(a.title)}</b><div>${esc(a.detail)}</div>${a.effect ? `<div class="small muted">${esc(a.effect)}</div>` : ''}</div>`).join('')}</div>`;
  if (E && (E.questions || []).length) h += `<div class="card"><h3>Spørsmål til regnskapsføreren</h3><ul class="wtips">${E.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul><div class="row" style="margin-top:8px"><button class="btn sm" id="plCopyQ">Kopier spørsmålene</button></div></div>`;
  if (E && (E.dataQuality || []).length) h += `<div class="card"><h3>Usikkerhet i tallgrunnlaget</h3><ul class="wtips">${E.dataQuality.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>`;
  if ((d.statement.notes || []).length) h += `<div class="card"><h3>Merknader fra innlesingen</h3><ul class="wtips">${d.statement.notes.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>`;

  // Spør om tallene
  if (PLS.ai) h += `<div class="card grid" style="gap:10px"><h3>Spør om tallene</h3>
    ${(d.qa || []).slice(-6).map(x => `<div class="wzinv"><div class="small muted">${esc(x.by)} · ${fmtDL(String(x.at).slice(0, 10))}</div><b>${esc(x.q)}</b><div style="white-space:pre-wrap;margin-top:4px">${esc(x.a)}</div></div>`).join('')}
    <label class="f">Spørsmål<textarea id="plQ" rows="2" placeholder="F.eks. Hvorfor økte lønnskostnadene i mars?"></textarea></label>
    <div class="row"><button class="btn primary" id="plAsk" ${PLS.asking ? 'disabled' : ''}>${PLS.asking ? '<span class="spin"></span> Tenker …' : 'Spør'}</button></div></div>`;

  h += `<div class="row" style="justify-content:flex-end;gap:8px">${d.source.fileId ? `<a class="btn sm" href="/api/pl/${encodeURIComponent(d.id)}/file">Last ned originalfil</a>` : ''}<button class="btn sm" id="plRename">Gi nytt navn</button>${E && PLS.ai ? `<button class="btn sm" data-plexplain ${PLS.busy ? 'disabled' : ''}>Lag ny forklaring</button>` : ''}<button class="btn sm danger" id="plDel">Slett</button></div>`;
  $('#view').innerHTML = h;
  bindMain(d);
}

function bindMain(d){
  const on = (sel, fn) => { const el = document.querySelector(sel); if (el) el.onclick = fn; };
  on('#plImport', () => importDialog());
  document.querySelectorAll('[data-plimp]').forEach(b => b.onclick = () => importDialog(b.dataset.plimp));
  if (!d) return;
  const sel = $('#plSel'); if (sel) sel.onchange = () => { PLS.sel = sel.value; PLS.per = null; render(); };
  const per = $('#plPer'); if (per) per.onchange = () => { PLS.per = Number(per.value); render(); };
  document.querySelectorAll('[data-plkey]').forEach(el => el.onclick = () => detail(d, el.dataset.plkey));
  document.querySelectorAll('[data-plexplain]').forEach(b => b.onclick = () => reExplain(d));
  on('#plCopyQ', () => { const t = (d.explanation.questions || []).map((q, i) => `${i + 1}. ${q}`).join('\n'); navigator.clipboard?.writeText(t).then(() => toast('Spørsmålene er kopiert.'), () => toast('Kunne ikke kopiere.')); });
  on('#plAsk', () => ask(d));
  const qa = $('#plQ'); if (qa){ qa.value = PLS.q || ''; qa.oninput = () => { PLS.q = qa.value; }; }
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
    upsert(j); PLS.per = null;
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
    bruttofortjeneste: [['driftsinntekter', 1], ['varekost', -1]],
    annen_drift: gs('annen_drift'),
    driftskostnader: [['varekost', 1], ['lonn', 1], ['annen_drift', 1], ['avskrivning', 1]],
    ebitda: [['driftsinntekter', 1], ['varekost', -1], ['lonn', -1], ['annen_drift', -1]],
    driftsresultat: [['ebitda', 1], ['avskrivning', -1]],
    netto_finans: [['finansinntekt', 1], ['finanskostnad', -1]],
    resultat_for_skatt: [['driftsresultat', 1], ['finansinntekt', 1], ['finanskostnad', -1]],
    resultat: [['resultat_for_skatt', 1], ['skatt', -1]],
    varekost_pst: [['varekost', 1], ['salg', 0]], lonn_pst: [['lonn', 1], ['salg', 0]], prime_pst: [['varekost', 1], ['lonn', 1], ['salg', 0]],
    lokaler_pst: [['lokaler', 1], ['salg', 0]], ebitda_pst: [['ebitda', 1], ['driftsinntekter', 0]], drift_pst: [['driftsresultat', 1], ['driftsinntekter', 0]],
    varekost_mat_pst: [], varekost_drikke_pst: [],
  })[key] || [];
}
const nameOf = key => PLS.meta.kpis[key] ? K(key).name : PLS.meta.totals[key] ? T(key).name : G(key).name;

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
    const about = kpi ? `${K(key).formula}. ${K(key).about}` : isG ? G(key).about : `${T(key).formula}.`;
    h += `<div class="note info small"><div><b>Hva er dette?</b> ${esc(about)}</div></div>`;
    // Utvikling
    h += `<div class="tblwrap"><table><thead><tr><th>Periode</th><th class="n">${kpi ? 'Andel' : 'Beløp'}</th>${kpi ? '' : '<th class="n">% av salg</th>'}<th class="n">Endring</th></tr></thead><tbody>${P.map((p, i) => {
      if (d.calc.periods[i].empty) return '';
      const v = val(d, key, i); const pr = prevPer(d, i); const pv = pr != null ? val(d, key, pr) : null; const s = d.calc.periods[i].groups.salg;
      const chg = v != null && pv != null ? (kpi ? `${v - pv > 0 ? '+' : v - pv < 0 ? '−' : ''}${nf1.format(Math.abs(Math.round((v - pv) * 10) / 10))} pp` : `${sgn(v - pv)} kr`) : '';
      return `<tr style="${i === pi ? 'font-weight:700;background:var(--grey-bg)' : ''}"><td>${esc(p.label)}${p.kind === 'budget' ? ' <span class="isub">budsjett</span>' : ''}</td><td class="n">${fmt(v)}</td>${kpi ? '' : `<td class="n">${s > 0 && v != null ? pctF(Math.round(v / s * 1000) / 10) : '–'}</td>`}<td class="n small">${chg}</td></tr>`;
    }).join('')}</tbody></table></div>`;
    // Claude sin forklaring
    if (ex) h += `<div class="card" style="margin:0"><div class="small muted">Forklaring fra Claude${d.stale ? ' (laget før kontoer ble flyttet)' : ''}</div><p style="margin:6px 0 0">${esc(ex.explanation)}</p>${ex.watch ? `<p class="small" style="margin:6px 0 0"><b>Følg med:</b> ${esc(ex.watch)}</p>` : ''}</div>`;
    // Hva ligger bak tallet
    if (isG){
      const L = d.statement.lines.filter(l => l.group === key).map(l => ({l, v: l.amounts[pi]})).sort((a, b) => Math.abs(b.v || 0) - Math.abs(a.v || 0));
      const tot = val(d, key, pi) || 0;
      const note = id => ((d.explanation && d.explanation.accounts) || []).find(a => a.lineId === id);
      const subSel = key === 'salg' || key === 'varekost';
      h += `<div><h3 style="margin:6px 0">Kontoene bak tallet · ${esc(P[pi].label)}</h3><div class="small muted">Står en konto i feil post, kan du flytte den. Summer og nøkkeltall regnes ut på nytt.</div></div>
        <div class="tblwrap"><table><thead><tr><th>Konto</th><th class="n">${esc(P[pi].label)}</th>${pp != null ? `<th class="n">${esc(P[pp].label)}</th>` : ''}<th class="n">Andel</th></tr></thead><tbody>${L.map(({l, v}) => { const n = note(l.id); const pend = PLS.pending[l.id] || {}; return `<tr><td style="min-width:200px"><div translate="no"><b>${esc(l.account || '')}</b> ${esc(l.name)}</div>${n ? `<div class="isub" style="color:var(--ink)">💬 ${esc(n.note)}</div>` : ''}${l.groupSource === 'ai' ? '<div class="isub">plassert ut fra navnet</div>' : l.groupSource === 'bruker' ? '<div class="isub">flyttet manuelt</div>' : ''}
          <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap"><select data-plmove="${esc(l.id)}" aria-label="Post" style="max-width:220px;font-size:13px;padding:4px 8px">${PLS.meta.groups.map(g => `<option value="${g.id}" ${(pend.group || l.group) === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>${subSel ? `<select data-plsub="${esc(l.id)}" aria-label="Mat eller drikke" style="max-width:180px;font-size:13px;padding:4px 8px"><option value="">Mat/drikke: ikke delt</option><option value="mat" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'mat' ? 'selected' : ''}>Mat</option><option value="drikke" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'drikke' ? 'selected' : ''}>Drikke</option><option value="annet" ${(pend.sub !== undefined ? pend.sub : l.sub) === 'annet' ? 'selected' : ''}>Annet</option></select>` : ''}</div></td>
          <td class="n">${v == null ? '–' : nf0.format(Math.round(v))}</td>${pp != null ? `<td class="n">${l.amounts[pp] == null ? '–' : nf0.format(Math.round(l.amounts[pp]))}</td>` : ''}<td class="n small">${tot && v ? pctF(Math.round(v / tot * 1000) / 10) : '–'}</td></tr>`; }).join('') || '<tr><td colspan="4"><div class="empty">Ingen kontoer.</div></td></tr>'}</tbody></table></div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" id="plSaveMoves" ${Object.keys(PLS.pending).length ? '' : 'disabled'}>Lagre endringer</button></div>`;
      if (key === 'varekost'){
        const r = restoqFor(P[pi]);
        if (r) h += `<div class="note info small"><div><b>Sammenlignet med Restoq · ${esc(P[pi].label)}</b><br>Leverandørfakturaer registrert i Restoq: ${r.nInv} <span>stk.</span>, ${kr(r.invEx)} <span>eks. mva</span>${val(d, 'varekost', pi) ? ` (${pctF(Math.round(r.invEx / val(d, 'varekost', pi) * 1000) / 10)} <span>av varekostnaden</span>)` : ''}. <span>Avskrevet (kassert) vare:</span> ${kr(r.waste)}${val(d, 'varekost', pi) ? ` (${pctF(Math.round(r.waste / val(d, 'varekost', pi) * 1000) / 10)} <span>av varekostnaden</span>)` : ''}.<br><span class="muted">Fakturaene i Restoq er ikke nødvendigvis alle innkjøp, og de er ført etter fakturadato – regnskapet kan være periodisert annerledes.</span></div></div>`;
      }
    } else {
      const pa = parts(d, key);
      if (pa.length) h += `<div><h3 style="margin:6px 0">Slik er tallet regnet ut · ${esc(P[pi].label)}</h3></div><div class="tblwrap"><table><tbody>${pa.map(([k, s]) => { const v = val(d, k, pi); return `<tr class="click" data-plsub-key="${k}" style="cursor:pointer"><td>${s === 0 ? '÷' : s < 0 ? '−' : '+'} <span>${esc(nameOf(k))}</span></td><td class="n">${v == null ? '–' : kr(v)}</td></tr>`; }).join('')}<tr style="font-weight:700;background:var(--grey-bg)"><td>= <span>${esc(nameOf(key))}</span></td><td class="n">${fmt(val(d, key, pi))}</td></tr></tbody></table></div>`;
    }
    return h;
  };
  const bind = el => {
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

window.vPL = vPL;
if (typeof view !== 'undefined' && view === 'pl') render();
})();
