/* Restoq – Personal (tilleggsmodul): ansattregister, kontroll mot arbeidsmiljøloven (Personal-agent) og kontraktsautomat.
 * Lastes for brukere med tilgang til minst én side i Personal (se app/app/personal-modul.js/route.ts og lib/hr/store.ts).
 * Bruker hjelpefunksjonene i public/restoq-app.js ($, esc, api, toast, modal, drawer, confirmBox, withPassword, render, go, view …).
 * Alle brudd og frister regnes ut på serveren (lib/hr/rules.ts og obligations.ts); Claude lager bare handlingsplan og utkast. */
(function(){
'use strict';
const HRS = { loaded:false, loading:false, err:'', settings:null, employees:[], latest:null, planday:false, ai:false, today:'',
  running:false, agentBusy:false, filter:'alle', kind:'', q:'', showGone:false, open:{}, ask:{q:'', a:'', busy:false},
  weeksBack:4, weeksAhead:2, kSel:'', kDraft:null, kLang:'nb', kCheck:null, kBusy:false, kPrevKey:'' };
window.HRS = HRS;

const SEV = {brudd:['p-bestill','Brudd'], frist:['p-snart','Frist'], varsel:['p-tell','Varsel'], info:['p-behov','Info']};
const KIND = {arbeidstid:'Arbeidstid', ungdom:'Under 18 år', sykefravaer:'Sykefravær', kontrakt:'Arbeidsavtale', provetid:'Prøvetid', midlertidig:'Midlertidig ansettelse', deltid:'Deltid', medarbeidersamtale:'Medarbeidersamtale', virksomhet:'Virksomheten'};
const GROUND = {a:'a) Arbeid av midlertidig karakter', b:'b) Vikariat (i stedet for en annen)', c:'c) Praksisarbeid'};
/** Tilgang til sidene i Personal (administrator har alt; andre brukere får sidene hver for seg) */
const ACC = k => !!(HRS.access && HRS.access[k]);
const D = s => { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${+d}.${+m}.${y}`; };
const DT = s => { try { return new Date(s).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'}); } catch(e){ return ''; } };
const nm = s => `<span class="notranslate" translate="no">${esc(s)}</span>`;
const empById = id => HRS.employees.find(e => e.id === id) || null;
const pill = sev => `<span class="pill ${SEV[sev][0]}">${SEV[sev][1]}</span>`;

async function hrLoad(force){
  if (HRS.loading || (HRS.loaded && !force)) return;
  HRS.loading = true;
  try {
    const j = await api('GET', '/api/hr');
    Object.assign(HRS, {access: j.access || {admin: true, kontroll: true, ansatte: true, kontrakt: true}, settings: j.settings, employees: j.employees || [], latest: j.latest, planday: !!j.planday, tripletex: !!j.tripletex, tripletexEnv: j.tripletexEnv, ai: !!j.ai, bankid: !!j.bankid, today: j.today, loaded: true, err: ''});
    HRS.mfa = '';
  } catch(e){
    // Appen er ikke ferdig lastet ennå (ReferenceError): prøv igjen ved neste visning i stedet for å vise en feil
    if (e instanceof ReferenceError){ HRS.loading = false; return; }
    if (e && e.mfa) HRS.mfa = e.mfa; else HRS.err = e.message || 'Kunne ikke hente Personal.'; HRS.loaded = !HRS.mfa;
  }
  finally { HRS.loading = false; if (typeof view !== 'undefined' && String(view).startsWith('hr') && typeof render === 'function') render(); }
}
/** Henter registeret og kontrollen på nytt (registerfunnene regnes ut på nytt på serveren) etter endringer i ansattkort */
async function hrRefresh(){
  try { const j = await api('GET', '/api/hr'); HRS.employees = j.employees || []; HRS.latest = j.latest; HRS.settings = j.settings; HRS.today = j.today; }
  catch(e){ /* tofaktor eller nettverk – vises ved neste lasting */ }
  if (String(view).startsWith('hr')) render();
}
/** Arbeidsavtale som ikke er i Restoq: «finnes et annet sted», «påminn senere» eller «varsle igjen» (én eller flere ansatte) */
async function contractStatus(ids, action, opts = {}){
  try { const j = await api('POST', '/api/hr/avtalestatus', {ids, action, ...opts}); (j.employees || []).forEach(upsertEmp); await hrRefresh(); return true; }
  catch(e){ toast(e.message || 'Kunne ikke lagre.'); return false; }
}
const plusDays = (n) => { const d = new Date(`${HRS.today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function elsewhereDialog(ids, names){
  modal(`<h3>Avtalen finnes et annet sted</h3><div class="small muted">${ids.length > 1 ? `Gjelder ${ids.length} ansatte. ` : ''}Restoq slutter å varsle om manglende arbeidsavtale for ${ids.length > 1 ? 'disse' : names[0] ? `<span translate="no">${esc(names[0])}</span>` : 'den ansatte'}. Loven krever fortsatt skriftlig avtale (aml. § 14-5) – bruk dette bare når avtalen faktisk er signert og lagret, for eksempel i Planday eller i en perm. Du kan slå på varselet igjen i ansattkortet.</div>
    <label class="f">Hvor ligger avtalen? (valgfritt)<input id="ewNote" maxlength="120" placeholder="For eksempel Planday eller personalperm"></label>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="ewOk">Ikke varsle igjen</button></div>`, m => {
    m.querySelector('#ewOk').onclick = async () => { const b = m.querySelector('#ewOk'); b.disabled = true; if (await contractStatus(ids, 'elsewhere', {note: m.querySelector('#ewNote').value})){ closeModal(); toast(ids.length > 1 ? `Markert for ${ids.length} ansatte.` : 'Markert. Restoq varsler ikke om denne avtalen igjen.'); } else b.disabled = false; };
  });
}
function remindDialog(ids){
  modal(`<h3>Påminn meg senere</h3><div class="small muted">Varselet om manglende arbeidsavtale skjules til datoen du velger, og kommer tilbake da hvis avtalen fortsatt ikke er registrert.</div>
    <div class="chips">${[[7, 'Om 1 uke'], [30, 'Om 1 måned'], [90, 'Om 3 måneder']].map(([n, t]) => `<button class="chip" data-rd="${n}">${t}</button>`).join('')}</div>
    <label class="f">Eller velg dato<input type="date" id="rdDate" min="${plusDays(1)}" value="${plusDays(30)}"></label>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="rdOk">Påminn meg</button></div>`, m => {
    m.querySelectorAll('[data-rd]').forEach(c => c.onclick = () => { m.querySelector('#rdDate').value = plusDays(+c.dataset.rd); m.querySelectorAll('[data-rd]').forEach(x => x.classList.toggle('on', x === c)); });
    m.querySelector('#rdOk').onclick = async () => { const until = m.querySelector('#rdDate').value; const b = m.querySelector('#rdOk'); b.disabled = true; if (await contractStatus(ids, 'remind', {until})){ closeModal(); toast(`Du blir påminnet ${D(until)}.`); } else b.disabled = false; };
  });
}
/** Ansatte der varselet om arbeidsavtale er skjult (lagret et annet sted eller utsatt) */
function hiddenContracts(){
  return HRS.employees.filter(e => e.status !== 'sluttet' && e.contract && !e.contract.signedAt && (e.contract.elsewhere || (e.contract.remindAt && e.contract.remindAt > HRS.today)));
}
function hiddenDialog(){
  const list = hiddenContracts();
  modal(`<h3>Skjulte varsler om arbeidsavtale</h3><div class="grid" style="gap:6px">${list.map(e => `<div class="row between" style="gap:8px;flex-wrap:wrap"><div>${nm(e.name)}<div class="small muted">${e.contract.elsewhere ? `<span>Finnes et annet sted</span>${e.contract.elsewhere.note ? `: <span translate="no">${esc(e.contract.elsewhere.note)}</span>` : ''}` : `<span>Påminnes</span> ${D(e.contract.remindAt)}`}</div></div><button class="btn sm" data-unhide="${esc(e.id)}">Varsle igjen</button></div>`).join('') || '<div class="small muted">Ingen.</div>'}</div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`, m => {
    m.querySelectorAll('[data-unhide]').forEach(b => b.onclick = async () => { b.disabled = true; if (await contractStatus([b.dataset.unhide], 'clear')){ closeModal(); if (hiddenContracts().length) hiddenDialog(); } else b.disabled = false; });
  });
}
/** Serveren krever tofaktor (oppsett eller ny bekreftelse): vis låsen i stedet for Personal */
window.onMfaNeeded = state => { HRS.mfa = state; HRS.loaded = false; if (String(view).startsWith('hr')) { closeModal(); render(); } };
function vMfaLock(){
  const v = $('#view');
  const done = () => { HRS.mfa = ''; HRS.loaded = false; hrLoad(true); };
  if (HRS.mfa === 'verify'){ v.innerHTML = '<div><h2>Personal</h2></div><div id="mfaBox" style="margin-top:12px"></div>'; window.mfaVerifyBox($('#mfaBox'), done); return; }
  v.innerHTML = `<div><h2>Personal</h2></div><div class="card grid" style="gap:10px;max-width:560px;margin-top:12px"><h3>Personal krever tofaktorinnlogging</h3>
    <div class="small muted">Ansattregisteret har lønn, kontonummer og sykefravær. Derfor må alle med tilgang til Kontroll, Ansatte eller Kontraktsautomat logge inn med passord (eller Google) og en kode fra en autentiseringsapp på telefonen.</div>
    <div class="small muted">Oppsettet tar et par minutter: du bekrefter med passordet ditt, skanner en QR-kode og lagrer reservekodene.</div>
    <div><button class="btn primary" id="mfaStart">Sett opp tofaktor</button></div>
    <div class="small muted">Logger du inn med Google og har ikke eget passord? <a href="/bytt-passord">Velg et passord</a> først.</div></div>`;
  $('#mfaStart').onclick = () => window.mfaSetupFlow(done);
}

/* ───────────────────────── felles ───────────────────────── */
const SUBTXT = {
  kontroll: 'Personal-agenten sjekker vaktplanen og ansattregisteret mot arbeidsmiljøloven og arbeidsgiverens plikter.',
  ansatte: 'Ansattregisteret: ansettelse, arbeidstid, lønn, arbeidsavtale, medarbeidersamtaler og sykefravær.',
  kontrakt: 'Velg en ansatt, så lager Restoq arbeidsavtalen fra ansattkortet etter minimumskravene i arbeidsmiljøloven § 14-6.',
};
const TOUR_KEY = 'restoq.hrTourSeen';
const tourSeen = check => { try { if (check) return localStorage.getItem(TOUR_KEY) === '1'; localStorage.setItem(TOUR_KEY, '1'); } catch(e){ return true; } return true; };
function head(sub){
  let h = `<div class="row between" style="gap:10px;flex-wrap:wrap"><div><h2>Personal</h2><div class="muted">${SUBTXT[sub]}</div></div>
    <div class="row" style="gap:6px">${sub === 'kontroll' && ACC('admin') ? '<button class="btn sm" id="hrSet" data-hrtour="settings">Innstillinger</button>' : ''}<button class="btn sm" id="hrTour">Vis meg rundt</button></div></div>`;
  if (!tourSeen(true)) h += `<div class="note info small"><div><b>Ny i Personal?</b> <span>Ta en kort omvisning, så viser vi hva du finner hvor.</span></div><div class="row" style="gap:6px"><button class="btn sm primary" id="hrTourGo">Vis meg rundt</button><button class="btn sm" id="hrTourNo">Nei takk</button></div></div>`;
  return h;
}
function bindHead(){
  const t = $('#hrTour'); if (t) t.onclick = hrTour;
  const g = $('#hrTourGo'); if (g) g.onclick = hrTour;
  const n = $('#hrTourNo'); if (n) n.onclick = () => { tourSeen(); render(); };
  const s = $('#hrSet'); if (s) s.onclick = openSettings;
}

function vHR(sub){
  if (HRS.mfa){ if (!HRS.loading) vMfaLock(); return; }
  if (!HRS.loaded){ hrLoad(); $('#view').innerHTML = HRS.err ? `<div class="note bad"><div>${esc(HRS.err)}</div></div>` : '<div class="empty">Henter Personal …</div>'; return; }
  if (HRS.err){ $('#view').innerHTML = head(sub) + `<div class="note bad"><div>${esc(HRS.err)}</div></div>`; bindHead(); return; }
  ensureStyle();
  if (sub === 'ansatte') vEmployees(); else if (sub === 'kontrakt') vContract(); else vCheck();
  bindHead();
}
window.vHR = vHR;

function ensureStyle(){
  if (document.getElementById('hrStyle')) return;
  const st = document.createElement('style'); st.id = 'hrStyle';
  st.textContent = `.hr-f{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}.hr-f .w2{grid-column:span 2}@media(max-width:560px){.hr-f .w2{grid-column:auto}}
  .hr-sec{border-top:1px solid var(--line);padding-top:12px;margin-top:4px}.hr-sec>h4{margin:0 0 8px;font-size:15px}
  .hr-find{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:4px;background:var(--surface);cursor:pointer}
  .hr-find.open{border-color:var(--ink)}.hr-find .t{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.hr-find .det{display:none}.hr-find.open .det{display:block}
  .hr-rule{font-size:12px;color:var(--muted);border:1px solid var(--line);border-radius:6px;padding:1px 6px;white-space:nowrap}
  .hr-tag{font-size:12px;border-radius:6px;padding:1px 6px;background:var(--amber-bg);color:var(--amber);white-space:nowrap}
  .hr-act{border-left:4px solid var(--line);padding:8px 12px;background:var(--surface);border-radius:8px;display:grid;gap:3px}.hr-act.høy{border-left-color:var(--red)}.hr-act.middels{border-left-color:var(--amber)}.hr-act.lav{border-left-color:var(--blue)}
  .hr-draft{white-space:pre-wrap;background:var(--surface2);border-radius:8px;padding:10px 12px;font-size:14px}
  .hr-arr{border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:8px;background:var(--surface)}
  .hr-chk{display:flex;gap:8px;align-items:flex-start;font-size:14px;font-weight:500;color:var(--ink)}.hr-chk input{margin-top:3px;width:auto;min-height:0}
  .hr-prev{border:1px solid var(--line);border-radius:12px;max-height:75vh;overflow:auto;background:#f3f2ef}
  .hr-val li{margin:2px 0}a.btn.hr-a{text-decoration:none}a.btn.hr-a:not(.primary){color:var(--ink)}`;
  document.head.appendChild(st);
}

/* ───────────────────────── KONTROLL ───────────────────────── */
function codeName(run, who){
  if (!who || who === 'virksomheten') return 'Virksomheten';
  const key = run.ai && run.ai.codes ? run.ai.codes[who] : null;
  const f = run.findings.find(x => x.emp === key);
  return f ? f.name : who;
}
function vCheck(){
  const r = HRS.latest; const s = HRS.settings;
  const F = r ? r.findings : [];
  const cnt = k => F.filter(f => f.severity === k).length;
  const plannedB = F.filter(f => f.severity === 'brudd' && f.planned).length;
  let h = head('kontroll');
  h += `<div class="card grid" style="gap:10px" data-hrtour="run"><div class="row between" style="gap:10px;flex-wrap:wrap"><h3>Personal-agent</h3>${r ? `<span class="small muted"><span>Sist kjørt</span> ${DT(r.at)} <span>av</span> ${nm(r.by)} · <span>vakter</span> ${D(r.from)}–${D(r.to)}</span>` : ''}</div>
    <div class="small">Restoq sjekker vaktplanen${HRS.planday ? ' fra Planday' : ''} og ansattregisteret mot arbeidsmiljøloven: hviletid, overtid, samlet arbeidstid, søn- og helgedager, arbeidstakere under 18 år, oppfølging av sykmeldte, arbeidsavtaler, prøvetid og midlertidige ansettelser – i tillegg til medarbeidersamtaler som intern rutine. Planlagte vakter fram i tid sjekkes også, så du kan rette vaktplanen før det skjer.</div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
      <label class="f" style="width:auto">Vakter bakover<select id="hrWb">${[2, 4, 8, 13, 26].map(n => `<option value="${n}" ${HRS.weeksBack === n ? 'selected' : ''}>${n} uker</option>`).join('')}</select></label>
      <label class="f" style="width:auto">Planlagte vakter fram<select id="hrWa">${[0, 1, 2, 4].map(n => `<option value="${n}" ${HRS.weeksAhead === n ? 'selected' : ''}>${n ? n + ' uker' : 'ingen'}</option>`).join('')}</select></label>
      <button class="btn primary" id="hrRun" ${HRS.running ? 'disabled' : ''}>${HRS.running ? 'Kjører kontrollen …' : 'Kjør kontroll'}</button></div>
    <div class="small muted">${s.weeklyMail ? 'Kontrollen kjøres også automatisk hver mandag, og administratorene og brukere med tilgang til Kontroll får e-post med antall brudd og frister.' : 'Ukentlig e-post er slått av (Innstillinger).'}</div></div>`;
  if (!HRS.planday) h += `<div class="note warn"><div><span>Planday er ikke koblet til, så arbeidstiden kontrolleres ikke – bare ansattregisteret.</span> <a href="#oppsett">Koble til Planday</a></div></div>`;
  if (!r){
    h += `<div class="card"><div class="empty">Ingen kontroll er kjørt ennå. Trykk «Kjør kontroll».${HRS.employees.length ? '' : ' Legg gjerne inn de ansatte under Ansatte først – fødselsdato, avtaler og sykefravær gir en mer presis kontroll.'}</div></div>`;
  } else {
    h += `<div class="grid g4" data-hrtour="tiles">
      <button class="tile red" data-hrf="brudd"><span class="lbl">Brudd</span><span class="big">${cnt('brudd')}</span><span class="small muted">lovkrav som ikke er oppfylt</span></button>
      <button class="tile amber" data-hrf="frist"><span class="lbl">Frister</span><span class="big">${cnt('frist')}</span><span class="small muted">innen ${s.leadDays} dager</span></button>
      <button class="tile blue" data-hrf="varsel"><span class="lbl">Varsler</span><span class="big">${cnt('varsel')}</span><span class="small muted">bør følges opp</span></button>
      <div class="tile ${plannedB ? 'red' : 'green'}"><span class="lbl">I planlagte vakter</span><span class="big">${plannedB}</span><span class="small muted">${plannedB ? 'brudd som kan rettes i vaktplanen nå' : 'ingen brudd fram i tid'}</span></div></div>`;
    if (HRS.planday && r.registerAt && r.registerAt !== String(r.at).slice(0, 10)) h += `<div class="small muted"><span>Funn fra ansattregisteret (avtaler, sykefravær, prøvetid osv.) er oppdatert i dag. Arbeidstiden er fra kontrollen</span> ${DT(r.at)} – <span>kjør kontrollen på nytt for oppdaterte vakter.</span></div>`;
    if (HRS.planday) h += `<div class="small muted">${nf0.format(r.stats.shifts)} <span>vakter</span> · ${nf0.format(r.stats.hours)} <span>timer</span> · ${nf0.format(r.stats.employees)} <span>ansatte med vakter</span>${r.stats.unmatched ? ` · ${nf0.format(r.stats.unmatched)} <span>ikke i registeret</span>` : ''}</div>`;
    for (const n of r.notes || []) if (HRS.planday || !/^Planday er ikke koblet til/.test(n)) h += `<div class="note warn"><div>${esc(n)}</div></div>`;
    h += aiCard(r);
    h += findingsCard(r);
  }
  h += `<div class="card grid" style="gap:8px" data-hrtour="ask"><h3>Spør om arbeidsmiljøloven</h3><div class="small muted">For eksempel «Kan en deltidsansatt jobbe to doble vakter på rad?» eller «Hva må stå i en innkalling til dialogmøte?». Navn fra registeret sendes ikke til Claude. <b>Ikke skriv navn, diagnoser eller andre helseopplysninger i spørsmålet</b> – teksten sendes til Anthropic (Claude) for å lage svaret.</div>
    <textarea id="hrQ" rows="2" placeholder="Skriv spørsmålet ditt …">${esc(HRS.ask.q)}</textarea><div class="row"><button class="btn" id="hrAsk" ${HRS.ai && !HRS.ask.busy ? '' : 'disabled'}>${HRS.ask.busy ? 'Tenker …' : 'Spør'}</button>${HRS.ai ? '' : '<span class="small muted">AI er ikke satt opp.</span>'}</div>
    ${HRS.ask.a ? `<div class="note info"><div style="white-space:pre-wrap" translate="no">${esc(HRS.ask.a)}</div></div><div class="small muted">Svaret er veiledning, ikke juridisk rådgivning. Avklar tvilstilfeller med Arbeidstilsynets svartjeneste eller advokat.</div>` : ''}</div>`;
  h += `<details class="card" data-hrtour="scope"><summary><b>Hva kontrollen dekker – og ikke</b></summary><div class="small grid" style="gap:6px;margin-top:8px">
    <div><b>Arbeidstid (fra vaktplanen):</b> <span>13 timer per 24 timer og 48 timer per uke (aml. § 10-6 (8)), overtid 10/25/200 timer (§ 10-6 (4), eller 20/50/300 timer etter avtale med tillitsvalgte, § 10-6 (5)), 11 timer daglig og 35 timer ukentlig arbeidsfri (§ 10-8), fri følgende søn- og helgedag (§ 10-8 (4) – arbeid fra kl. 18 dagen før til kl. 22 regnes med, § 10-10), og arbeidstakere under 18 år (kap. 11).</span></div>
    <div><b>Plikter (fra registeret):</b> <span>oppfølgingsplan innen 4 uker og dialogmøte 1 innen 7 uker ved sykefravær (§ 4-6), skriftlig arbeidsavtale innen 7 dager (§ 14-5), prøvetid (§ 15-6), midlertidig ansettelse (§ 14-9), deltid (§ 14-4 a), verneombud, HMS-opplæring, yrkesskadeforsikring og tjenestepensjon. Medarbeidersamtale er en intern rutine – den er ikke lovpålagt.</span></div>
    <div><b>Ikke kontrollert:</b> <span>faktisk stemplet tid (bare planlagte vakter), om pausene faktisk tas, tariffavtalens egne regler, dispensasjoner fra Arbeidstilsynet, og hviletid for ungdom under 18 år. Vaktene regnes fra start til slutt, inkludert pauser.</span></div></div></details>`;
  $('#view').innerHTML = h;
  $('#hrWb').onchange = e => { HRS.weeksBack = +e.target.value; };
  $('#hrWa').onchange = e => { HRS.weeksAhead = +e.target.value; };
  $('#hrRun').onclick = runCheck;
  document.querySelectorAll('[data-hrf]').forEach(b => b.onclick = () => { HRS.filter = b.dataset.hrf; render(); setTimeout(() => { const el = document.querySelector('[data-hrtour="funn"]'); if (el) el.scrollIntoView({behavior: 'smooth'}); }, 50); });
  document.querySelectorAll('[data-hrfil]').forEach(b => b.onclick = () => { HRS.filter = b.dataset.hrfil; render(); });
  const ks = $('#hrKind'); if (ks) ks.onchange = e => { HRS.kind = e.target.value; render(); };
  document.querySelectorAll('.hr-find').forEach(el => el.onclick = e => { if (e.target.closest('button,a')) return; HRS.open[el.dataset.id] = !HRS.open[el.dataset.id]; el.classList.toggle('open'); });
  document.querySelectorAll('[data-openemp]').forEach(b => b.onclick = () => openEmployee(b.dataset.openemp));
  document.querySelectorAll('[data-sunday]').forEach(b => b.onclick = () => sundayDialog(b.dataset.sunday));
  document.querySelectorAll('[data-celse]').forEach(b => b.onclick = () => elsewhereDialog([b.dataset.celse], [(empById(b.dataset.celse) || {}).name]));
  document.querySelectorAll('[data-clater]').forEach(b => b.onclick = () => remindDialog([b.dataset.clater]));
  const missIds = () => HRS.latest.findings.filter(f => (HRS.filter === 'alle' || f.severity === HRS.filter) && (!HRS.kind || f.kind === HRS.kind)).filter(isMissingContract).map(f => f.emp);
  const me = $('#hrMissElse'); if (me) me.onclick = () => elsewhereDialog(missIds(), []);
  const ml = $('#hrMissLater'); if (ml) ml.onclick = () => remindDialog(missIds());
  const hh = $('#hrHidden'); if (hh) hh.onclick = ev => { ev.preventDefault(); hiddenDialog(); };
  document.querySelectorAll('[data-addpd]').forEach(b => b.onclick = () => openEmployee(null, {name: b.dataset.name, plandayId: +b.dataset.addpd}));
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { const t = b.closest('.hr-arr').querySelector('.hr-draft').textContent; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Kopiert.'), () => toast('Kunne ikke kopiere.')); });
  const ag = $('#hrAgent'); if (ag) ag.onclick = runAgent;
  const q = $('#hrQ'); q.oninput = () => { HRS.ask.q = q.value; };
  $('#hrAsk').onclick = ask;
}
function aiCard(r){
  const a = r.ai;
  if (!a) return `<div class="card grid" style="gap:8px" data-hrtour="ai"><div class="row between" style="gap:10px;flex-wrap:wrap"><div><h3>Handlingsplan</h3><div class="small muted">Claude går gjennom funnene, prioriterer hva som må gjøres først, foreslår endringer i vaktplanen og skriver utkast til innkallinger og varsler. Navn og funn om sykefravær sendes ikke – oppfølging av sykmeldte ser du i funnlisten.</div></div>
    <button class="btn primary" id="hrAgent" ${HRS.ai && !HRS.agentBusy && r.findings.length ? '' : 'disabled'}>${HRS.agentBusy ? 'Lager handlingsplan …' : 'Lag handlingsplan med AI'}</button></div>${HRS.ai ? '' : '<div class="small muted">AI er ikke satt opp (ANTHROPIC_API_KEY).</div>'}</div>`;
  const nameOf = w => codeName(r, w);
  const fill = (t, w) => String(t).replace(/\[navn\]/gi, w && w !== 'virksomheten' ? nameOf(w) : '[navn]');
  return `<div class="card grid" style="gap:10px" data-hrtour="ai"><div class="row between" style="gap:10px;flex-wrap:wrap"><h3>Handlingsplan</h3><div class="row" style="gap:8px"><span class="small muted">${DT(a.at)}</span><button class="btn sm" id="hrAgent" ${HRS.agentBusy ? 'disabled' : ''}>${HRS.agentBusy ? 'Lager …' : 'Lag på nytt'}</button></div></div>
    ${r.aiStale ? '<div class="note warn small"><div>Funnene har endret seg siden planen ble laget (for eksempel registrert avtale eller oppfølging). Lag planen på nytt for å få den oppdatert.</div></div>' : ''}
    <div translate="no">${esc(a.summary)}</div>${r.findings.some(f => f.kind === 'sykefravaer') ? '<div class="small muted">Oppfølging av sykmeldte er ikke sendt til AI og er derfor ikke med i planen – se funnlisten.</div>' : ''}
    <div class="grid" style="gap:8px">${(a.actions || []).map(x => `<div class="hr-act ${esc(x.priority)}"><div class="row between" style="gap:8px;flex-wrap:wrap"><b translate="no">${esc(x.title)}</b><span class="small muted">${nm(nameOf(x.who))}${x.due ? ` · <span>frist</span> ${D(x.due)}` : ''}</span></div><div class="small" translate="no">${esc(x.detail)}</div></div>`).join('') || '<div class="small muted">Ingen tiltak.</div>'}</div>
    ${(a.drafts || []).length ? `<h4 style="margin:6px 0 0">Utkast</h4>${a.drafts.map(dr => `<div class="hr-arr"><div class="row between" style="gap:8px;flex-wrap:wrap"><b translate="no">${esc(dr.title)}</b><div class="row" style="gap:6px"><span class="small muted">${esc({ansatt: 'Til ansatt', sykmelder: 'Til sykmelder', NAV: 'Til NAV', internt: 'Internt'}[dr.to] || '')}</span><button class="btn sm" data-copy>Kopier</button></div></div><div class="hr-draft" translate="no">${esc(fill(dr.text, dr.who))}</div></div>`).join('')}` : ''}
    ${(a.caveats || []).length ? `<div class="small muted" translate="no">${a.caveats.map(esc).join(' ')}</div>` : ''}</div>`;
}
/** To søn-/helgedager på rad uten søndagsavtale (aml. § 10-8 (4)) – kan løses med skriftlig avtale for framtiden */
const isSundayPair = f => f.kind === 'arbeidstid' && f.rule === 'aml. § 10-8 (4)' && /etter hverandre/.test(f.title) && f.emp && empById(f.emp) && !((empById(f.emp).agreements || {}).sunday);
const isMissingContract = f => f.kind === 'kontrakt' && /\|avtale$/.test(f.id) && f.emp && empById(f.emp);
function findingsCard(r){
  const all = r.findings;
  const list = all.filter(f => (HRS.filter === 'alle' || f.severity === HRS.filter) && (!HRS.kind || f.kind === HRS.kind));
  const kinds = [...new Set(all.map(f => f.kind))];
  const missing = list.filter(isMissingContract);
  const hidden = hiddenContracts().length;
  const canEdit = ACC('kontroll') || ACC('ansatte') || ACC('kontrakt');
  return `<div class="card grid" style="gap:10px" data-hrtour="funn"><div class="row between" style="gap:10px;flex-wrap:wrap"><h3>Funn</h3>
    <div class="row" style="gap:8px;flex-wrap:wrap"><div class="chips">${[['alle', 'Alle'], ['brudd', 'Brudd'], ['frist', 'Frister'], ['varsel', 'Varsler'], ['info', 'Info']].map(([k, t]) => `<button class="chip ${HRS.filter === k ? 'on' : ''}" data-hrfil="${k}">${t}</button>`).join('')}</div>
    <select id="hrKind" style="width:auto"><option value="">Alle temaer</option>${kinds.map(k => `<option value="${k}" ${HRS.kind === k ? 'selected' : ''}>${KIND[k] || k}</option>`).join('')}</select></div></div>
    ${canEdit && missing.length > 1 ? `<div class="note info small"><div><span>${missing.length} ansatte mangler registrert arbeidsavtale i Restoq. Har dere avtalene et annet sted (for eksempel i Planday eller i en perm)?</span></div><div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" id="hrMissElse">Alle finnes et annet sted …</button><button class="btn sm" id="hrMissLater">Påminn meg senere …</button></div></div>` : ''}
    ${hidden ? `<div class="small muted"><span>${hidden} ${hidden === 1 ? 'varsel' : 'varsler'} om arbeidsavtale er skjult (finnes et annet sted eller utsatt).</span> <a href="#" class="hr-a" id="hrHidden">Vis</a></div>` : ''}
    ${list.length ? list.map(f => `<div class="hr-find${HRS.open[f.id] ? ' open' : ''}" data-id="${esc(f.id)}"><div class="t">${pill(f.severity)}${f.name ? `<b>${nm(f.name)}</b>` : ''}<span>${esc(f.title)}</span>${f.planned ? '<span class="hr-tag">planlagt vakt</span>' : ''}<span class="hr-rule notranslate" translate="no">${esc(f.rule)}</span></div>
      <div class="small muted"><span>${esc(KIND[f.kind] || '')}</span>${f.due ? ` · <span>frist</span> ${D(f.due)}` : f.date ? ` · ${D(f.date)}` : ''}</div>
      <div class="det small"><div style="margin:4px 0 6px">${esc(f.detail)}</div>${f.emp && empById(f.emp) ? `<button class="btn sm" data-openemp="${esc(f.emp)}">Åpne ansatt</button>${canEdit && isSundayPair(f) ? ` <button class="btn sm" data-sunday="${esc(f.emp)}">${(empById(f.emp).agreements || {}).sundayDraftAt ? 'Søndagsavtale: last opp signert …' : 'Lag søndagsavtale …'}</button>` : ''}${canEdit && isMissingContract(f) ? ` <button class="btn sm" data-celse="${esc(f.emp)}">Avtalen finnes et annet sted …</button> <button class="btn sm" data-clater="${esc(f.emp)}">Påminn meg senere …</button>` : ''}` : f.emp && f.emp.startsWith('pd:') ? `<button class="btn sm" data-addpd="${esc(f.emp.slice(3))}" data-name="${esc(f.name)}">Legg til i registeret</button>` : ''}${f.kind === 'arbeidstid' && f.planned ? ' <a class="btn sm hr-a" href="#staff">Åpne vaktplanen</a>' : ''}</div></div>`).join('') : '<div class="empty">Ingen funn med dette filteret.</div>'}</div>`;
}
async function runCheck(){
  HRS.running = true; render();
  try { const j = await api('POST', '/api/hr/check', {weeksBack: HRS.weeksBack, weeksAhead: HRS.weeksAhead}); HRS.latest = j.run; HRS.filter = 'alle'; HRS.open = {}; toast(`Kontrollen er ferdig: ${j.run.findings.length} funn.`); }
  catch(e){ toast(e.message || 'Kontrollen feilet.'); }
  finally { HRS.running = false; render(); }
}
async function runAgent(){
  if (!HRS.latest) return;
  HRS.agentBusy = true; render();
  try { const j = await api('POST', '/api/hr/agent', {runId: HRS.latest.id}); HRS.latest = j.run; }
  catch(e){ toast(e.message || 'Agenten feilet.'); }
  finally { HRS.agentBusy = false; render(); }
}
async function ask(){
  const q = (HRS.ask.q || '').trim(); if (q.length < 4) return toast('Skriv et spørsmål.');
  HRS.ask.busy = true; render();
  try { const j = await api('POST', '/api/hr/ask', {question: q}); HRS.ask.a = j.answer; }
  catch(e){ toast(e.message || 'Fikk ikke svar.'); }
  finally { HRS.ask.busy = false; render(); }
}

/* ───────────────────────── ANSATTE ───────────────────────── */
function nextDue(id){
  const r = HRS.latest; if (!r) return null;
  const f = r.findings.filter(x => x.emp === id && (x.severity === 'brudd' || x.severity === 'frist'));
  return f.sort((a, b) => (a.severity === 'brudd' ? 0 : 1) - (b.severity === 'brudd' ? 0 : 1) || String(a.due || '').localeCompare(String(b.due || '')))[0] || null;
}
function contractPill(e){
  if (e.contract && e.contract.signedAt) return `<span class="pill p-ok">Signert</span> <span class="small muted">${D(e.contract.signedAt)}</span>`;
  if (e.contract && e.contract.elsewhere) return `<span class="pill p-ok">Annet sted</span>${e.contract.elsewhere.note ? ` <span class="small muted" translate="no">${esc(e.contract.elsewhere.note)}</span>` : ''}`;
  if (e.contract && e.contract.generatedAt) return '<span class="pill p-snart">Laget, ikke signert</span>';
  if (e.contract && e.contract.remindAt && e.contract.remindAt > HRS.today) return `<span class="pill p-tell">Mangler</span> <span class="small muted"><span>påminnes</span> ${D(e.contract.remindAt)}</span>`;
  return '<span class="pill p-bestill">Mangler</span>';
}
function vEmployees(){
  const q = HRS.q.toLowerCase();
  const list = HRS.employees.filter(e => (HRS.showGone || e.status !== 'sluttet') && (!q || `${e.name} ${e.position || ''} ${e.department || ''}`.toLowerCase().includes(q)));
  const onLeave = e => (e.sick || []).some(l => l.from <= HRS.today && (!l.to || l.to >= HRS.today));
  let h = head('ansatte');
  h += `<div class="card grid" style="gap:10px" data-hrtour="emps"><div class="row between" style="gap:10px;flex-wrap:wrap">
    <div class="row" style="gap:8px;flex-wrap:wrap"><input type="search" id="hrSearch" placeholder="Søk etter navn eller stilling" value="${esc(HRS.q)}" style="width:260px"><label class="hr-chk"><input type="checkbox" id="hrGone" ${HRS.showGone ? 'checked' : ''}> Vis sluttede</label></div>
    <div class="row" style="gap:8px">${HRS.planday ? '<button class="btn" id="hrImport" data-hrtour="import">Hent nye fra Planday</button><button class="btn" id="hrPdAll" data-hrtour="pdall">Oppdater ansattkort fra Planday</button>' : ''}<button class="btn primary" id="hrNew">+ Ny ansatt</button></div></div>
    ${list.length ? `<div class="tblwrap"><table><thead><tr><th>Navn</th><th>Ansatt</th><th class="n">Stilling</th><th>Arbeidsavtale</th><th>Neste frist</th></tr></thead><tbody>${list.map(e => { const nd = nextDue(e.id); return `<tr class="click" data-emp="${esc(e.id)}"><td><div class="iname">${nm(e.name)}</div><div class="isub">${nm(e.position || '')}${e.status === 'sluttet' ? ' · <span>sluttet</span>' : ''}${onLeave(e) ? ' · <span class="hr-tag">fravær</span>' : ''}</div></td>
      <td>${e.startDate ? D(e.startDate) : '–'}${e.endDate ? ` – ${D(e.endDate)}` : ''}<div class="isub">${e.employment === 'midlertidig' ? 'Midlertidig' : 'Fast'}</div></td>
      <td class="n">${e.percent ? nf0.format(e.percent) + ' %' : '–'}<div class="isub">${e.hoursWeek ? `${String(e.hoursWeek).replace('.', ',')} t/uke` : ''}</div></td>
      <td>${contractPill(e)}</td><td>${nd ? `${pill(nd.severity)} <span class="small">${esc(nd.title)}</span>` : '<span class="small muted">–</span>'}</td></tr>`; }).join('')}</tbody></table></div>`
      : `<div class="empty">${HRS.employees.length ? 'Ingen treff.' : 'Ingen ansatte i registeret ennå.'}${HRS.planday && !HRS.employees.length ? ' Start med «Hent fra Planday».' : ''}</div>`}
    <div class="small muted">Registeret er bare synlig for brukere med tilgang til Personal (Kontroll, Ansatte eller Kontraktsautomat). Ikke registrer diagnoser eller helseopplysninger – for sykefravær holder det med datoer, grad og oppfølging.</div></div>`;
  $('#view').innerHTML = h;
  const s = $('#hrSearch'); s.oninput = () => { HRS.q = s.value; render(); };
  $('#hrGone').onchange = e => { HRS.showGone = e.target.checked; render(); };
  $('#hrNew').onclick = () => openEmployee(null);
  const im = $('#hrImport'); if (im) im.onclick = importPlanday;
  const pa = $('#hrPdAll'); if (pa) pa.onclick = bulkPlanday;
  document.querySelectorAll('[data-emp]').forEach(r => r.onclick = () => openEmployee(r.dataset.emp));
}

async function importPlanday(){
  let people;
  try { people = (await api('GET', '/api/hr/planday')).people || []; } catch(e){ return toast(e.message || 'Kunne ikke hente fra Planday.'); }
  const linked = new Set(HRS.employees.map(e => e.plandayId).filter(Boolean));
  const names = new Set(HRS.employees.map(e => e.name.toLowerCase()));
  const fresh = people.filter(p => !linked.has(p.id) && !names.has(String(p.name).toLowerCase()));
  modal(`<h3>Hent ansatte fra Planday</h3><div class="small muted">Ansatte med vakter de siste åtte ukene som ikke er i registeret. Navn, e-post, mobil, adresse, fødselsdato, startdato, stilling, arbeidstimer og timelønn hentes fra Planday og lagres i ansattkortet. Ansettelsesform og avtalevilkår fyller du inn selv.</div>
    ${fresh.length ? `<div class="grid" style="gap:4px;max-height:50vh;overflow:auto">${fresh.map(p => `<label class="hr-chk"><input type="checkbox" data-pd="${p.id}" data-name="${esc(p.name)}" checked> ${nm(p.name)} <span class="small muted">${esc(p.group || '')} · ${p.shifts} <span>vakter</span></span></label>`).join('')}</div>` : '<div class="empty">Alle ansatte i Planday er allerede i registeret.</div>'}
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button>${fresh.length ? '<button class="btn primary" id="pdGo">Legg til valgte</button>' : ''}</div>`, m => {
    const go = m.querySelector('#pdGo'); if (!go) return;
    go.onclick = async () => {
      const sel = [...m.querySelectorAll('[data-pd]:checked')].map(c => ({name: c.dataset.name, plandayId: +c.dataset.pd}));
      if (!sel.length) return closeModal();
      go.disabled = true;
      try { const j = await api('POST', '/api/hr/employees', {import: sel}); HRS.employees.push(...j.employees); closeModal(); toast(`${j.employees.length} ansatte lagt til.`); render(); }
      catch(e){ toast(e.message || 'Kunne ikke lagre.'); go.disabled = false; }
    };
  });
}

/** «Oppdater ansattkort fra Planday»: sammenligner alle ansattkort koblet til Planday med Planday, og lagrer valgte opplysninger i Restoq.
 *  Tomme felt i Restoq er krysset av; der begge har en verdi som er ulik, velger brukeren. Ingenting endres i Planday. */
const PD_FIELDS = [['name', 'Navn'], ['email', 'E-post'], ['phone', 'Mobil'], ['address', 'Adresse'], ['birthDate', 'Fødselsdato'], ['startDate', 'Startdato'], ['position', 'Stilling'], ['percent', 'Stillingsprosent'], ['hoursWeek', 'Timer per uke'], ['pay', 'Lønn']];
const empVal = (e, k) => k === 'pay' ? (e.pay ? {payType: e.payType || 'time', pay: e.pay} : '') : e[k];
async function bulkPlanday(){
  modal('<div class="empty">Henter fra Planday …</div>');
  let j; try { j = await api('GET', '/api/hr/pull/alle'); } catch(e){ closeModal(); return toast(e.message || 'Kunne ikke hente fra Planday.'); }
  const rows = []; const errs = [];
  for (const x of j.employees || []){
    const e = empById(x.id); if (!e) continue;
    if (x.error){ errs.push(`${e.name}: ${x.error}`); continue; }
    for (const [k, label] of PD_FIELDS){
      const pv = x.values && x.values[k]; if (!pv) continue;
      const cv = empVal(e, k);
      if (pullNorm(k, pv) === pullNorm(k, cv)) continue;
      rows.push({id: e.id, name: e.name, k, label, cur: cv || '', pv, on: !pullNorm(k, cv)});
    }
  }
  const nLinked = (j.employees || []).length;
  const draw = () => modal(`<h3>Oppdater ansattkort fra Planday</h3>
    <div class="small muted">${nLinked} <span>ansatte er koblet til Planday.</span> ${rows.length ? '<span>Kryss av for opplysningene som skal lagres i ansattkortet. Tomme felt i Restoq er krysset av; der begge har en verdi som er ulik, velger du selv.</span>' : ''} <b>Ingenting endres i Planday.</b></div>
    ${errs.length ? `<div class="note warn small"><div>${errs.map(esc).join('<br>')}</div></div>` : ''}
    ${rows.length ? `<div class="tblwrap" style="max-height:55vh;overflow:auto"><table><thead><tr><th></th><th>Ansatt</th><th>Felt</th><th>Restoq nå</th><th>Planday</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr><td><input type="checkbox" data-bi="${i}" ${r.on ? 'checked' : ''} aria-label="Bruk"></td><td translate="no">${esc(r.name)}</td><td class="small">${esc(r.label)}${r.cur ? ' <span class="hr-tag">ulik</span>' : ''}</td><td translate="no">${esc(pullShow(r.k, r.cur) || '–')}</td><td translate="no">${esc(pullShow(r.k, r.pv))}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${nLinked ? 'Ansattkortene stemmer med Planday.' : 'Ingen ansatte er koblet til Planday ennå. Bruk «Hent nye fra Planday» eller fyll inn Planday-ansatt-ID i ansattkortet.'}</div>`}
    <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Lukk</button>${rows.length ? '<button class="btn primary" id="bpGo">Lagre valgte i ansattkortene</button>' : ''}</div>`, m => {
      m.querySelectorAll('[data-bi]').forEach(c => c.onchange = () => { rows[+c.dataset.bi].on = c.checked; });
      const go = m.querySelector('#bpGo'); if (!go) return;
      go.onclick = async () => {
        const by = {}; rows.filter(r => r.on).forEach(r => { const o = (by[r.id] = by[r.id] || {}); if (r.k === 'pay'){ o.payType = r.pv.payType; o.pay = r.pv.pay; } else o[r.k] = r.pv; });
        const ids = Object.keys(by); if (!ids.length) return toast('Ingenting er valgt.');
        go.disabled = true; let n = 0;
        for (const id of ids){
          try { const r = await api('POST', '/api/hr/employees', {employee: {...empById(id), ...by[id], id}}); upsertEmp(r.employee); n++; }
          catch(e){ toast(`${empById(id).name}: ${e.message || 'kunne ikke lagre'}`); }
        }
        closeModal(); toast(`${n} ansattkort oppdatert fra Planday.`); render();
      };
    });
  draw();
}

/* Felles skjemafelt: data-k="sti" (punktum for nivåer), data-t="num|bool|date" */
const val = (e, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), e);
const inp = (e, k, label, o = {}) => {
  const v = val(e, k); const cls = o.w2 ? ' class="f w2"' : ' class="f"';
  if (o.area) return `<label${cls}>${label}<textarea data-k="${k}" rows="${o.rows || 3}" placeholder="${esc(o.ph || '')}">${esc(v || '')}</textarea>${o.help ? `<span class="small muted" style="font-weight:400">${o.help}</span>` : ''}</label>`;
  if (o.sel) return `<label${cls}>${label}<select data-k="${k}"${o.t ? ` data-t="${o.t}"` : ''}>${o.sel.map(([a, b]) => `<option value="${esc(a)}" ${String(v ?? o.def ?? '') === String(a) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>${o.help ? `<span class="small muted" style="font-weight:400">${o.help}</span>` : ''}</label>`;
  if (o.t === 'bool') return `<label class="hr-chk${o.w2 ? ' w2' : ''}"><input type="checkbox" data-k="${k}" data-t="bool" ${v ? 'checked' : ''}> <span>${label}</span></label>`;
  const type = o.t === 'date' ? 'date' : 'text';
  const im = o.t === 'num' ? 'decimal' : o.type === 'email' ? 'email' : o.type === 'tel' ? 'tel' : '';
  return `<label${cls}>${label}<input${o.noTr ? ' translate="no"' : ''} type="${type}" data-k="${k}"${o.t ? ` data-t="${o.t}"` : ''}${im ? ` inputmode="${im}"` : ''}${o.type === 'email' ? ' autocomplete="off"' : ''} value="${esc(v ?? '')}" placeholder="${esc(o.ph || '')}">${o.help ? `<span class="small muted" style="font-weight:400">${o.help}</span>` : ''}</label>`;
};
function collect(root, base){
  const out = JSON.parse(JSON.stringify(base || {}));
  root.querySelectorAll('[data-k]').forEach(el => {
    const path = el.dataset.k.split('.'); let o = out;
    for (let i = 0; i < path.length - 1; i++){ o[path[i]] = o[path[i]] && typeof o[path[i]] === 'object' ? o[path[i]] : {}; o = o[path[i]]; }
    const t = el.dataset.t; const last = path[path.length - 1];
    o[last] = t === 'bool' ? el.checked : t === 'num' ? (el.value.trim() === '' ? '' : Number(el.value.replace(',', '.'))) : el.value;
  });
  return out;
}
const SET = () => HRS.settings || {employer: {}, org: {}};
function contractFields(e){
  const s = SET();
  const tmp = e.employment === 'midlertidig';
  return `<div class="hr-sec"><h4>Arbeidstaker</h4><div class="hr-f">${inp(e, 'name', 'Navn')}${inp(e, 'birthDate', 'Fødselsdato', {t: 'date'})}${inp(e, 'address', 'Adresse', {w2: true})}${inp(e, 'email', 'E-post', {type: 'email'})}${inp(e, 'phone', 'Telefon', {type: 'tel'})}
    ${inp(e, 'bankAccount', 'Kontonummer (lønn)', {type: 'tel', noTr: true, ph: e.bankAccountLast4 ? `···· ·· ·${e.bankAccountLast4} (lagret)` : '1234 56 78903', help: `Lagres kryptert – bare de fire siste sifrene vises. Står i arbeidsavtalen.${e.bankAccountLast4 ? ' Skriv nytt nummer for å endre. <a href="#" data-bankclear>Fjern kontonummeret</a>' : ''}`})}</div></div>
  <div class="hr-sec"><h4>Stilling og arbeidssted</h4><div class="hr-f">${inp(e, 'position', 'Stilling / tittel', {ph: 'f.eks. Kokk'})}${inp(e, 'department', 'Avdeling', {ph: 'f.eks. Kjøkken'})}${inp(e, 'manager', 'Nærmeste leder')}${inp(e, 'workplace', 'Arbeidssted', {ph: s.employer.workplace || s.employer.address || '', noTr: true})}
    ${inp(e, 'description', 'Beskrivelse av arbeidet', {area: true, w2: true, ph: 'Hovedoppgaver og ansvar'})}</div>${HRS.ai ? '<button class="btn sm" data-describe>Foreslå beskrivelse med AI</button>' : ''}</div>
  <div class="hr-sec"><h4>Ansettelse</h4><div class="hr-f">${inp(e, 'employment', 'Ansettelsesform', {sel: [['fast', 'Fast'], ['midlertidig', 'Midlertidig']], def: 'fast'})}${inp(e, 'startDate', 'Startdato', {t: 'date'})}${inp(e, 'endDate', tmp ? 'Sluttdato (forventet)' : 'Sluttdato', {t: 'date'})}
    ${tmp ? inp(e, 'tempGround', 'Grunnlag (aml. § 14-9 (2))', {sel: [['', 'Velg …'], ...Object.entries(GROUND)]}) + inp(e, 'tempReason', 'Bakgrunn / forventet varighet', {w2: true, ph: 'f.eks. vikar for X i foreldrepermisjon'}) : ''}
    ${inp(e, 'probationMonths', 'Prøvetid', {sel: [0, 1, 2, 3, 4, 5, 6].map(n => [String(n), n ? `${n} mnd` : 'Ingen']), def: '6', t: 'num'})}${inp(e, 'noticeMonths', 'Oppsigelsestid etter prøvetid', {sel: [1, 2, 3].map(n => [String(n), `${n} mnd`]), def: '1', t: 'num'})}
    ${inp(e, 'probationExtend', 'Prøvetiden kan forlenges ved fravær (aml. § 15-6 (4))', {t: 'bool', w2: true})}</div></div>
  <div class="hr-sec"><h4>Arbeidstid</h4><div class="hr-f">${inp(e, 'percent', e.variableHours ? 'Garantert stillingsprosent' : 'Stillingsprosent', {t: 'num', ph: '100'})}${inp(e, 'hoursWeek', 'Timer per uke', {t: 'num', ph: s.contract && e.percent ? String(Math.round(e.percent * (s.contract.fullTime || 37.5)) / 100).replace('.', ',') : '37,5', help: 'Tomt = regnes ut fra stillingsprosenten.'})}
    ${inp(e, 'variableHours', 'Variabel arbeidstid (vakter etter behov) – avtalen får garantert minimum, referansetimer og varslingsfrist (aml. § 14-6 (1) j og m)', {t: 'bool', w2: true})}
    ${inp(e, 'workPattern', 'Lengde og plassering av arbeidstiden', {area: true, w2: true, rows: 2, ph: 'Tomt = vakter etter arbeidsplan (turnus) som gjøres kjent i god tid, også kveld, natt og helg', help: 'Står i avtalens punkt 8.'})}
    ${inp(e, 'breaks', 'Pauser', {area: true, w2: true, rows: 2, ph: 'Tomt = pauser etter aml. § 10-9 (minst én pause over 5,5 timer, til sammen 30 min ved 8 timer)'})}
    ${inp(e, 'agreements.sunday', 'Skriftlig avtale om søn- og helgedager (fri i snitt annenhver over 26 uker, aml. § 10-8 (4))', {t: 'bool', w2: true})}
    ${e.agreements && e.agreements.sunday ? inp(e, 'agreements.sundayFrom', 'Søndagsavtalen er signert (gjelder fra)', {t: 'date', help: 'Tomt = avtalen gjaldt allerede i hele perioden som kontrolleres.'}) : ''}
    ${e.id ? `<div class="w2" data-sundaybox>${sundayDocs(e)}</div>` : ''}
    ${inp(e, 'agreements.averaging', 'Skriftlig avtale om gjennomsnittsberegning av arbeidstiden (aml. § 10-5 (1))', {t: 'bool', w2: true})}</div></div>
  <div class="hr-sec"><h4>Lønn</h4><div class="hr-f">${inp(e, 'payType', 'Lønnsform', {sel: [['time', 'Timelønn'], ['maaned', 'Månedslønn']], def: 'time'})}${inp(e, 'pay', e.payType === 'maaned' ? 'Månedslønn (kr)' : 'Timelønn (kr)', {t: 'num'})}${HRS.tripletex ? inp(e, 'occupationCode', 'Yrkeskode (a-meldingen)', {ph: '7 siffer, f.eks. 5120101', help: 'Brukes når den ansatte sendes til Tripletex.'}) : ''}
    ${inp(e, 'supplements', 'Tillegg og andre godtgjøringer', {area: true, w2: true, rows: 2, ph: 'f.eks. kveldstillegg kr 25 per time etter kl. 21, helgetillegg …'})}</div></div>
  <div class="hr-sec"><h4>Ferie, pensjon og annet</h4><div class="hr-f">${inp(e, 'holidayPayPct', 'Feriepenger (%)', {t: 'num', ph: '10,2'})}${inp(e, 'vacation', 'Ferie', {ph: '25 virkedager etter ferieloven'})}${inp(e, 'pension', 'Tjenestepensjon (selskap)', {ph: s.org.pensionScheme || '', noTr: true})}${inp(e, 'insurance', 'Yrkesskadeforsikring (selskap)', {ph: s.org.injuryInsurance || '', noTr: true})}
    ${inp(e, 'tariff', 'Tariffavtale', {w2: true, ph: s.tariffBound ? s.tariffName : '', noTr: true})}${inp(e, 'training', 'Opplæring / kompetanseutvikling', {area: true, w2: true, rows: 2, ph: 'Tomt = nødvendig opplæring i oppgaver, rutiner, hygiene og HMS'})}</div></div>`;
}
const blankEmp = extra => ({status: 'aktiv', employment: 'fast', probationMonths: 3, noticeMonths: 3, probationExtend: true, holidayPayPct: 10.2, payType: 'time', agreements: {}, sick: [], appraisals: [], ...(extra || {})});

function sickRow(l, i){
  return `<div class="hr-arr" data-arr="sick" data-i="${i}"><div class="hr-f">
    <label class="f">Fra<input type="date" data-f="from" value="${esc(l.from || '')}"></label><label class="f">Til (tomt = pågår)<input type="date" data-f="to" value="${esc(l.to || '')}"></label>
    <label class="f">Grad (%)<input type="text" inputmode="numeric" data-f="grade" value="${esc(l.grade ?? 100)}"></label>
    <label class="f">Type<select data-f="kind"><option value="sykmelding" ${l.kind !== 'egenmelding' ? 'selected' : ''}>Sykmelding</option><option value="egenmelding" ${l.kind === 'egenmelding' ? 'selected' : ''}>Egenmelding</option></select></label>
    <label class="f">Oppfølgingsplan laget<input type="date" data-f="planAt" value="${esc(l.planAt || '')}"></label><label class="f">Plan sendt sykmelder<input type="date" data-f="planSentAt" value="${esc(l.planSentAt || '')}"></label>
    <label class="f">Dialogmøte 1<input type="date" data-f="dialog1At" value="${esc(l.dialog1At || '')}"></label><label class="f">Plan sendt NAV<input type="date" data-f="planNavAt" value="${esc(l.planNavAt || '')}"></label>
    <label class="f">Dialogmøte 2 (NAV)<input type="date" data-f="dialog2At" value="${esc(l.dialog2At || '')}"></label>
    <label class="hr-chk"><input type="checkbox" data-f="planNotNeeded" ${l.planNotNeeded ? 'checked' : ''}> Oppfølgingsplan åpenbart unødvendig</label>
    <label class="hr-chk"><input type="checkbox" data-f="dialog1NotNeeded" ${l.dialog1NotNeeded ? 'checked' : ''}> Dialogmøte 1 åpenbart unødvendig</label>
    <label class="f w2">Notat (ikke diagnose)<input type="text" data-f="note" value="${esc(l.note || '')}"></label></div>
    <div class="row" style="justify-content:flex-end"><button class="btn sm" data-del="sick" data-i="${i}">Fjern</button></div><input type="hidden" data-f="id" value="${esc(l.id || '')}"></div>`;
}
function apprRow(a, i){
  return `<div class="row" data-arr="appraisals" data-i="${i}" style="gap:8px;align-items:flex-end"><label class="f" style="width:170px">Dato<input type="date" data-f="date" value="${esc(a.date || '')}"></label><label class="f" style="flex:1">Notat<input type="text" data-f="note" value="${esc(a.note || '')}"></label><button class="btn sm" data-del="appraisals" data-i="${i}">Fjern</button><input type="hidden" data-f="id" value="${esc(a.id || '')}"></div>`;
}
function collectArr(root, name){
  return [...root.querySelectorAll(`[data-arr="${name}"]`)].map(row => {
    const o = {}; row.querySelectorAll('[data-f]').forEach(el => { o[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; });
    if (o.grade !== undefined) o.grade = Number(String(o.grade).replace(',', '.')) || 100;
    return o;
  });
}

function openEmployee(id, extra, draft){
  if (!ACC('ansatte') && !ACC('kontrakt')) return toast('Du har ikke tilgang til Ansatte. Kundens administrator gir tilgang under Innstillinger → Brukere.');
  const prev = id ? empById(id) : null;
  let e = draft ? draft : prev ? JSON.parse(JSON.stringify(prev)) : blankEmp(extra);
  if (e.contract && e.contract.elsewhere && typeof e.contract.elsewhere === 'object' && e.contract.elsewhereNote == null) e.contract.elsewhereNote = e.contract.elsewhere.note || '';
  const draw = () => drawer(`<div class="row between"><h3>${prev ? nm(prev.name) : 'Ny ansatt'}</h3><button class="btn sm" data-close>Lukk</button></div>
    ${HRS.planday || HRS.tripletex ? `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap" data-hrtour="epull"><button class="btn sm" id="ePull">Hent fra ${HRS.planday && HRS.tripletex ? 'Planday / Tripletex' : HRS.planday ? 'Planday' : 'Tripletex'} …</button><span class="small muted">Du velger hva som skal brukes der opplysningene er ulike.</span></div>` : ''}
    <div class="hr-f">${inp(e, 'status', 'Status', {sel: [['aktiv', 'Aktiv'], ['sluttet', 'Sluttet']], def: 'aktiv'})}${HRS.planday ? inp(e, 'plandayId', 'Planday-ansatt-ID', {t: 'num', help: 'Kobler vaktene til den ansatte. Tomt = kobles på navn.'}) : ''}</div>
    ${contractFields(e)}
    <div class="hr-sec"><h4>Arbeidsavtale</h4><div class="hr-f">${inp(e, 'contract.signedAt', 'Signert dato', {t: 'date'})}<div class="small muted" style="align-self:center">${e.contract && e.contract.generatedAt ? `<span>Laget i Restoq</span> ${D(e.contract.generatedAt)}` : '<span>Ikke laget i Restoq</span>'}</div></div>
      ${e.contract && e.contract.signedAt ? '' : `<div class="hr-f" style="margin-top:6px">${inp(e, 'contract.elsewhere', 'Avtalen finnes et annet sted – ikke varsle om den', {t: 'bool', w2: true})}${e.contract && e.contract.elsewhere ? inp(e, 'contract.elsewhereNote', 'Hvor ligger den?', {ph: 'For eksempel Planday eller personalperm', w2: true}) : inp(e, 'contract.remindAt', 'Påminn meg om manglende avtale fra', {t: 'date', help: 'Tomt = varsle nå.'})}</div>`}${prev ? signingsBlock(prev, 'kontrakt') + docsBlock(prev) : ''}${prev && ACC('kontrakt') ? '<button class="btn sm" id="eContract">Lag arbeidsavtale</button>' : ''}</div>
    ${prev && (HRS.planday || HRS.tripletex) ? `<div class="hr-sec" data-hrtour="esync"><h4>${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'}</h4><div class="small">${syncStatus(e)}</div><button class="btn sm" id="eSync" style="margin-top:6px">Oppdater i ${HRS.tripletex ? 'Planday / Tripletex' : 'Planday'} …</button><div class="small muted" style="margin-top:4px">Du ser hva som sendes og bekrefter med passord før noe endres.</div></div>` : ''}
    <div class="hr-sec"><h4>Medarbeidersamtaler</h4><div class="small muted" style="margin-bottom:6px">Intern rutine, ikke lovpålagt.</div><div class="grid" style="gap:6px">${(e.appraisals || []).map(apprRow).join('')}</div><button class="btn sm" data-add="appraisals" style="margin-top:6px">+ Registrer samtale</button></div>
    <div class="hr-sec"><h4>Sykefravær og oppfølging</h4><div class="small muted" style="margin-bottom:6px">Registrer bare datoer, grad og oppfølging – ikke diagnose eller andre helseopplysninger. Restoq varsler om oppfølgingsplan (4 uker), dialogmøte 1 (7 uker) og dialogmøte 2 (26 uker).</div><div class="grid" style="gap:8px">${(e.sick || []).map(sickRow).join('')}</div><button class="btn sm" data-add="sick" style="margin-top:6px">+ Registrer fravær</button></div>
    <div class="row between" style="margin-top:8px">${prev && ACC('ansatte') ? '<button class="btn" id="eDel">Slett fra registeret</button>' : '<span></span>'}<div class="row" style="gap:8px"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="eSave">Lagre</button></div></div>`, d => {
      const grab = () => { const x = collect(d, e); x.sick = collectArr(d, 'sick'); x.appraisals = collectArr(d, 'appraisals'); return x; };
      d.querySelectorAll('[data-k="employment"],[data-k="payType"],[data-k="contract.elsewhere"],[data-k="contract.signedAt"],[data-k="agreements.sunday"]').forEach(el => el.onchange = () => { e = grab(); draw(); });
      d.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { e = grab(); const k = b.dataset.add; e[k] = [...(e[k] || []), k === 'sick' ? {from: HRS.today, grade: 100, kind: 'sykmelding'} : {date: HRS.today}]; draw(); });
      d.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { e = grab(); e[b.dataset.del].splice(+b.dataset.i, 1); draw(); });
      bindDescribe(d, () => grab(), x => { e = x; draw(); });
      const bc = d.querySelector('[data-bankclear]'); if (bc) bc.onclick = ev => { ev.preventDefault(); confirmBox('Fjerne kontonummeret?', 'Kontonummeret slettes fra ansattkortet når du lagrer.', 'Fjern', () => { e = grab(); e.bankAccountClear = true; e.bankAccountLast4 = null; e.bankAccount = ''; draw(); }); };
      d.querySelector('#eSave').onclick = async () => {
        const btn = d.querySelector('#eSave');
        const g = grab();
        if (g.bankAccount && typeof kontoOk === 'function' && !kontoOk(g.bankAccount)) return toast('Kontonummeret er ikke gyldig – sjekk at alle 11 sifrene stemmer.');
        btn.disabled = true;
        try { const j = await api('POST', '/api/hr/employees', {employee: {...g, id: prev ? prev.id : undefined}}); upsertEmp(j.employee); closeLayer(); toast('Lagret.'); if (view === 'hrkontrakt'){ HRS.kSel = j.employee.id; HRS.kCheck = null; HRS.kPrevKey = ''; } render(); if (view === 'hrkontrakt') checkContract(); hrRefresh(); offerSync(j.employee); }
        catch(err){ toast(err.message || 'Kunne ikke lagre.'); btn.disabled = false; }
      };
      const sy = d.querySelector('#eSync'); if (sy) sy.onclick = () => { closeLayer(); openSync(prev.id); };
      const pl = d.querySelector('#ePull'); if (pl) pl.onclick = () => { const x = grab(); closeLayer(); pullDialog(x, async y => {
        // Valgte opplysninger lagres rett i ansattkortet i Restoq (ingenting endres i Planday)
        if (!(y.name || '').trim()){ toast('Navn mangler.'); return openEmployee(prev ? prev.id : null, extra, y); }
        try { const j = await api('POST', '/api/hr/employees', {employee: {...y, id: prev ? prev.id : undefined}}); upsertEmp(j.employee); toast('Ansattkortet er oppdatert fra Planday.'); render(); openEmployee(j.employee.id); }
        catch(err){ toast(err.message || 'Kunne ikke lagre.'); openEmployee(prev ? prev.id : null, extra, y); }
      }, () => openEmployee(prev ? prev.id : null, extra, x)); };
      if (prev) bindDocs(d, prev, emp => { closeLayer(); openEmployee(emp.id); });
      if (prev) bindSignings(d, emp => { closeLayer(); openEmployee(emp.id); });
      const sb = d.querySelector('[data-sundaybox] [data-sundaymake]'); if (sb) sb.onclick = () => { closeLayer(); sundayDialog(prev.id); };
      const c = d.querySelector('#eContract'); if (c) c.onclick = () => { HRS.kSel = prev.id; HRS.kDraft = null; closeLayer(); go('hrkontrakt'); };
      const del = d.querySelector('#eDel'); if (del) del.onclick = () => confirmBox('Slette fra registeret?', 'Alt om den ansatte slettes for godt i Restoq, også sykefravær, samtaler og lagrede arbeidsavtaler. Den ansatte slettes ikke i Planday eller Tripletex. Vanligvis er det bedre å sette status «Sluttet».', 'Slett', async () => {
        try { await withPassword(pw => api('DELETE', `/api/hr/employees/${encodeURIComponent(prev.id)}`, {password: pw}), {sign: true}); HRS.employees = HRS.employees.filter(x => x.id !== prev.id); closeLayer(); toast('Slettet.'); render(); }
        catch(err){ if (err && err.message) toast(err.message); }
      });
    });
  draw();
}
/* ─────────────── ARBEIDSAVTALER LAGRET PÅ DEN ANSATTE ─────────────── */
const kb = n => n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} kB`;
function docsBlock(emp){
  const docs = (emp.documents || []).filter(x => x.kind === 'avtale' || x.kind === 'signert');
  return `<div class="grid" style="gap:4px;margin:6px 0" data-docs><div class="small" style="font-weight:600">Lagrede arbeidsavtaler</div>
    ${docs.length ? docs.map(x => `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><span class="hr-tag">${x.kind === 'signert' ? 'Signert' : 'Laget i Restoq'}</span><a class="hr-a" href="/api/hr/documents/${encodeURIComponent(emp.id)}?file=${encodeURIComponent(x.id)}" translate="no">${esc(x.name)}</a><span class="small muted">${D(x.at.slice(0, 10))} · ${kb(x.size)}</span>${ACC('ansatte') ? `<button class="btn sm" data-docdel="${esc(x.id)}">Fjern</button>` : ''}</div>`).join('') : '<div class="small muted">Ingen lagret ennå. Avtaler fra kontraktsautomaten lagres her, og du kan laste opp den signerte avtalen.</div>'}
    <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px"><label class="btn sm" style="cursor:pointer">Last opp signert avtale …<input type="file" data-docup accept="application/pdf,image/png,image/jpeg,.docx" hidden></label><label class="small" style="display:flex;gap:6px;align-items:center">Signert dato<input type="date" data-docdate value="${esc((emp.contract && emp.contract.signedAt) || HRS.today)}" style="width:auto"></label></div></div>`;
}
function bindDocs(root, emp, after){
  const up = root.querySelector('[data-docup]');
  if (up) up.onchange = async () => {
    const f = up.files && up.files[0]; if (!f) return;
    const fd = new FormData(); fd.append('file', f); const dt = root.querySelector('[data-docdate]'); if (dt && dt.value) fd.append('signedAt', dt.value);
    try {
      const r = await fetch(`/api/hr/documents/${encodeURIComponent(emp.id)}`, {method: 'POST', body: fd, credentials: 'same-origin'});
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Kunne ikke laste opp.');
      upsertEmp(j.employee); toast('Den signerte avtalen er lagret på den ansatte.'); after(j.employee); hrRefresh();
    } catch(e){ toast(e.message || 'Kunne ikke laste opp.'); up.value = ''; }
  };
  root.querySelectorAll('[data-docdel]').forEach(b => b.onclick = () => confirmBox('Fjerne avtalen fra Restoq?', 'Filen slettes i Restoq. Ingenting endres i Planday eller Tripletex.', 'Fjern', async () => {
    try { const j = await api('DELETE', `/api/hr/documents/${encodeURIComponent(emp.id)}?file=${encodeURIComponent(b.dataset.docdel)}`); upsertEmp(j.employee); toast('Fjernet.'); after(j.employee); hrRefresh(); }
    catch(e){ toast(e.message || 'Kunne ikke fjerne.'); }
  }));
}
/* ─────────────── SIGNERING MED BANKID (Idura) ─────────────── */
const SIGNST = {open: ['p-snart', 'Venter på signatur'], signed: ['p-ok', 'Signert med BankID'], cancelled: ['p-behov', 'Trukket tilbake'], expired: ['p-tell', 'Utløpt'], rejected: ['p-bestill', 'Avvist'], error: ['p-bestill', 'Feil']};
/** Åpne og nylige signeringer for ett dokument (kontrakt eller søndagsavtale) */
function signingsBlock(emp, doc){
  const list = (emp.signings || []).filter(x => x.doc === doc).slice(0, 3);
  if (!list.length) return '';
  return `<div class="grid" style="gap:6px;margin:6px 0" data-signings="${esc(emp.id)}">${list.map(sg => `<div class="hr-arr"><div class="row between" style="gap:8px;flex-wrap:wrap"><span><span class="pill ${SIGNST[sg.status][0]}">${SIGNST[sg.status][1]}</span> <span class="small muted"><span>sendt</span> ${D(sg.createdAt.slice(0, 10))}${sg.signedAt ? ` · <span>signert</span> ${D(sg.signedAt)}` : sg.status === 'open' ? ` · <span>utløper</span> ${D(sg.expiresAt.slice(0, 10))}` : ''}</span></span>
    ${sg.status === 'open' ? `<span class="row" style="gap:6px"><button class="btn sm" data-sgrefresh="${esc(emp.id)}">Oppdater status</button><button class="btn sm" data-sgcancel="${esc(sg.id)}" data-emp="${esc(emp.id)}">Trekk tilbake</button></span>` : ''}</div>
    <div class="grid" style="gap:4px;margin-top:6px">${sg.signers.map(x => `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><span class="small" style="min-width:110px">${x.role === 'arbeidsgiver' ? 'Arbeidsgiver' : 'Arbeidstaker'}</span><span translate="no" class="small">${esc(x.name)}</span>${x.status === 'SIGNED' ? '<span class="pill p-ok">Signert</span>' : x.status === 'REJECTED' ? '<span class="pill p-bestill">Avvist</span>' : sg.status === 'open' ? '<span class="pill p-tell">Venter</span>' : ''}
      ${sg.status === 'open' && x.status !== 'SIGNED' && x.href ? (x.role === 'arbeidsgiver' ? `<a class="btn sm primary hr-a" href="${esc(x.href)}" target="_blank" rel="noopener">Signer nå med BankID</a>` : `<button class="btn sm" data-sgcopy="${esc(x.href)}">Kopier lenke</button>${x.mailedAt ? `<span class="small muted"><span>lenke sendt på e-post</span> ${D(x.mailedAt.slice(0, 10))}</span>` : `<span class="small muted">${x.email ? 'E-posten kunne ikke sendes – send lenken selv.' : 'Mangler e-post – send lenken selv.'}</span>`}`) : ''}</div>`).join('')}</div>
    ${sg.signedDocId ? `<div class="small" style="margin-top:4px"><a class="hr-a" href="/api/hr/documents/${encodeURIComponent(emp.id)}?file=${encodeURIComponent(sg.signedDocId)}">Last ned signert PDF</a></div>` : ''}</div>`).join('')}</div>`;
}
function bindSignings(root, after){
  root.querySelectorAll('[data-sgcopy]').forEach(b => b.onclick = () => (navigator.clipboard ? navigator.clipboard.writeText(b.dataset.sgcopy) : Promise.reject()).then(() => toast('Lenken er kopiert. Den er personlig – send den bare til arbeidstakeren.'), () => toast('Kunne ikke kopiere.')));
  root.querySelectorAll('[data-sgrefresh]').forEach(b => b.onclick = async () => { b.disabled = true; try { const j = await api('GET', `/api/hr/signering?emp=${encodeURIComponent(b.dataset.sgrefresh)}`); upsertEmp(j.employee); after(j.employee); hrRefresh(); } catch(e){ toast(e.message || 'Kunne ikke hente status.'); b.disabled = false; } });
  root.querySelectorAll('[data-sgcancel]').forEach(b => b.onclick = () => confirmBox('Trekke tilbake signeringen?', 'Lenkene slutter å virke, og dokumentet må sendes på nytt hvis det skal signeres.', 'Trekk tilbake', async () => {
    try { const j = await api('DELETE', `/api/hr/signering?emp=${encodeURIComponent(b.dataset.emp)}&id=${encodeURIComponent(b.dataset.sgcancel)}`); upsertEmp(j.employee); toast('Trukket tilbake.'); after(j.employee); }
    catch(e){ toast(e.message || 'Kunne ikke trekke tilbake.'); }
  }));
}
/** Send til signering: begge parter signerer med BankID. Arbeidstakeren får lenken på e-post. */
async function sendToSign(empId, doc, extra, done){
  const emp = empById(empId); if (!emp) return;
  if (!HRS.bankid) return toast('Signering med BankID er ikke satt opp ennå. Restoq-admin må legge inn Idura-nøklene.');
  const go = async () => {
    try { const j = await api('POST', '/api/hr/signering', {emp: empId, doc, ...(extra || {})}); upsertEmp(j.employee); toast(emp.email ? 'Sendt til signering. Arbeidstakeren har fått lenken på e-post – signer selv med «Signer nå med BankID».' : 'Sendt til signering. Kopier lenken til arbeidstakeren og signer selv med «Signer nå med BankID».'); hrRefresh(); done && done(j.employee); }
    catch(e){ toast(e.message || 'Kunne ikke sende til signering.'); }
  };
  confirmBox('Sende til signering med BankID?', `Restoq lager en PDF av ${doc === 'kontrakt' ? 'arbeidsavtalen' : 'søndagsavtalen'} og sender den til signering. ${emp.email ? `Arbeidstakeren (${emp.email}) får en personlig lenke på e-post.` : 'Arbeidstakeren har ingen e-post i ansattkortet, så du må sende lenken selv.'}${emp.birthDate ? ' BankID må stemme med fødselsdatoen i ansattkortet.' : ' Legg gjerne inn fødselsdato i ansattkortet først, så kontrollerer BankID at riktig person signerer.'} Du signerer selv som arbeidsgiver. Når begge har signert, lagres den signerte PDF-en på den ansatte. Hver signatur koster litt hos Idura.`, 'Send til signering', go);
}
window.hrSendToSign = sendToSign;

/* ─────────────── AVTALE OM SØNDAGSARBEID (aml. § 10-8 (4)) ─────────────── */
const docLink = (emp, x) => `<a class="hr-a" href="/api/hr/documents/${encodeURIComponent(emp.id)}?file=${encodeURIComponent(x.id)}" translate="no">${esc(x.name)}</a>`;
function sundayDocs(emp){
  const docs = (emp.documents || []).filter(x => x.kind === 'sondag' || x.kind === 'sondag-signert');
  const ag = emp.agreements || {};
  return `<div class="grid" style="gap:4px;margin:2px 0 4px"><div class="small" style="font-weight:600">Avtale om søndagsarbeid</div>
    ${ag.sunday ? `<div class="small"><span class="pill p-ok">Signert</span> ${ag.sundayFrom ? `<span>gjelder fra</span> ${D(ag.sundayFrom)}` : ''}</div>` : ag.sundayDraftAt ? `<div class="small"><span class="pill p-snart">Laget, ikke signert</span> ${D(ag.sundayDraftAt)}</div>` : ''}
    ${signingsBlock(emp, 'sondag')}
    ${docs.map(x => `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><span class="hr-tag">${x.kind === 'sondag-signert' ? 'Signert' : 'Laget i Restoq'}</span>${docLink(emp, x)}<span class="small muted">${D(x.at.slice(0, 10))}</span></div>`).join('')}
    <div><button class="btn sm" data-sundaymake>${ag.sunday ? 'Avtale om søndagsarbeid …' : ag.sundayDraftAt ? 'Last opp signert søndagsavtale …' : 'Lag avtale om søndagsarbeid …'}</button></div></div>`;
}
/** Lag avtalen (Word, lagres på den ansatte) og last opp den signerte. Avtalen gjelder først fra signert dato. */
function sundayDialog(id){
  const emp = empById(id); if (!emp) return;
  const ag = emp.agreements || {};
  const draft = (emp.documents || []).find(x => x.kind === 'sondag');
  modal(`<h3>Avtale om søndagsarbeid – <span translate="no">${esc(emp.name)}</span></h3>
    <div class="small muted">Hovedregelen er fri følgende søn- og helgedag etter arbeid på søndag (aml. § 10-8 (4)). Med skriftlig avtale med den enkelte kan arbeidstakeren jobbe inntil tre søndager på rad, så lenge det i snitt blir fri annenhver søn- og helgedag over 26 uker og fridøgnet minst hver fjerde uke faller på en søn- eller helgedag. Avtalen må være frivillig, og den gjelder først fra den er signert – den gjør ikke tidligere brudd lovlige.</div>
    <div class="hr-sec"><h4>1. Lag avtalen</h4>
      <label class="f">Begrunnelse (punkt 2)<textarea id="sdReason" rows="3">${esc('Avtalen inngås etter ønske og initiativ fra arbeidstaker, og partene er enige om at ordningen er forsvarlig og ivaretar arbeidstakers behov for hvile og fritid.')}</textarea><span class="small muted" style="font-weight:400">Skriv det som faktisk er grunnen.</span></label>
      <label class="hr-chk"><input type="checkbox" id="sdAllm" checked> <span>Ta med lønns- og arbeidsvilkår etter allmenngjøringsforskriften for overnatting, servering og catering</span></label>
      <div class="small muted">Fødselsnummer/D-nummer fylles inn for hånd – Restoq lagrer det ikke.${emp.address ? '' : ' Adressen mangler i ansattkortet og blir en tom linje.'}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="sdMake">Lag og lagre avtalen (Word)</button>${draft ? `<span class="small muted"><span>Sist laget</span> ${D(draft.at.slice(0, 10))}: ${docLink(emp, draft)}</span>` : ''}</div></div>
    <div class="hr-sec"><h4>2. Signer</h4>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><button class="btn primary" id="sdSign" ${(emp.signings || []).some(x => x.doc === 'sondag' && x.status === 'open') ? 'disabled' : ''}>Send til signering med BankID …</button><span class="small muted">${HRS.bankid ? 'Begge signerer digitalt – avtalen registreres automatisk når begge har signert.' : 'Signering med BankID er ikke satt opp ennå – skriv ut og last opp den signerte under.'}</span></div>
      ${signingsBlock(emp, 'sondag')}
      <div class="small muted" style="margin:10px 0 6px"><b>Signert på papir?</b> Last opp avtalen og velg signert dato. Restoq registrerer da søndagsavtalen i ansattkortet fra den datoen, og kontrollen bruker reglene for avtalen fra da.</div>
      <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><label class="btn sm" style="cursor:pointer">Velg signert avtale …<input type="file" id="sdFile" accept="application/pdf,image/png,image/jpeg,.docx" hidden></label><label class="small" style="display:flex;gap:6px;align-items:center">Signert dato<input type="date" id="sdDate" value="${esc(ag.sundayFrom || HRS.today)}" max="${esc(HRS.today)}" style="width:auto"></label></div></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`, m => {
    m.querySelector('#sdMake').onclick = async () => {
      const b = m.querySelector('#sdMake'); b.disabled = true; b.textContent = 'Lager …';
      try {
        const j = await api('POST', `/api/hr/sondagsavtale/${encodeURIComponent(id)}`, {reason: m.querySelector('#sdReason').value, allmenngjort: m.querySelector('#sdAllm').checked});
        upsertEmp(j.employee);
        const a = document.createElement('a'); a.href = `/api/hr/documents/${encodeURIComponent(id)}?file=${encodeURIComponent(j.doc.id)}`; a.download = j.doc.name; document.body.appendChild(a); a.click(); a.remove();
        toast('Avtalen er lastet ned og lagret på den ansatte.'); b.textContent = 'Lagd – lag på nytt'; b.disabled = false;
      } catch(e){ toast(e.message || 'Kunne ikke lage avtalen.'); b.disabled = false; b.textContent = 'Lag og lagre avtalen (Word)'; }
    };
    m.querySelector('#sdSign').onclick = () => { closeModal(); sendToSign(id, 'sondag', {reason: m.querySelector('#sdReason').value, allmenngjort: m.querySelector('#sdAllm').checked}, () => sundayDialog(id)); };
    bindSignings(m, () => { closeModal(); sundayDialog(id); });
    m.querySelector('#sdFile').onchange = async ev => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const dt = m.querySelector('#sdDate').value; if (!dt){ ev.target.value = ''; return toast('Fyll inn datoen avtalen ble signert.'); }
      const fd = new FormData(); fd.append('file', f); fd.append('signedAt', dt); fd.append('type', 'sondag');
      try {
        const r = await fetch(`/api/hr/documents/${encodeURIComponent(id)}`, {method: 'POST', body: fd, credentials: 'same-origin'});
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Kunne ikke laste opp.');
        upsertEmp(j.employee); closeModal(); toast(`Søndagsavtalen er registrert fra ${D(dt)}.`); hrRefresh();
      } catch(e){ toast(e.message || 'Kunne ikke laste opp.'); ev.target.value = ''; }
    };
  });
}
window.hrSundayDialog = sundayDialog;
function upsertEmp(emp){ const i = HRS.employees.findIndex(x => x.id === emp.id); if (i >= 0) HRS.employees[i] = emp; else HRS.employees.push(emp); HRS.employees.sort((a, b) => a.status === b.status ? a.name.localeCompare(b.name, 'nb') : a.status === 'aktiv' ? -1 : 1); }
function bindDescribe(root, grab, done){
  const b = root.querySelector('[data-describe]'); if (!b) return;
  b.onclick = async () => {
    const x = grab(); if (!x.position) return toast('Fyll inn stilling først.');
    b.disabled = true; b.textContent = 'Skriver …';
    try { const j = await api('POST', '/api/hr/describe', {position: x.position, place: SET().employer.name, lang: HRS.kLang === 'en' ? 'en' : 'nb'}); x.description = j.text; done(x); }
    catch(e){ toast(e.message || 'Fikk ikke forslag.'); b.disabled = false; b.textContent = 'Foreslå beskrivelse med AI'; }
  };
}

/* ───────────────────────── KONTRAKTSAUTOMAT ───────────────────────── */
/** Samme kontroll som på serveren (lib/hr/contract.ts validate), for å vise mangler mens skjemaet fylles ut */
function localCheck(e){
  const s = SET(); const errs = [];
  if (!s.employer.name || !s.employer.orgnr) errs.push('Arbeidsgivers navn og org.nr. mangler (Personal → Kontroll → Innstillinger).');
  if (!(e.name || '').trim()) errs.push('Navn på arbeidstaker mangler.');
  if (!(e.position || '').trim()) errs.push('Stilling mangler.');
  if (!e.startDate) errs.push('Startdato mangler.');
  if (!(Number(e.hoursWeek) > 0) && !(Number(e.percent) > 0)) errs.push('Stillingsprosent eller timer per uke mangler.');
  if (!(Number(e.pay) > 0)) errs.push('Lønn mangler.');
  if (!(e.workplace || s.employer.workplace || s.employer.address)) errs.push('Arbeidssted mangler.');
  if (e.employment === 'midlertidig'){ if (!e.tempGround) errs.push('Velg grunnlag for midlertidig ansettelse.'); if (!e.endDate && !(e.tempReason || '').trim()) errs.push('Fyll inn sluttdato eller forventet varighet.'); }
  return errs;
}
/** Kontraktsautomaten henter alle opplysninger fra ansattkortet (Personal → Ansatte). Endringer gjøres i ansattkortet,
 *  også «Hent fra Planday». Avtalen lagres på den ansatte når den lages (Word), og den signerte kan lastes opp. */
function contractSummary(e){
  const s = SET(); const v = x => x == null || x === '' ? '<span class="muted">–</span>' : `<span translate="no">${esc(String(x))}</span>`;
  const n = x => String(x).replace('.', ',');
  const pct = Number(e.percent) || 0, hrs = Number(e.hoursWeek) || 0;
  const rows = [
    ['Navn', v(e.name)], ['Fødselsdato', v(e.birthDate ? D(e.birthDate) : '')], ['Adresse', v(e.address)], ['E-post', v(e.email)], ['Mobil', v(e.phone)], ['Kontonummer', e.bankAccountLast4 ? `<span translate="no">···· ·· ·${esc(e.bankAccountLast4)}</span>` : v('')],
    ['Stilling', v(e.position)], ['Arbeidssted', v(e.workplace || s.employer.workplace || s.employer.address)],
    ['Ansettelse', e.employment === 'midlertidig' ? `<span>Midlertidig</span> ${v([e.startDate ? D(e.startDate) : '', e.endDate ? D(e.endDate) : ''].filter(Boolean).join(' – '))}${e.tempGround ? ` · <span>grunnlag</span> § 14-9 (2) ${esc(e.tempGround)}` : ''}` : `<span>Fast</span> ${e.startDate ? `<span>fra</span> ${v(D(e.startDate))}` : v('')}`],
    ['Arbeidstid', `${pct ? `${n(pct)} %` : ''}${pct && hrs ? ' · ' : ''}${hrs ? `${n(hrs)} <span>t/uke</span>` : ''}${!pct && !hrs ? v('') : ''}${e.variableHours ? ' · <span>variabel (garantert minimum)</span>' : ''}`],
    ['Lønn', e.pay ? `kr ${Number(e.pay).toLocaleString('nb-NO')} ${e.payType === 'maaned' ? '<span>per måned</span>' : '<span>per time</span>'}` : v('')],
    ['Prøvetid', Number(e.probationMonths) ? `${e.probationMonths} <span>mnd.</span>` : '<span>Ingen</span>'],
    ['Oppsigelsestid', e.employment === 'midlertidig' ? `${(s.contract && s.contract.tempNoticeDays) || 14} <span>dager</span>` : `${e.noticeMonths || 1} <span>mnd.</span>`],
  ];
  return `<div class="tblwrap"><table><tbody>${rows.map(([k, x]) => `<tr><td class="small muted" style="width:34%">${esc(k)}</td><td>${x}</td></tr>`).join('')}</tbody></table></div>`;
}
function vContract(){
  const s = SET();
  const act = HRS.employees.filter(e => e.status !== 'sluttet');
  if (HRS.kSel && !empById(HRS.kSel)) HRS.kSel = '';
  const e = HRS.kSel ? empById(HRS.kSel) : null;
  const errs = e ? localCheck(e) : [];
  const srv = HRS.kCheck || {errors: [], warnings: []};
  let h = head('kontrakt');
  if (!s.employer.name || !s.employer.orgnr || !s.employer.address) h += `<div class="note warn"><div><span>Fyll inn arbeidsgiver (navn, org.nr. og adresse) under Innstillinger først – det står øverst i avtalen.</span> ${ACC('admin') ? '<button class="btn sm" id="kSet">Åpne innstillinger</button>' : '<span>Be administratoren gjøre det (Personal → Kontroll → Innstillinger).</span>'}</div></div>`;
  h += `<div class="card grid" style="gap:10px" data-hrtour="kvelg"><h3>1. Velg ansatt</h3><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><select id="kSel" style="max-width:420px"><option value="">Velg ansatt …</option>${act.map(x => `<option translate="no" value="${esc(x.id)}" ${HRS.kSel === x.id ? 'selected' : ''}>${esc(x.name)}${x.position ? ' – ' + esc(x.position) : ''}</option>`).join('')}</select>
    <button class="btn" id="kNew">+ Ny ansatt</button>${e ? `<span class="small">${contractPill(e)}</span>` : ''}</div>
    <div class="small muted">Avtalen lages fra ansattkortet. Ny ansatt legges inn i ansattkortet først – der kan du også hente opplysningene fra Planday.</div></div>`;
  if (e){
    const all = [...new Set([...errs, ...(srv.errors || [])])];
    h += `<div class="card grid" style="gap:8px" data-hrtour="kskjema"><div class="row between" style="gap:8px;flex-wrap:wrap"><h3>2. Opplysninger fra ansattkortet</h3><button class="btn sm" id="kEdit">Endre i ansattkortet …</button></div>
      ${contractSummary(e)}
      <div data-hrtour="kmangler">${all.length ? `<div class="note warn"><div><b>Mangler før avtalen kan lages:</b><ul class="hr-val" style="margin:4px 0 0 18px;padding:0">${all.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div style="margin-top:6px"><button class="btn sm" id="kFix">Fyll inn i ansattkortet</button></div></div></div>` : '<div class="note info"><div>Alt som kreves er fylt inn.</div></div>'}
      ${(srv.warnings || []).length ? `<div class="small muted" style="margin-top:6px"><b>Bør fylles inn:</b> ${srv.warnings.map(esc).join(' ')}</div>` : ''}</div></div>`;
    if (!all.length && HRS.kCheck){
      const base = `/api/hr/contract/${encodeURIComponent(e.id)}`;
      h += `<div class="card grid" style="gap:10px" data-hrtour="kavtale"><div class="row between" style="gap:10px;flex-wrap:wrap"><h3>3. Arbeidsavtalen</h3>
        <div class="chips" role="tablist" aria-label="Språk">${[['nb', 'Norsk'], ['en', 'English'], ['both', 'Norsk + engelsk sammendrag']].map(([k, t]) => `<button class="chip ${HRS.kLang === k ? 'on' : ''}" data-klang="${k}">${t}</button>`).join('')}</div></div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="kMake" ${HRS.kBusy ? 'disabled' : ''}>${HRS.kBusy ? 'Lager …' : 'Lag og lagre avtalen (Word)'}</button><a class="btn hr-a" href="${base}?format=html&lang=${HRS.kLang}" target="_blank" rel="noopener" id="kPdf">Skriv ut / lagre som PDF</a></div>
        <div class="small muted">Word-filen lastes ned og lagres på den ansatte i Restoq (ansattkortet → Arbeidsavtale). Begge parter signerer og får hvert sitt eksemplar. Last opp den signerte avtalen med signeringsdato, så slutter Restoq å varsle om manglende arbeidsavtale. Gjennomgå teksten før signering – Restoq følger loven, men ikke eventuelle særavtaler eller tariffavtalens egne krav.</div>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><button class="btn" id="kSign" ${(e.signings || []).some(x => x.doc === 'kontrakt' && x.status === 'open') ? 'disabled' : ''}>Send til signering med BankID …</button>${HRS.bankid ? '<span class="small muted">Begge signerer med BankID – arbeidstakeren får lenken på e-post.</span>' : '<span class="small muted">Signering med BankID er ikke satt opp ennå.</span>'}</div>
        <div id="kSigns">${signingsBlock(e, 'kontrakt')}</div>
        <div class="hr-sec" id="kDocs">${docsBlock(e)}</div>
        <div class="hr-prev" id="kPrev"><div class="empty">Henter forhåndsvisning …</div></div></div>`;
    }
  }
  $('#view').innerHTML = h;
  const ks = $('#kSet'); if (ks) ks.onclick = openSettings;
  $('#kSel').onchange = ev => { HRS.kSel = ev.target.value; HRS.kCheck = null; HRS.kPrevKey = ''; render(); if (HRS.kSel) checkContract(); };
  $('#kNew').onclick = () => openEmployee(null);
  [$('#kEdit'), $('#kFix')].forEach(b => { if (b) b.onclick = () => openEmployee(e.id); });
  document.querySelectorAll('[data-klang]').forEach(b => b.onclick = () => { HRS.kLang = b.dataset.klang; HRS.kPrevKey = ''; render(); });
  const mk = $('#kMake'); if (mk) mk.onclick = async () => {
    HRS.kBusy = true; render();
    try {
      const j = await api('POST', `/api/hr/contract/${encodeURIComponent(e.id)}`, {lang: HRS.kLang});
      upsertEmp(j.employee);
      const a = document.createElement('a'); a.href = `/api/hr/documents/${encodeURIComponent(e.id)}?file=${encodeURIComponent(j.doc.id)}`; a.download = j.doc.name; document.body.appendChild(a); a.click(); a.remove();
      toast('Avtalen er lastet ned og lagret på den ansatte.'); hrRefresh();
    } catch(err){ toast(err.message || 'Kunne ikke lage avtalen.'); }
    finally { HRS.kBusy = false; render(); }
  };
  const pdf = $('#kPdf'); if (pdf) pdf.onclick = () => setTimeout(() => hrLoad(true), 1500);
  const kd = $('#kDocs'); if (kd && e) bindDocs(kd, e, () => render());
  const ks2 = $('#kSigns'); if (ks2) bindSignings(ks2, () => render());
  const kg = $('#kSign'); if (kg) kg.onclick = () => sendToSign(e.id, 'kontrakt', {lang: HRS.kLang}, () => render());
  if (e && !HRS.kCheck) checkContract();
  if ($('#kPrev')) preview(e);
}
async function checkContract(silent){
  if (!HRS.kSel) return;
  try { HRS.kCheck = await api('GET', `/api/hr/contract/${encodeURIComponent(HRS.kSel)}?format=check`); }
  catch(e){ HRS.kCheck = {errors: [e.message || 'Kunne ikke kontrollere avtalen.'], warnings: []}; if (!silent) toast(e.message || 'Kunne ikke kontrollere avtalen.'); }
  if (view === 'hrkontrakt' && !silent) render();
}
/** Forhåndsvisning i en shadow-root, så avtalens stiler ikke påvirker appen */
async function preview(emp){
  const key = `${emp.id}:${emp.updatedAt}:${HRS.kLang}`;
  const box = $('#kPrev'); if (!box) return;
  if (HRS.kPrevKey === key && HRS.kPrevHtml){ mount(box, HRS.kPrevHtml); return; }
  try {
    const r = await fetch(`/api/hr/contract/${encodeURIComponent(emp.id)}?format=html&preview=1&lang=${HRS.kLang}`, {credentials: 'same-origin'});
    if (!r.ok){ const j = await r.json().catch(() => ({})); box.innerHTML = `<div class="note warn"><div>${esc(j.error || 'Kunne ikke lage avtalen.')}</div></div>`; return; }
    HRS.kPrevHtml = await r.text(); HRS.kPrevKey = key;
    const b2 = $('#kPrev'); if (b2) mount(b2, HRS.kPrevHtml);
  } catch(e){ box.innerHTML = '<div class="note warn"><div>Kunne ikke hente forhåndsvisningen.</div></div>'; }
}
function mount(box, html){
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const style = doc.querySelector('style'); const page = doc.querySelector('.page');
  box.innerHTML = ''; const host = document.createElement('div'); box.appendChild(host);
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = `<style>${style ? style.textContent.replace(/(^|})\s*body\s*\{/g, '$1 :host{display:block;').replace(/@page\{[^}]*\}/, '') : ''}</style>`;
  if (page){ page.setAttribute('translate', 'no'); root.appendChild(page); }
}

/* ───────────────────────── PLANDAY OG TRIPLETEX ───────────────────────── */
function syncStatus(e){
  const part = (on, name, id, at) => on ? `<div><b>${name}:</b> ${id ? `<span>koblet til</span> <span class="notranslate" translate="no">ID ${id}</span>${at ? ` · <span>sist oppdatert</span> ${DT(at)}` : ''}` : '<span>ikke opprettet</span>'}</div>` : '';
  return part(HRS.planday, 'Planday', e.plandayId, e.sync && e.sync.planday && e.sync.planday.at) + part(HRS.tripletex, 'Tripletex', e.tripletexId, e.sync && e.sync.tripletex && e.sync.tripletex.at);
}
/** Etter lagring: spør om Planday/Tripletex skal oppdateres – bare når noe mangler der eller er endret siden sist */
/* ─────────────── HENT FRA PLANDAY / TRIPLETEX ─────────────── */
/** Sammenligningsnøkkel (samme regel som norm() i lib/hr/pull.ts) */
function pullNorm(k, v){
  if (v == null || v === '') return '';
  if (k === 'pay') return v.pay ? `${v.payType}:${Math.round(Number(v.pay) * 100)}` : '';
  if (k === 'phone') return String(v).replace(/[^\d+]/g, '').replace(/^(\+47|0047)/, '').replace(/\D/g, '');
  if (k === 'percent' || k === 'hoursWeek') return String(Math.round(Number(v) * 100) / 100);
  return String(v).toLowerCase().replace(/[\s,.]+/g, ' ').trim();
}
function pullShow(k, v){
  if (v == null || v === '' || (k === 'pay' && !v.pay)) return '';
  if (k === 'birthDate' || k === 'startDate' || k === 'endDate') return D(v);
  if (k === 'employment') return v === 'midlertidig' ? 'Midlertidig' : 'Fast';
  if (k === 'percent') return `${String(v).replace('.', ',')} %`;
  if (k === 'hoursWeek') return `${String(v).replace('.', ',')} t/uke`;
  if (k === 'pay') return `kr ${Number(v.pay).toLocaleString('nb-NO')} ${v.payType === 'maaned' ? 'per måned' : 'per time'}`;
  return String(v);
}
/** Kilde som foretrekkes når feltet er tomt i Restoq: lønn og ansettelse fra Tripletex, resten fra Planday */
const PULL_TTX_FIRST = new Set(HRS.tripletex ? ['employment', 'percent', 'hoursWeek', 'pay', 'occupationCode', 'endDate'] : []);
async function pullDialog(draft, done, cancel){
  const st = {pd: null, tx: null, res: null, pick: {}};
  const cur = k => k === 'pay' ? (draft.pay ? {payType: draft.payType || 'time', pay: draft.pay} : '') : draft[k];
  const quit = () => { closeModal(); if (cancel) cancel(); };
  const load = async () => {
    modal(`<div class="empty">Henter fra ${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'} …</div>`);
    try { st.res = await api('POST', '/api/hr/pull', {employee: {name: draft.name, email: draft.email, plandayId: draft.plandayId, tripletexId: draft.tripletexId}, planday: st.pd, tripletex: st.tx}); }
    catch(e){ quit(); return toast(e.message || 'Kunne ikke hente.'); }
    const P = st.res.planday.values || {}, T = st.res.tripletex.values || {};
    st.pick = {};
    for (const f of st.res.fields){
      const r = pullNorm(f.key, cur(f.key)), p = pullNorm(f.key, P[f.key]), t = pullNorm(f.key, T[f.key]);
      if (!p && !t) continue;
      const order = PULL_TTX_FIRST.has(f.key) ? ['t', 'p'] : ['p', 't'];
      st.pick[f.key] = r ? 'r' : order.find(x => (x === 'p' ? p : t)) || 'r';
    }
    draw();
  };
  const side = (k, s, sys) => {
    if (!s.connected) return `<div class="small muted"><b>${sys}:</b> <span>ikke koblet til</span></div>`;
    if (s.error) return `<div class="note warn small"><div><b>${sys}:</b> ${esc(s.error)}</div></div>`;
    const c = s.candidates || [];
    const sel = c.length ? `<select data-cand="${k}" style="width:auto;max-width:100%"><option value="">${s.id ? 'Bytt person …' : 'Velg person …'}</option>${c.map(x => `<option value="${x.id}" ${s.id === x.id ? 'selected' : ''} translate="no">${esc(x.name)}${x.detail ? ' · ' + esc(x.detail) : ''} (ID ${x.id})</option>`).join('')}</select>` : '';
    return `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b>${sys}:</b> ${s.id ? `<span translate="no">${esc((s.values && s.values.name) || '')}</span> <span class="small muted">ID ${s.id}</span>` : `<span class="small muted">${esc(s.note || '')}</span>`} ${sel}</div>${s.id && s.note ? `<div class="note warn small"><div>${esc(s.note)}</div></div>` : ''}`;
  };
  const draw = () => {
    const R = st.res, P = R.planday, T = R.tripletex, Pv = P.values || {}, Tv = T.values || {};
    const rows = R.fields.filter(f => st.pick[f.key]);
    const diff = f => new Set([cur(f.key), Pv[f.key], Tv[f.key]].map(v => pullNorm(f.key, v)).filter(Boolean)).size > 1;
    const nDiff = rows.filter(diff).length;
    const cell = (f, src, v) => { const show = pullShow(f.key, v); return show || src === 'r' ? `<label class="hr-chk" style="margin:0"><input type="radio" name="pk_${f.key}" value="${src}" ${st.pick[f.key] === src ? 'checked' : ''}> <span translate="no">${esc(show || '(tomt)')}</span></label>` : '<span class="muted">–</span>'; };
    modal(`<h3>Hent fra ${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'}</h3>
      <div class="grid" style="gap:6px;margin:6px 0 10px">${side('pd', P, 'Planday')}${HRS.tripletex ? side('tx', T, 'Tripletex') : ''}</div>
      ${rows.length ? `<div class="small muted" style="margin-bottom:6px">${nDiff ? `<span>Opplysningene er ulike i</span> ${nDiff} <span>felt (merket «ulik»). Velg hvilken verdi som skal brukes.</span>` : '<span>Ingen ulike opplysninger. Tomme felt i Restoq fylles inn.</span>'} <span>Fødselsnummer og kontonummer hentes ikke.</span> <b>Henting leser bare – ingenting endres i ${HRS.tripletex ? 'Planday eller Tripletex' : 'Planday'}. Valgte opplysninger lagres i ansattkortet i Restoq.</b></div>
      <div class="tblwrap"><table><thead><tr><th>Felt</th><th>Restoq nå</th>${P.values ? '<th>Planday</th>' : ''}${T.values ? '<th>Tripletex</th>' : ''}</tr></thead><tbody>
      ${rows.map(f => `<tr><td class="small">${esc(f.label)}${diff(f) ? ' <span class="hr-tag">ulik</span>' : ''}</td><td>${cell(f, 'r', cur(f.key))}</td>${P.values ? `<td>${cell(f, 'p', Pv[f.key])}</td>` : ''}${T.values ? `<td>${cell(f, 't', Tv[f.key])}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${P.values || T.values ? 'Fant ingen opplysninger å hente.' : (HRS.tripletex ? 'Velg personen i Planday eller Tripletex først.' : 'Velg personen i Planday først.')}</div>`}
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="pkUse" ${rows.length ? '' : 'disabled'}>Lagre i ansattkortet</button></div>`, m => {
        m.querySelectorAll('[data-close]').forEach(b => b.onclick = quit);
        const bg = $('#mbg'); if (bg) bg.onclick = ev => { if (ev.target.id === 'mbg') quit(); };
        m.querySelectorAll('input[type=radio][name^="pk_"]').forEach(el => el.onchange = () => { st.pick[el.name.slice(3)] = el.value; });
        m.querySelectorAll('[data-cand]').forEach(el => el.onchange = () => { const v = Number(el.value) || null; if (!v) return; st[el.dataset.cand] = v; load(); });
        m.querySelector('#pkUse').onclick = () => {
          const x = JSON.parse(JSON.stringify(draft));
          for (const f of rows){
            const c = st.pick[f.key]; if (c === 'r') continue;
            const v = (c === 'p' ? Pv : Tv)[f.key]; if (v == null || v === '') continue;
            if (f.key === 'pay'){ x.payType = v.payType; x.pay = v.pay; } else x[f.key] = v;
          }
          if (P.id) x.plandayId = P.id;
          if (T.id && !draft.tripletexId){ x.tripletexId = T.id; x.tripletexLink = {id: T.id, employmentId: T.employmentId || null}; }
          closeModal(); done(x);
        };
      });
  };
  load();
}

async function offerSync(emp){
  if (!emp || !(HRS.planday || HRS.tripletex) || emp.status === 'sluttet' && !emp.plandayId && !emp.tripletexId) return;
  let pv; try { pv = await api('GET', `/api/hr/sync/${encodeURIComponent(emp.id)}`); } catch(e){ return; }
  const need = s => s && s.connected && !s.error && (!s.linkedId || (s.rows || []).some(r => r.changed));
  if (need(pv.planday) || need(pv.tripletex)) syncDialog(emp, pv, true);
}
async function openSync(id){
  const emp = empById(id); if (!emp) return;
  modal(`<div class="empty">Henter fra ${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'} …</div>`);
  let pv; try { pv = await api('GET', `/api/hr/sync/${encodeURIComponent(id)}`); } catch(e){ closeModal(); return toast(e.message || 'Kunne ikke hente.'); }
  closeModal(); syncDialog(emp, pv, false);
}
function syncDialog(emp, pv, afterSave){
  const P = pv.planday || {}, T = pv.tripletex || {};
  const need = s => s.connected && !s.error && (!s.linkedId || (s.rows || []).some(r => r.changed));
  const st = {
    pd: {on: need(P), action: P.linkedId ? 'update' : 'create', linkId: P.candidates && P.candidates[0] ? null : null, dept: P.choices && P.choices.departmentId, groups: new Set((P.choices && P.choices.groupIds) || [])},
    tx: {on: need(T), action: T.linkedId ? 'update' : 'create', linkId: null, dept: T.choices ? T.choices.departmentId : null, scheme: (T.choices && T.choices.scheme) || 'NOT_SHIFT', occ: (T.choices && T.choices.occupationCode) || '', nin: '', bank: '', changeDate: HRS.today},
  };
  const rowsT = rows => `<div class="tblwrap"><table><tbody>${rows.map(r => `<tr><td class="small muted" style="width:40%">${esc(r.label)}</td><td translate="no">${esc(r.value)}</td><td style="width:70px">${r.changed ? '<span class="hr-tag">endret</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
  const choose = (k, s, sys) => s.linkedId ? '' : `<div class="grid" style="gap:4px">
      ${s.candidates && s.candidates.length ? `<div class="note warn small"><div>Fant ${s.candidates.length === 1 ? 'en ansatt' : 'ansatte'} i ${sys} som kan være samme person. Koble til i stedet for å opprette en ny, så det ikke blir dobbeltregistrert.</div></div>` : ''}
      <label class="hr-chk"><input type="radio" name="${k}act" value="create" ${st[k].action === 'create' ? 'checked' : ''}> <span>Opprett ny ansatt i ${sys}</span></label>
      ${(s.candidates || []).map(c => `<label class="hr-chk"><input type="radio" name="${k}act" value="link:${c.id}" ${st[k].action === 'link' && st[k].linkId === c.id ? 'checked' : ''}> <span><span>Koble til</span> <b translate="no">${esc(c.name)}</b> <span class="small muted" translate="no">${esc(c.detail || '')} · ID ${c.id}</span></span></label>`).join('')}</div>`;
  /** Klar oppsummering av nøyaktig hva som endres i hvert system før brukeren bekrefter med passord */
  const syncSummary = () => {
    const one = (k, S, sys) => {
      if (!st[k].on || !S.connected || S.error) return '';
      const changed = (S.rows || []).filter(r => r.changed);
      if (st[k].action === 'link') return `<li><b>${sys}:</b> <span>kobler</span> ${nm(emp.name)} <span>til ansatt med ID</span> ${st[k].linkId}. <span>Ingenting endres i</span> ${sys}.</li>`;
      if (st[k].action === 'create') return `<li><b>${sys}:</b> <span>oppretter</span> ${nm(emp.name)} <span>som ny ansatt med opplysningene over.</span></li>`;
      return changed.length ? `<li><b>${sys}:</b> <span>endrer</span> ${changed.map(r => `${esc(r.label)} → <span translate="no">«${esc(r.value || '(tomt)')}»</span>`).join(', ')}. <span>Andre opplysninger beholdes.</span></li>` : `<li><b>${sys}:</b> <span>ingen endringer – opplysningene er like.</span></li>`;
    };
    const li = one('pd', P, 'Planday') + one('tx', T, 'Tripletex');
    return li ? `<div class="note info"><div><b>Dette skjer når du bekrefter med passord:</b><ul style="margin:4px 0 0 18px;padding:0">${li}</ul><div class="small" style="margin-top:4px">Ingenting slettes i ${HRS.tripletex ? 'Planday eller Tripletex' : 'Planday'}. Alt logges i hendelsesloggen.</div></div></div>` : '';
  };
  const draw = () => modal(`<h3>Oppdatere ${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'}?</h3>
    <div class="small muted">${afterSave ? `<span>Opplysningene om</span> ${nm(emp.name)} <span>er lagret i Restoq.</span> ` : ''}<span>Velg hva som skal oppdateres. Ingenting sendes før du bekrefter med passord.</span></div>
    ${P.connected ? `<div class="hr-arr" style="gap:8px"><label class="hr-chk"><input type="checkbox" id="sPd" ${st.pd.on ? 'checked' : ''} ${P.error ? 'disabled' : ''}> <b>Planday</b> <span class="small muted">${P.linkedId ? `<span>koblet til</span> ID ${P.linkedId}` : '<span>ikke opprettet</span>'}</span></label>
      ${P.error ? `<div class="note bad small"><div>${esc(P.error)}</div></div>` : st.pd.on ? `${choose('pd', P, 'Planday')}
        ${st.pd.action === 'create' ? `<div class="hr-f"><label class="f">Avdeling<select id="sPdDept">${(P.departments || []).map(d => `<option value="${d.id}" ${st.pd.dept === d.id ? 'selected' : ''} translate="no">${esc(d.name)}</option>`).join('')}</select></label>
          ${(P.groups || []).length ? `<div class="f w2"><span>Ansattgrupper</span><div class="row" style="gap:10px;flex-wrap:wrap">${P.groups.map(g => `<label class="hr-chk"><input type="checkbox" data-pdg="${g.id}" ${st.pd.groups.has(g.id) ? 'checked' : ''}> <span translate="no">${esc(g.name)}</span></label>`).join('')}</div></div>` : ''}</div>` : ''}
        ${st.pd.action !== 'link' ? rowsT(P.rows || []) : ''}${(P.warnings || []).map(w => `<div class="small muted">${esc(w)}</div>`).join('')}` : ''}</div>` : ''}
    ${T.connected ? `<div class="hr-arr" style="gap:8px"><label class="hr-chk"><input type="checkbox" id="sTx" ${st.tx.on ? 'checked' : ''} ${T.error ? 'disabled' : ''}> <b>Tripletex</b> <span class="small muted">${T.linkedId ? `<span>koblet til</span> ID ${T.linkedId}` : '<span>ikke opprettet</span>'}${T.env === 'test' ? ' · <span class="hr-tag">testmiljø</span>' : ''}</span></label>
      ${T.error ? `<div class="note bad small"><div>${esc(T.error)}</div></div>` : st.tx.on ? `${choose('tx', T, 'Tripletex')}
        ${st.tx.action !== 'link' ? `<div class="hr-f">
          ${(T.departments || []).length ? `<label class="f">Avdeling<select id="sTxDept"><option value="">Ingen</option>${T.departments.map(d => `<option value="${d.id}" ${st.tx.dept === d.id ? 'selected' : ''} translate="no">${esc(d.name)}</option>`).join('')}</select></label>` : ''}
          <label class="f">Arbeidstidsordning<select id="sTxScheme">${Object.entries(T.schemes || {}).map(([k, v]) => `<option value="${k}" ${st.tx.scheme === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label class="f">Yrkeskode<input type="text" id="sTxOcc" inputmode="numeric" value="${esc(st.tx.occ)}" placeholder="7 siffer"></label>
          <label class="f">Fødselsnummer / D-nummer<input type="text" id="sTxNin" inputmode="numeric" autocomplete="off" value="${esc(st.tx.nin)}" placeholder="11 siffer (valgfritt)"></label>
          <label class="f">Kontonummer for lønn<input type="text" id="sTxBank" inputmode="numeric" autocomplete="off" value="${esc(st.tx.bank)}" placeholder="11 siffer (valgfritt)"></label>
          ${T.linkedId && (T.rows || []).some(r => ['form', 'percent', 'pay', 'scheme', 'occupationCode'].includes(r.key) && r.changed) ? `<label class="f">Ny stilling/lønn gjelder fra<input type="date" id="sTxDate" value="${esc(st.tx.changeDate)}"></label>` : ''}</div>
          <div class="small muted">Fødselsnummer og kontonummer sendes rett til Tripletex og lagres ikke i Restoq.</div>${rowsT(T.rows || [])}` : ''}${(T.warnings || []).map(w => `<div class="small muted">${esc(w)}</div>`).join('')}` : ''}</div>` : ''}
    ${syncSummary()}
    <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Ikke nå</button><button class="btn primary" id="sGo" ${(st.pd.on && P.connected && !P.error) || (st.tx.on && T.connected && !T.error) ? '' : 'disabled'}>Bekreft med passord</button></div>`, m => {
      const keep = () => {
        const v = id => { const el = m.querySelector(id); return el ? el.value : null; };
        if (v('#sPdDept') != null) st.pd.dept = +v('#sPdDept');
        m.querySelectorAll('[data-pdg]').forEach(c => { const g = +c.dataset.pdg; if (c.checked) st.pd.groups.add(g); else st.pd.groups.delete(g); });
        if (v('#sTxDept') != null) st.tx.dept = v('#sTxDept') ? +v('#sTxDept') : null;
        if (v('#sTxScheme') != null) st.tx.scheme = v('#sTxScheme');
        if (v('#sTxOcc') != null) st.tx.occ = v('#sTxOcc');
        if (v('#sTxNin') != null) st.tx.nin = v('#sTxNin');
        if (v('#sTxBank') != null) st.tx.bank = v('#sTxBank');
        if (v('#sTxDate') != null) st.tx.changeDate = v('#sTxDate');
      };
      const pdc = m.querySelector('#sPd'); if (pdc) pdc.onchange = () => { keep(); st.pd.on = pdc.checked; draw(); };
      const txc = m.querySelector('#sTx'); if (txc) txc.onchange = () => { keep(); st.tx.on = txc.checked; draw(); };
      m.querySelectorAll('input[name="pdact"],input[name="txact"]').forEach(r => r.onchange = () => { keep(); const k = r.name.slice(0, 2); const [a, id] = r.value.split(':'); st[k].action = a; st[k].linkId = id ? +id : null; draw(); });
      m.querySelector('#sGo').onclick = async () => {
        keep();
        const body = {};
        if (st.pd.on && P.connected && !P.error) body.planday = {action: st.pd.action, linkId: st.pd.linkId, departmentId: st.pd.dept, groupIds: [...st.pd.groups]};
        if (st.tx.on && T.connected && !T.error) body.tripletex = {action: st.tx.action, linkId: st.tx.linkId, departmentId: st.tx.dept, scheme: st.tx.scheme, occupationCode: st.tx.occ, nin: st.tx.nin, bank: st.tx.bank, changeDate: st.tx.changeDate};
        if (body.tripletex && body.tripletex.nin && body.tripletex.nin.replace(/\D/g, '').length !== 11) return toast('Fødselsnummer / D-nummer må ha 11 siffer.');
        if (body.tripletex && body.tripletex.bank && body.tripletex.bank.replace(/\D/g, '').length !== 11) return toast('Kontonummer må ha 11 siffer.');
        try {
          const j = await withPassword(pw => api('POST', `/api/hr/sync/${encodeURIComponent(emp.id)}`, {...body, password: pw}));
          upsertEmp(j.employee); render();
          modal(`<h3>${HRS.tripletex ? 'Planday og Tripletex' : 'Planday'}</h3><div class="grid" style="gap:8px">${j.results.map(r => `<div class="note ${r.ok ? 'info' : 'bad'}"><div><b>${r.system === 'planday' ? 'Planday' : 'Tripletex'}:</b> <span translate="no">${esc(r.message)}</span></div></div>`).join('')}</div><div class="row" style="justify-content:flex-end"><button class="btn primary" data-close>OK</button></div>`);
        } catch(e){ toast(e.message || 'Noe gikk galt.'); }
      };
    });
  draw();
}

/* ───────────────────────── INNSTILLINGER ───────────────────────── */
function openSettings(){
  const s = JSON.parse(JSON.stringify(SET()));
  const draw = () => drawer(`<div class="row between"><h3>Innstillinger for Personal</h3><button class="btn sm" data-close>Lukk</button></div>
    <div class="hr-sec" style="border:0;padding:0" data-hrtour="employer"><h4>Arbeidsgiver (står i arbeidsavtalen)</h4><div class="hr-f">${inp(s, 'employer.name', 'Juridisk navn')}${inp(s, 'employer.orgnr', 'Org.nr.')}${inp(s, 'employer.address', 'Forretningsadresse', {w2: true})}${inp(s, 'employer.workplace', 'Arbeidssted (standard)', {w2: true})}${inp(s, 'employer.signer', 'Signerer for arbeidsgiver', {w2: true, ph: 'Navn og tittel'})}</div><button class="btn sm" id="sBrreg">Hent fra Enhetsregisteret</button></div>
    ${HRS.planday ? '<div class="hr-sec" data-hrtour="pdscopes"><h4>Tilganger i Planday</h4><div id="pdScopes" class="small muted">Sjekker tilgangene …</div></div>' : ''}
    <div class="hr-sec" data-hrtour="avtalevilkar"><h4>Arbeidsavtalen (faste vilkår)</h4><div class="small muted" style="margin-bottom:6px">Brukes i alle avtaler fra kontraktsautomaten. Pensjon og yrkesskadeforsikring står under «Virksomhetens plikter».</div><div class="hr-f">${inp(s, 'contract.payDay', 'Lønningsdag (dato i påfølgende måned)', {t: 'num', ph: '10'})}${inp(s, 'contract.fullTime', 'Timer per uke i 100 % stilling', {t: 'num', ph: '37,5'})}
      ${inp(s, 'contract.trainingSystems', 'Opplæringsmoduler ligger i', {w2: true, ph: 'f.eks. Planday og Runwell'})}
      ${inp(s, 'contract.mealPerShift', 'Trekk for jobbmat per skift (kr)', {t: 'num', ph: 'Tomt = ingen ordning'})}${inp(s, 'contract.openBuffer', 'Timer før/etter åpningstid', {t: 'num', ph: '2'})}
      ${inp(s, 'contract.shiftNoticeDays', 'Varslingsfrist for vakter (dager)', {t: 'num', ph: '14', help: 'For ansatte med variabel arbeidstid.'})}${inp(s, 'contract.tempNoticeDays', 'Oppsigelsesfrist i midlertidig ansettelse (dager)', {t: 'num', ph: '14'})}
      ${inp(s, 'contract.staffDiscount', 'Ansatte har personalrabatt på mat i restaurantene', {t: 'bool', w2: true})}</div></div>
    <div class="hr-sec"><h4>Arbeidstid</h4><div class="hr-f">${inp(s, 'tariffBound', 'Virksomheten er bundet av tariffavtale', {t: 'bool', w2: true})}
      ${s.tariffBound ? inp(s, 'tariffName', 'Tariffavtale', {w2: true}) + inp(s, 'dailyRest', 'Daglig arbeidsfri (timer)', {sel: [11, 10, 9, 8].map(n => [String(n), `${n} timer${n === 11 ? ' (loven)' : ''}`]), t: 'num', help: 'Kortere enn 11 timer krever skriftlig avtale med tillitsvalgte (aml. § 10-8 (3)).'}) + inp(s, 'weeklyRest', 'Ukentlig arbeidsfri (timer)', {sel: [35, 32, 30, 28].map(n => [String(n), `${n} timer${n === 35 ? ' (loven)' : ''}`]), t: 'num'}) + inp(s, 'overtime', 'Overtidsrammer', {sel: [['lov', '10 / 25 / 200 timer (loven)'], ['tillitsvalgt', '20 / 50 / 300 timer (avtale med tillitsvalgte, § 10-6 (5))']], w2: true}) : '<div class="small muted w2">Uten tariffavtale gjelder lovens hovedregler: 11 timer daglig og 35 timer ukentlig arbeidsfri, og overtid høyst 10 timer per uke, 25 timer per fire uker og 200 timer per 52 uker.</div>'}</div></div>
    <div class="hr-sec"><h4>Rutiner og varsler</h4><div class="hr-f">${inp(s, 'appraisalMonths', 'Medarbeidersamtale (intern rutine)', {sel: [['0', 'Ingen rutine'], ['6', 'Hver 6. måned'], ['12', 'Hver 12. måned'], ['24', 'Hver 24. måned']], t: 'num'})}${inp(s, 'leadDays', 'Varsle om frister', {sel: [7, 14, 21, 30].map(n => [String(n), `${n} dager før`]), t: 'num'})}
      ${inp(s, 'weeklyMail', 'Kjør kontrollen hver mandag og send e-post til administratorene ved brudd eller frister', {t: 'bool', w2: true})}</div></div>
    <div class="hr-sec" data-hrtour="lagringstid"><h4>Lagringstid (personvern)</h4><div class="small muted" style="margin-bottom:6px">Opplysninger om ansatte skal ikke lagres lenger enn nødvendig (personvernforordningen art. 5 nr. 1 e). For tidligere ansatte beholder Restoq navn, stilling og ansettelsesperiode og sletter resten etter fristen. Fristene bestemmer dere som arbeidsgiver – lengre lagring må ha en konkret grunn, for eksempel en tvist.</div><div class="hr-f">
      ${inp(s, 'retention.endedMonths', 'Slett kontakt, lønn, kontonr., fravær og samtaler (mnd. etter sluttdato)', {t: 'num', ph: '6'})}${inp(s, 'retention.docsMonths', 'Slett lagrede arbeidsavtaler (mnd. etter sluttdato)', {t: 'num', ph: '36'})}
      ${inp(s, 'retention.sickMonths', 'Slett avsluttet sykefravær (mnd. etter siste fraværsdag)', {t: 'num', ph: '12', help: 'Gjelder også aktive ansatte.'})}
      ${inp(s, 'retention.auto', 'Slett automatisk hver natt når fristen er ute', {t: 'bool', w2: true})}</div>
      <div id="rtPrev" class="small muted" style="margin-top:6px">Sjekker …</div></div>
    <div class="hr-sec" data-hrtour="orgplikter"><h4>Virksomhetens plikter</h4><div class="hr-f">${inp(s, 'org.safetyRep', 'Verneombud (navn eller annen ordning)', {w2: true, help: 'Virksomheter med færre enn 10 ansatte kan skriftlig avtale en annen ordning (aml. § 6-1).'})}${inp(s, 'org.safetyRepAt', 'Valgt dato', {t: 'date'})}${inp(s, 'org.hmsCourseAt', 'HMS-opplæring daglig leder (dato)', {t: 'date'})}${inp(s, 'org.injuryInsurance', 'Yrkesskadeforsikring (selskap)')}${inp(s, 'org.pensionScheme', 'Tjenestepensjon / OTP (selskap)')}</div></div>
    <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="sSave">Lagre</button></div>`, d => {
      const rp = d.querySelector('#rtPrev');
      const rtDraw = () => api('GET', '/api/hr/lagringstid').then(r => {
        if (r.error) { rp.textContent = r.error; return; }
        const parts = [r.minimize && `${r.minimize} tidligere ansatte`, r.docs && `${r.docs} arbeidsavtaler`, r.sick && `${r.sick} fraværsperioder`].filter(Boolean);
        rp.innerHTML = (parts.length ? `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><span>Med de lagrede fristene skal dette slettes nå: ${parts.join(', ')}.</span><button class="btn sm" id="rtRun">Slett nå</button></div>` : '<span>Ingenting har passert lagringstiden.</span>') +
          (r.noEnd ? `<div>${r.noEnd} tidligere ansatte mangler sluttdato og blir ikke slettet før den er lagt inn.</div>` : '') + (r.settings.lastRun ? `<div>Sist kjørt ${D(r.settings.lastRun)}.</div>` : '');
        const b = rp.querySelector('#rtRun');
        if (b) b.onclick = async () => {
          if (!confirm(`Slette ${parts.join(', ')} for godt? Dette kan ikke angres. Lagre først hvis du har endret fristene.`)) return;
          try { const j = await api('POST', '/api/hr/lagringstid', {confirm: true}); toast(`Slettet: ${j.minimized} tidligere ansatte minimert, ${j.docs} avtaler, ${j.sick} fraværsperioder.`); const h = await api('GET', '/api/hr'); HRS.employees = h.employees; rtDraw(); }
          catch(e){ toast(e.message || 'Kunne ikke slette.'); }
        };
      }).catch(e => { rp.textContent = e.message || 'Kunne ikke sjekke.'; });
      rtDraw();
      const ps = d.querySelector('#pdScopes');
      if (ps) api('GET', '/api/hr/planday/tilganger').then(r => {
        if (r.error) { ps.innerHTML = `<span>Kunne ikke sjekke:</span> ${esc(r.error)}`; return; }
        if (!r.connected) { ps.textContent = 'Planday er ikke koblet til.'; return; }
        if (!r.known) { ps.textContent = 'Planday oppga ikke tilgangene i tokenet. Mangler fødselsdato eller timelønn ved henting, kobler du Restoq-appen til på nytt i Planday og limer inn det nye tokenet.'; return; }
        const miss = r.need.filter(x => !x.ok);
        ps.innerHTML = `<div class="grid" style="gap:2px">${r.need.map(x => `<div>${x.ok ? '✓' : '✗'} <code>${esc(x.scope)}</code> – ${esc(x.what)}</div>`).join('')}</div>` +
          (miss.length ? '<div class="note warn" style="margin-top:6px"><div>Tokenet Restoq bruker mangler tilgangene merket ✗. Tilgangene følger tokenet fra da appen ble koblet til. Har Restoq-appen i Planday disse tilgangene nå, kobler du den til på nytt i Planday (Innstillinger → API-tilgang) og limer inn det nye tokenet i Restoq (Innstillinger → Planday).</div></div>' : '<div style="margin-top:6px">Tokenet har alle tilgangene Personal trenger.</div>');
      }).catch(e => { ps.textContent = e.message || 'Kunne ikke sjekke.'; });
      const grab = () => collect(d, s);
      d.querySelector('[data-k="tariffBound"]').onchange = () => { Object.assign(s, grab()); draw(); };
      d.querySelector('#sBrreg').onclick = async () => {
        Object.assign(s, grab());
        try { await api('PUT', '/api/hr', {settings: s}); const j = await api('PUT', '/api/hr', {brreg: true}); s.employer = j.employer; draw(); toast('Hentet fra Enhetsregisteret.'); }
        catch(e){ toast(e.message || 'Fant ikke org.nr.'); }
      };
      d.querySelector('#sSave').onclick = async () => {
        try { const j = await api('PUT', '/api/hr', {settings: grab()}); HRS.settings = j.settings; HRS.kCheck = null; closeLayer(); toast('Lagret. Kjør kontrollen på nytt for å bruke innstillingene.'); render(); }
        catch(e){ toast(e.message || 'Kunne ikke lagre.'); }
      };
    });
  draw();
}

/* ───────────────────────── «Vis meg rundt» ───────────────────────── */
const HR_TOUR = [
  {sel: '#subnav', t: 'Sidene i Personal', x: 'Vaktplan (fra Planday), Kontroll (Personal-agenten), Ansatte (registeret) og Kontraktsautomat. «Vis meg rundt» viser hva som finnes på siden du er på.'},
  {sel: '[data-hrtour="vtiles"]', t: 'Vaktplanen i tall', x: 'Planlagte timer, ansatte på vakt og ledige vakter for perioden du har valgt, hentet direkte fra Planday.'},
  {sel: '[data-hrtour="vplan"]', t: 'Vaktplanen', x: 'Vaktene per ansatt for dag, uke eller måned, med timer, omsetning og effektivitet (omsetning per planlagte time). Brudd på arbeidstidsreglene finner du under Kontroll – også for vakter som ikke har vært ennå.'},
  {sel: '[data-hrtour="run"]', t: 'Personal-agent', x: 'Velg hvor mange uker bakover og fram som skal kontrolleres, og trykk «Kjør kontroll». Restoq sjekker vaktene mot arbeidsmiljøloven og registeret mot fristene dine. Kontrollen kjøres også hver mandag, med e-post ved brudd og frister.'},
  {sel: '[data-hrtour="settings"]', t: 'Innstillinger', x: 'Arbeidsgiver og faste vilkår i arbeidsavtalen (lønningsdag, jobbmat, personalrabatt, opplæringssystem, varslingsfrist for vakter), tariffavtale og avtaler med tillitsvalgte, rutine for medarbeidersamtaler, varsler, lagringstid for personopplysninger og virksomhetens plikter som verneombud og yrkesskadeforsikring.'},
  {sel: '[data-hrtour="tiles"]', t: 'Oversikt', x: 'Brudd er lovkrav som ikke er oppfylt, frister kommer innen varseltiden, og varsler bør følges opp. «I planlagte vakter» er brudd fram i tid som du fortsatt kan rette i vaktplanen. Trykk på en boks for å filtrere funnene.'},
  {sel: '[data-hrtour="ai"]', t: 'Handlingsplan med AI', x: 'Claude går gjennom funnene og lager en prioritert liste over hva som må gjøres, med frister og forslag til endringer i vaktplanen, og skriver utkast til for eksempel innkalling til dialogmøte. Navn og funn om sykefravær sendes ikke til Claude.'},
  {sel: '[data-hrtour="funn"]', t: 'Funn', x: 'Hvert funn har lovhenvisning, dato eller frist og en forklaring. Trykk på et funn for detaljer, og åpne den ansatte for å registrere at noe er gjort.'},
  {sel: '[data-hrtour="ask"]', t: 'Spør om arbeidsmiljøloven', x: 'Still spørsmål med egne ord. Svaret er veiledning – ved tvil, kontakt Arbeidstilsynets svartjeneste eller advokat.'},
  {sel: '[data-hrtour="scope"]', t: 'Hva kontrollen dekker', x: 'Her står hvilke regler som sjekkes, og hva som ikke kan sjekkes (for eksempel faktisk stemplet tid og tariffavtalens egne regler).'},
  {sel: '[data-hrtour="emps"]', t: 'Ansattregisteret', x: 'Alle ansatte med stilling, arbeidsavtale og neste frist. Trykk på en ansatt for å endre opplysninger, registrere medarbeidersamtaler og sykefravær med oppfølging, eller lage arbeidsavtale.'},
  {sel: '[data-hrtour="esync"]', t: 'Oppdater i Planday', x: 'Opprett eller oppdater den ansatte i Planday. Du ser nøyaktig hva som sendes og hva som er endret, og bekrefter med passord før noe endres. Ingenting slettes i Planday.'},
  {sel: '[data-hrtour="import"]', t: 'Hent fra Planday', x: 'Legger inn de ansatte som har vakter i Planday, koblet til vaktene. Fyll deretter inn fødselsdato, avtaler og resten.'},
  {sel: '[data-hrtour="kvelg"]', t: 'Velg ansatt', x: 'Velg en ansatt fra registeret, eller lag avtale for en ny ansatt – hen legges da i registeret.'},
  {sel: '[data-hrtour="epull"]', t: 'Hent fra Planday', x: 'Henter navn, e-post, mobil, adresse, fødselsdato, startdato, stilling, arbeidstimer (stillingsprosent) og timelønn fra Planday. Der opplysningene er ulike, velger du hvilken verdi som skal brukes, og valget lagres i ansattkortet. Ingenting endres i Planday.'},
  {sel: '[data-hrtour="pdall"]', t: 'Oppdater ansattkort fra Planday', x: 'Sammenligner alle ansattkort som er koblet til Planday med opplysningene i Planday. Du velger hva som skal oppdateres i Restoq. Ingenting endres i Planday.'},
    {sel: '[data-hrtour="kskjema"]', t: 'Opplysninger fra ansattkortet', x: 'Avtalen lages fra ansattkortet. Her ser du opplysningene som brukes og hva som mangler. «Endre i ansattkortet» åpner kortet – der kan du også hente opplysningene fra Planday og velge hvilke som skal brukes.'},
  {sel: '[data-hrtour="kmangler"]', t: 'Kontroll av avtalen', x: 'Restoq sjekker blant annet prøvetid (høyst 6 måneder, og høyst halve ansettelsen ved midlertidig ansettelse) og at grunnlaget for midlertidig ansettelse er oppgitt.'},
  {sel: '[data-hrtour="kavtale"]', t: 'Ferdig avtale', x: 'Avtalen har samme oppsett som deres egne kontrakter. «Lag og lagre avtalen» laster ned Word-filen og lagrer den på den ansatte i Restoq. Last opp den signerte avtalen med signeringsdato. Kontonummeret hentes fra ansattkortet. Fødsels-/D-nummer fylles inn for hånd – Restoq lagrer det ikke.'},
];
function hrTour(){
  const steps = HR_TOUR.filter(st => { const el = document.querySelector(st.sel); return el && el.offsetParent !== null && !el.hidden; });
  if (!steps.length) return;
  tourSeen();
  let i = 0;
  const hole = document.createElement('div'), pop = document.createElement('div');
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-live', 'polite');
  Object.assign(hole.style, {position: 'fixed', zIndex: 9998, borderRadius: '12px', boxShadow: '0 0 0 9999px rgba(20,26,24,.55)', outline: '3px solid var(--brand, var(--head))', transition: 'all .25s', pointerEvents: 'none'});
  Object.assign(pop.style, {position: 'fixed', zIndex: 9999, background: 'var(--surface)', color: 'var(--ink)', borderRadius: '14px', padding: '16px', width: 'min(360px, calc(100vw - 24px))', boxShadow: '0 10px 30px rgba(0,0,0,.25)', display: 'grid', gap: '10px'});
  document.body.append(hole, pop);
  const place = () => {
    const el = document.querySelector(steps[i].sel); if (!el) return;
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(hole.style, {top: (r.top - pad) + 'px', left: (r.left - pad) + 'px', width: (r.width + pad * 2) + 'px', height: Math.min(r.height + pad * 2, innerHeight - 20) + 'px'});
    const ph = pop.offsetHeight, below = r.bottom + 12 + ph < innerHeight;
    const top = below ? r.bottom + 12 : Math.max(12, r.top - ph - 12);
    pop.style.top = Math.min(top, innerHeight - ph - 12) + 'px';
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

window.hrTour = hrTour;
// Modulen kan bli lastet før selve appen (public/restoq-app.js) er ferdig lastet: vent til api() og render() finnes
(function start(n){
  if (typeof api !== 'function' || typeof render !== 'function'){ if (n < 600) setTimeout(() => start(n + 1), 100); return; }
  hrLoad();
  if (typeof view !== 'undefined' && (String(view).startsWith('hr') || view === 'staff')) render();
})(0);
})();
