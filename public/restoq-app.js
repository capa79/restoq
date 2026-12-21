"use strict";
const BOOT = (() => { try { const el = document.getElementById('boot'); return el ? JSON.parse(el.textContent) : null; } catch(e){ return null; } })();
const MODE_API = !!BOOT; // restoq.no: data via egen server. Ellers prototype (Claude-artifact eller lokalt).
/** Bruker med bare lesetilgang til resultatregnskapet (P/L): ser bare P/L-fanen */
const PL_ONLY = !!(BOOT && BOOT.plOnly);
/** Tilganger fra tilgangstabellen: Restoq (none/read/write), P/L, Bookings, Admin. Uten server (prototype): alt. */
const PERMS = (BOOT && BOOT.perms) || {restoq: 'write', pl: true, bookings: true, admin: true};
/* LetME Dispo: appen vises innebygd i LetME (iframe). Bare Dispo, ingen Restoq-meny, og meldinger til LetME-siden:
 * dispo:ready, dispo:height, dispo:page, dispo:expired (ut) og letme:navigate, letme:theme (inn). Bare LetMEs egne adresser godtas. */
const EMBED = (BOOT && BOOT.embed) || null;
const EMBED_PARENTS = (BOOT && Array.isArray(BOOT.embedParents)) ? BOOT.embedParents : [];
const EMBED_PAGES = {overview: 'dispo', orders: 'bestill', receiving: 'mottak', count: 'telling', waste: 'svinn', invoices: 'faktura', suppliers: 'leverandorer', items: 'varer'};
const embedPost = m => { if (!EMBED || window.parent === window) return; EMBED_PARENTS.forEach(o => { try { window.parent.postMessage(m, o); } catch(e){} }); };
if (EMBED) document.documentElement.classList.add('embed');
const NO_RESTOQ = MODE_API && PERMS.restoq === 'none';
const SEED = (() => { try { const el = document.getElementById('seed'); return el ? JSON.parse(el.textContent) : null; } catch(e){ return null; } })() || {items:[], weeks:[], suppliers:[]};
const BASE_ITEMS = SEED.items;
/* Anbefalt bestillingsfrekvens per lagertype (dager mellom hver gang varetypen fylles opp) */
const FREQ_DEFAULT = {'Kjøl':3.5, 'Frys':7, 'Tørr':14, 'Romtemp.':14};
const FREQ_TXT = {'Kjøl':'Ferskvare: 2 ganger i uka', 'Frys':'Frysevarer: 1 gang i uka', 'Tørr':'Tørrvare: annenhver uke', 'Romtemp.':'Romtemperatur (drikke, emballasje): annenhver uke'};
const DAY = 864e5;
const WASTE_REASONS = [
  {k:'Brekkasje', t:'kassert', tip:'Se på hyller, håndtering og emballasje – hvor og når skjer det, og ved hvilke oppgaver?'},
  {k:'Utgått på dato', t:'kassert', tip:'Bestill mindre eller oftere, og bruk eldste pakning først (først inn, først ut).'},
  {k:'Bedervet / feil oppbevaring', t:'kassert', tip:'Sjekk temperaturen i kjøl og frys, og at varer pakkes, merkes og dekkes riktig.'},
  {k:'Feil i produksjon', t:'kassert', tip:'Gå gjennom oppskrift, utstyr og opplæring.'},
  {k:'Overproduksjon', t:'kassert', tip:'Juster preppmengdene etter forventet salg og ukedag.'},
  {k:'Returnert av gjest', t:'kassert', tip:'Følg opp kvalitet, porsjoner og bestillinger fra salen.'},
  {k:'R&D (menytesting)', t:'utvikling', tip:'Planlagt bruk til utvikling av nye retter og drinker. Holdes utenfor svinnet, men følg med på at det står i forhold til planen.'},
  {k:'Personalmat', t:'uttak'},
  {k:'Representasjon', t:'uttak'},
  {k:'Annet', t:'kassert', tip:'Skriv en kort kommentar ved hver registrering, så blir mønsteret lettere å se.'}];
const REASONS = WASTE_REASONS.map(r => r.k);
const REASON_ALIAS = {'Skadet':'Brekkasje'};
const reasonOf = r => REASON_ALIAS[r] || r || 'Annet';
const reasonInfo = r => WASTE_REASONS.find(x => x.k === reasonOf(r)) || {k:reasonOf(r), t:'kassert'};
const STORES = ['Kjøl','Frys','Tørr','Romtemp.'];
/** Utseende (Innstillinger → System og data): auto følger enheten, ellers lys eller mørk. Lagres per bruker på denne enheten. */
const THEME_KEY = 'restoq.theme';
const getTheme = () => { try { const t = localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch(e){ return 'auto'; } };
function applyTheme(t){ const el = document.documentElement; if (t === 'light' || t === 'dark') el.setAttribute('data-theme', t); else el.removeAttribute('data-theme'); }
applyTheme(getTheme());
/** Lagertype lagret med oversatt tekst (f.eks. «Frozen» fra engelsk visning) gjøres om til Restoqs egen verdi. */
const storFix = v => { if (!v || STORES.includes(v)) return v || ''; const t = String(v).toLowerCase(); if (/frozen|tiefk|mroź|mroz|congel|frys/.test(t)) return 'Frys'; if (/chill|kühl|kuhl|chłod|chlod|refrig|kjøl|kjol/.test(t)) return 'Kjøl'; if (/ambient|room|raum|pokoj|ambiente|romtemp/.test(t)) return 'Romtemp.'; if (/dry|trocken|such|seco|tørr|torr/.test(t)) return 'Tørr'; return v; };
const WD = ['søn','man','tir','ons','tor','fre','lør'];
const WDL = ['søndag','mandag','tirsdag','onsdag','torsdag','fredag','lørdag'];

/* ---------- små hjelpere ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const todayStr = () => { const d = new Date(); return iso(d); };
const iso = d => { const z = new Date(d.getTime() - d.getTimezoneOffset()*6e4); return z.toISOString().slice(0,10); };
const pd = s => { if(!s) return null; const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const daysBetween = (a,b) => Math.round((pd(b) - pd(a)) / DAY);
const addDays = (s,n) => { const d = pd(s); d.setDate(d.getDate()+n); return iso(d); };
const fmtD = s => { if(!s) return '–'; const d = pd(s); return d.getDate()+'.'+(d.getMonth()+1)+'.'; };
const fmtDL = s => { if(!s) return '–'; const d = pd(s); return WD[d.getDay()]+' '+d.getDate()+'.'+(d.getMonth()+1)+'.'+String(d.getFullYear()).slice(2); };
const nf0 = new Intl.NumberFormat('nb-NO',{maximumFractionDigits:0});
const nf1 = new Intl.NumberFormat('nb-NO',{maximumFractionDigits:1});
const kr = v => nf0.format(Math.round(v||0)) + ' kr';
const kr2 = v => new Intl.NumberFormat('nb-NO', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(v || 0) + ' kr';
const q = v => v == null || v === '' ? '–' : nf1.format(v);
/* ---------- merkedager ----------
 * Norske helligdager (offentlige høytidsdager etter helligdagsloven og 1. og 17. mai) og dager som påvirker
 * omsetningen i serveringsbransjen (aftener, valentinsdag, morsdag, farsdag, Black Friday). Vises i grafer og kalendere.
 * kind: 'hd' = helligdag, 'aften' = aften før helligdag, 'handel' = merkedag uten fri */
const MD_CACHE = {};
function easterSunday(y){ // gregoriansk påskeformel (Meeus/Jones/Butcher)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(new Date(y, mo - 1, da));
}
/** n-te gitte ukedag (0 = søndag) i måneden (1–12) */
const nthWd = (y, mo, wd, n) => { const f = new Date(y, mo - 1, 1); return iso(new Date(y, mo - 1, 1 + ((wd - f.getDay() + 7) % 7) + 7 * (n - 1))); };
function merkedagerYear(y){
  if (MD_CACHE[y]) return MD_CACHE[y];
  const E = easterSunday(y), o = {};
  const add = (d, name, short, kind) => (o[d] = o[d] || []).push({name, short, kind});
  const dt = (mo, da) => `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
  add(dt(1, 1), 'Nyttårsdag', 'Nyttår', 'hd');
  add(dt(2, 14), 'Valentinsdag', 'Valentin', 'handel');
  add(nthWd(y, 2, 0, 2), 'Morsdag', 'Morsdag', 'handel');
  add(addDays(E, -49), 'Fastelavnssøndag', 'Fastelavn', 'handel');
  add(addDays(E, -7), 'Palmesøndag', 'Palmesøndag', 'handel');
  add(addDays(E, -3), 'Skjærtorsdag', 'Skjærtorsdag', 'hd');
  add(addDays(E, -2), 'Langfredag', 'Langfredag', 'hd');
  add(addDays(E, -1), 'Påskeaften', 'Påskeaften', 'aften');
  add(E, '1. påskedag', '1. påskedag', 'hd');
  add(addDays(E, 1), '2. påskedag', '2. påskedag', 'hd');
  add(dt(5, 1), 'Arbeidernes dag (offentlig høytidsdag)', '1. mai', 'hd');
  add(dt(5, 16), 'Aften før 17. mai', '16. mai', 'aften');
  add(dt(5, 17), 'Grunnlovsdagen (offentlig høytidsdag)', '17. mai', 'hd');
  add(addDays(E, 38), 'Aften før Kristi himmelfartsdag', 'Før Kr. himmelfart', 'aften');
  add(addDays(E, 39), 'Kristi himmelfartsdag', 'Kr. himmelfart', 'hd');
  add(addDays(E, 48), 'Pinseaften', 'Pinseaften', 'aften');
  add(addDays(E, 49), '1. pinsedag', '1. pinsedag', 'hd');
  add(addDays(E, 50), '2. pinsedag', '2. pinsedag', 'hd');
  add(dt(6, 23), 'Sankthansaften', 'Sankthans', 'handel');
  add(dt(10, 31), 'Halloween', 'Halloween', 'handel');
  add(nthWd(y, 11, 0, 2), 'Farsdag', 'Farsdag', 'handel');
  add(addDays(nthWd(y, 11, 4, 4), 1), 'Black Friday', 'Black Friday', 'handel');
  add(dt(12, 23), 'Lille julaften', 'Lille julaften', 'handel');
  add(dt(12, 24), 'Julaften', 'Julaften', 'aften');
  add(dt(12, 25), '1. juledag', '1. juledag', 'hd');
  add(dt(12, 26), '2. juledag', '2. juledag', 'hd');
  add(dt(12, 31), 'Nyttårsaften', 'Nyttårsaften', 'aften');
  return (MD_CACHE[y] = o);
}
/** Merkedager for en dato (YYYY-MM-DD): [{name, short, kind}] */
const merkedag = d => d ? (merkedagerYear(+d.slice(0, 4))[d] || []) : [];
/** Liten merkelapp til kalendere og grafer */
const mdHtml = (d, cls) => { const m = merkedag(d); return m.length ? `<span class="md ${m.some(x => x.kind === 'hd') ? 'hd' : m.some(x => x.kind === 'aften') ? 'aften' : 'handel'} ${cls || ''}" title="${esc(m.map(x => x.name).join(' · '))}">${esc(m.map(x => x.short).join(' · '))}</span>` : ''; };

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);
const num = v => { if(v === '' || v == null) return null; const n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
function toast(msg){ const t = document.createElement('div'); t.className='toast'; t.textContent=msg; document.body.appendChild(t); setTimeout(()=>t.remove(), 2600); }

/* ---------- lagring: delt database, ellers lokalt på enheten ---------- */
const S = { waste:[], orders:[], counts:[], invoices:[], slips:[], audits:[], settings:null, itemcfg:{ov:{}}, brand:null, ready:false, mode:'connecting', canWrite:true, canManage:true, me:null };
let DB = null;
const LS_KEY = 'ac-dispo-v1';
function defaultSettings(){
  const sup = {};
  SEED.suppliers.forEach(s => sup[s.code] = {name:s.name, days:s.days, wd:s.wd, interval:s.interval, lead:s.lead, safety:s.safety, fees:s.fees, notes:s.notes});
  return { suppliers:sup, expectedSales:null, freq:{...FREQ_DEFAULT}, weeks: SEED.weeks.map(w => ({wk:w[0], from:w[1], sales:w[2]})) };
}
function localLoad(){ try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch(e){ return {}; } }
function localSave(){ try { localStorage.setItem(LS_KEY, JSON.stringify({waste:S.waste, orders:S.orders, counts:S.counts, settings:S.settings, itemcfg:S.itemcfg, brand:S.brand})); } catch(e){} }

async function api(method, path, body){
  const res = await fetch(path, {method, headers: body !== undefined ? {'Content-Type':'application/json'} : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials:'same-origin'});
  if (res.status === 401){ if (EMBED){ embedPost({type: 'dispo:expired'}); throw {code:'auth', message: 'Økten er utløpt.'}; } location.href = '/login?next=/app'; throw {code:'auth'}; }
  const j = await res.json().catch(() => ({}));
  if (res.status === 402 && j.credit) creditNotice(j.error);
  if (j.mfa && typeof window.onMfaNeeded === 'function') window.onMfaNeeded(j.mfa);
  if (!res.ok) throw {code: res.status === 403 ? 'forbidden' : 'http', status: res.status, message: j.error || 'Kunne ikke lagre.', needPassword: !!j.needPassword, locked: !!j.locked, what: j.what || '', mfa: j.mfa || ''};
  return j;
}
/** Claude-kontoen er tom for kreditt: varsel øverst med lenke til påfylling i Claude Console. Vises én gang til det lukkes. */
const CREDIT_URL = 'https://platform.claude.com/settings/billing';
const CREDIT_ERR = 'Ikke lest – Claude-kontoen er tom for kreditt.';
/** Det som stoppet på grunn av tom kreditt, og som «Fortsett» kjører på nytt etter påfylling. */
let creditRetry = null;
/** Fakturaer som stoppet på kreditt – også de som feilet før denne meldingen fantes («credit balance is too low», HTTP 400). */
const isCreditStuck = v => !!v.err && !v.inv && (!!v.ttx || !!v.fileId) && /kreditt|credit/i.test(v.err);
/** Dokumentet i Tripletex en rad gjelder. Eldre rader har bare «si:123» og navnet. */
const ttxDocOf = v => { if (v.doc) return v.doc; const [kind, id] = String(v.ttx || '').split(':'); const nm = String(v.name || '').replace(/^Tripletex:\s*/, '').split(' · '); return kind && +id ? {kind, id: +id, supName: nm[0] || '', invoiceNo: nm[1] || ''} : null; };
function setCreditRetry(fn){ creditRetry = fn; const b = document.getElementById('creditGo'); if (b) b.hidden = !fn; }
function creditNotice(msg){
  if (document.getElementById('creditbar')) return;
  const d = document.createElement('div'); d.id = 'creditbar'; d.className = 'creditbar'; d.setAttribute('role', 'alert');
  d.innerHTML = `<div><b>Tom for kreditt hos Claude.</b> <span>${esc(msg || 'Fakturalesing og AI-hjelp virker ikke før det er fylt på.')}</span></div>
    <div class="row" style="gap:8px;flex-wrap:nowrap"><a class="btn primary sm" href="${CREDIT_URL}" target="_blank" rel="noopener noreferrer">1. Fyll på kreditt</a><button class="btn primary sm" id="creditGo" ${creditRetry ? '' : 'hidden'}>2. Fortsett</button><button class="btn sm" id="creditClose" aria-label="Lukk">Lukk</button></div>
    <div class="small" style="flex-basis:100%;opacity:.8"><span>Lenken går til Claude Console (gjelder Restoq sin Claude-konto, krever Admin- eller Billing-tilgang).</span> <span translate="no">${CREDIT_URL.replace('https://', '')}</span></div>`;
  document.body.appendChild(d); d.querySelector('#creditClose').onclick = () => d.remove();
  // «Fortsett»: kjør det som stoppet på nytt. Er kreditten fortsatt tom, kommer varselet tilbake.
  d.querySelector('#creditGo').onclick = () => { const f = creditRetry; creditRetry = null; d.remove(); if (f) f(); };
}
/* ---- Når serveren ikke svarer (HTTP 502/503/504 uten svar fra Restoq): vent til den er oppe og finn ut hvorfor ---- */
const isOutage = e => !!e && (e instanceof TypeError || ([502, 503, 504].includes(e.status) && (!e.message || e.message === 'Kunne ikke lagre.')));
async function waitForServer(maxMs = 120000){
  const end = Date.now() + maxMs;
  while (Date.now() < end){
    try { const r = await fetch('/api/health', {cache: 'no-store', credentials: 'same-origin'}); if (r.ok){ const j = await r.json().catch(() => null); if (j && j.ok) return true; } } catch(e){}
    await new Promise(res => setTimeout(res, 3000));
  }
  return false;
}
/** Forklaring på hvorfor en forespørsel som startet ved t0 (ISO-tid) ble avbrutt. retry: om det er vits å prøve igjen med en gang. */
async function outageReason(t0, status){
  if (!(await waitForServer())) return {retry: false, kind: 'down', text: 'Serveren svarer ikke etter 2 minutter. Sjekk status under Events og Logs i Render.'};
  let r = null; try { r = (await api('GET', '/api/health/why?since=' + encodeURIComponent(t0))).restart; } catch(e){}
  if (!r) return {retry: true, kind: 'net', text: `Render svarte ikke i tide (HTTP ${status || 502}), men serveren startet ikke på nytt – trolig et kortvarig brudd.`};
  if (r.reason === 'deploy') return {retry: true, kind: 'deploy', text: 'Avbrutt fordi Restoq ble oppdatert til en ny versjon mens fakturaen ble lest.'};
  if (r.reason === 'restart') return {retry: true, kind: 'restart', text: 'Avbrutt fordi Render startet serveren på nytt (dvale eller omstart) mens fakturaen ble lest.'};
  const j = (r.jobs || [])[0] || {}; const mb = j.bytes ? Math.round(j.bytes / 104857.6) / 10 : null;
  return {retry: true, kind: 'crash', text: 'Avbrutt fordi serveren stoppet uventet – mest sannsynlig gikk den tom for minne' + (mb != null || r.peakRssMb ? ` (${[mb != null ? `fila var ${mb} MB` : '', r.peakRssMb ? `høyeste minnebruk ${r.peakRssMb} MB` : ''].filter(Boolean).join(', ')})` : '') + '. Gratis- og Starter-planen på Render har 512 MB minne.'};
}
/** Kjører et API-kall; blir det avbrutt av en omstart, forklarer vi hvorfor og prøver én gang til. */
async function apiWithRecovery(method, path, body, onNote){
  const t0 = new Date().toISOString();
  try { return await api(method, path, body); }
  catch(e1){
    if (!isOutage(e1)) throw e1;
    const w1 = await outageReason(t0, e1.status);
    if (!w1.retry) throw {status: e1.status || 0, message: w1.text, outage: w1.kind};
    if (onNote) onNote(w1.text + ' Prøver igjen …');
    const t1 = new Date().toISOString();
    try { return await api(method, path, body); }
    catch(e2){
      if (!isOutage(e2)) throw e2;
      const w2 = await outageReason(t1, e2.status);
      throw {status: e2.status || 0, outage: w2.kind, message: w2.text + (w2.kind === 'crash' ? ' Det skjedde to ganger – fakturaen er trolig for stor for serverens minne (Render Standard har 2 GB).' : ' Prøv igjen.')};
    }
  }
}
/** Kjører en forespørsel som endrer noe i et annet system (Tripletex, Planday). Krever serveren passord, spør vi og prøver igjen. */
function withPassword(run, opts = {}){
  return run(undefined).catch(e => {
    if (!e || !e.needPassword || e.locked) throw e;
    return new Promise((resolve, reject) => {
      const ask = (msg, first) => modal(`<h3>Bekreft med passord</h3>
        ${opts.sign ? `<div class="small muted"><span>Signer med passordet ditt til Restoq. Endringen logges med navnet ditt og tidspunkt.</span>${e.what ? ` <span translate="no">(${esc(e.what)})</span>` : ''}</div>` : `<div class="small muted">Dette endrer data i et annet system${e.what ? ` (${esc(e.what)})` : ''}. Skriv inn passordet ditt til Restoq for å godkjenne.</div>`}
        ${first ? '' : `<div class="note bad small"><div>${esc(msg)}</div></div>`}
        <label class="f">Passord<input type="password" id="pwConfirm" autocomplete="current-password"></label>
        <div class="small muted">Logger du inn med Google og har ikke eget passord? <a href="/bytt-passord">Velg et passord</a>.</div>
        <div class="row" style="justify-content:flex-end"><button class="btn" id="pwCancel">Avbryt</button><button class="btn primary" id="pwOk">${opts.sign ? 'Signer' : 'Godkjenn og send'}</button></div>`, m => {
          const inp = m.querySelector('#pwConfirm'); setTimeout(() => inp.focus(), 0);
          const go = async () => { const b = m.querySelector('#pwOk'); b.disabled = true; try { const r = await run(inp.value); closeModal(); resolve(r); } catch(err){ if (err && err.needPassword && !err.locked){ ask(err.message, false); } else { closeModal(); reject(err); } } };
          m.querySelector('#pwOk').onclick = go; inp.onkeydown = ev => { if (ev.key === 'Enter') go(); };
          m.querySelector('#pwCancel').onclick = () => { closeModal(); reject({message: 'Avbrutt – ingenting ble sendt.'}); };
        });
      ask('', true);
    });
  });
}
const store = {
  async put(col, id, data){
    data = JSON.parse(JSON.stringify(data));
    if (MODE_API){ try { await api('PUT', `/api/data/${col}/${encodeURIComponent(id)}`, data); } catch(e){ handleWriteErr(e); throw e; } upsertLocal(col, id, data); lastLocalWrite = Date.now(); render(); return; }
    if (DB){ try { await DB.collection(col).doc(id).set(data); } catch(e){ handleWriteErr(e); throw e; } }
    else { upsertLocal(col, id, data); localSave(); render(); }
  },
  async del(col, id){
    if (MODE_API){ try { await api('DELETE', `/api/data/${col}/${encodeURIComponent(id)}`); } catch(e){ handleWriteErr(e); throw e; } if (col !== 'config') S[col] = S[col].filter(x => x.id !== id); lastLocalWrite = Date.now(); render(); return; }
    if (DB){ try { await DB.collection(col).doc(id).delete(); } catch(e){ handleWriteErr(e); throw e; } }
    else { if (col === 'config') return; S[col] = S[col].filter(x => x.id !== id); localSave(); render(); }
  }
};
function upsertLocal(col, id, data){
  if (col === 'config'){ if (id === 'settings') S.settings = data; if (id === 'items') S.itemcfg = data; if (id === 'brand') S.brand = data; if (id === 'kapasitet') S.kap = data; return; }
  const arr = S[col]; const i = arr.findIndex(x => x.id === id); const rec = {...data, id};
  if (i >= 0) arr[i] = rec; else arr.push(rec);
}
let lastLocalWrite = 0;
function handleWriteErr(e){
  if (e && (e.code === 'forbidden' || e.code === 'http')){ toast(e.message || 'Kunne ikke lagre.'); return; }
  if (e && e.code === 'auth') return;
  if (e && e.code === 'invalid_argument'){ S.canWrite = false; toast('Du har bare lesetilgang. Be eier om å gi deg Bidragsyter-tilgang.'); render(); }
  else if (e && e.code === 'quota_exceeded'){ toast('Databasen er full. Eksporter og slett gamle data under Innstillinger.'); }
  else toast('Kunne ikke lagre. Sjekk nettet og prøv igjen.');
}
function applyDocs(d){
  S.waste = d.waste || []; S.orders = d.orders || []; S.counts = d.counts || []; S.invoices = d.invoices || []; S.slips = d.slips || []; S.adjust = d.adjust || []; S.expiry = d.expiry || []; S.audits = (d.audits || []).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  (d.config || []).forEach(c => { const {id, ...data} = c; if (id === 'settings') S.settings = data; if (id === 'items') S.itemcfg = data; if (id === 'brand') S.brand = data; if (id === 'kapasitet') S.kap = data; if (id === 'planday') S.planday = data; if (id === 'ttxinbox') S.ttxinbox = data; if (id === 'accounting') S.accounting = data; });
  S.weather = (d.weather || []).find(x => x.id === 'days') || null;
}
/* ---- Koblinger til andre systemer: grønt lys når de er koblet til ---- */
function integrationList(){
  const I = S.integrations || {}; const out = [];
  const ago = t => { if (!t) return ''; const h = (Date.now() - new Date(t)) / 36e5; return h < 1 ? 'nettopp' : h < 24 ? `${Math.round(h)} t siden` : `${Math.round(h / 24)} d siden`; };
  const pd = I.planday || {};
  out.push({key: 'planday', name: 'Planday', what: 'Omsetning og plan', state: pd.connected ? (pd.error ? 'err' : (pd.lastSync && (Date.now() - new Date(pd.lastSync)) > 36 * 36e5 ? 'warn' : 'ok')) : pd.available ? 'off' : 'na',
    note: pd.connected ? (pd.error ? pd.error : pd.lastSync ? `Hentet ${ago(pd.lastSync)}` : 'Koblet til') : pd.available ? 'Ikke koblet til' : 'Ikke aktivert ennå'});
  const ac = I.accounting || {};
  out.push({key: 'accounting', name: 'Regnskap', what: ac.system || 'Tripletex', state: ac.connected ? 'ok' : ac.available ? 'off' : 'na', note: ac.connected ? 'Koblet til' : ac.available ? 'Ikke koblet til' : 'Venter på godkjent integrasjon'});
  const pos = I.pos || {};
  out.push({key: 'pos', name: 'Kassesystem', what: 'Salg fra kassen', state: pos.connected ? 'ok' : 'na', note: pos.connected ? 'Koblet til' : 'Kommer'});
  if (I.easytable){ const et = I.easytable; out.push({key: 'easytable', name: 'Easytable', what: 'Bookinger', state: et.connected ? (et.error ? 'err' : (et.lastSync && (Date.now() - new Date(et.lastSync)) > 36 * 36e5 ? 'warn' : 'ok')) : 'off', note: et.connected ? (et.error ? et.error : et.lastSync ? `Hentet ${ago(et.lastSync)}` : 'Koblet til') : 'Ikke koblet til'}); }
  const cl = I.claude || {};
  out.push({key: 'claude', name: 'Fakturalesing', what: 'Claude', state: cl.connected ? 'ok' : 'na', note: cl.connected ? 'Aktiv' : 'Ikke aktivert'});
  // Det som er live først, det som ikke er live alltid lengst til høyre
  const rank = {ok: 0, warn: 1, err: 2, off: 3, na: 4};
  return out.map((x, i) => ({...x, i})).sort((a, b) => rank[a.state] - rank[b.state] || a.i - b.i);
}
const dotHtml = st => `<span class="idot ${st}" aria-hidden="true"></span>`;
const STATE_TXT = {ok: 'Koblet til', warn: 'Koblet til – ikke oppdatert', err: 'Feil', off: 'Ikke koblet til', na: 'Ikke tilgjengelig'};
/** Statuslamper i topplinjen, ved siden av «Koblet til server»: Planday, regnskap (Tripletex) og kassen (Katria).
 *  Vises for administrator, leder og dem med P/L-tilgang. Trykk åpner innstillingene (for dem som kan endre dem). */
function headerLamps(){
  const el = document.getElementById('hLamps'); if (!el) return;
  const show = MODE_API && S.ready && !PL_ONLY && (PERMS.admin || S.canManage || (BOOT && BOOT.pl));
  if (!show){ el.className = 'hlamps hide'; el.innerHTML = ''; return; }
  if (!KATRIA && (PERMS.admin || (BOOT && BOOT.pl))) loadKatria();
  const I = integrationList(); const by = k => I.find(x => x.key === k);
  const L = [];
  const pd = by('planday'); if (pd) L.push({name: 'Planday', sys: 'Planday', state: pd.state, note: pd.note});
  const ac = by('accounting'); if (ac) L.push({name: 'Regnskap', sys: ((S.integrations || {}).accounting || {}).system || 'Tripletex', state: ac.state, note: ac.note});
  let ks = 'off', kn = 'Ikke koblet til';
  if (KATRIA && (KATRIA.lastOk || KATRIA.lastError)){ const failed = KATRIA.lastError && (!KATRIA.lastOk || KATRIA.lastRun > KATRIA.lastOk); const stale = KATRIA.lastOk && Date.now() - new Date(KATRIA.lastOk) > 6 * 36e5; ks = failed ? 'err' : stale ? 'warn' : 'ok'; kn = failed ? KATRIA.lastError : `Hentet ${new Date(KATRIA.lastOk).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}`; }
  else { const pos = by('pos'); if (pos && pos.state === 'ok'){ ks = 'ok'; kn = pos.note; } }
  L.push({name: 'Kasse', sys: 'Katria', state: ks, note: kn});
  const tag = S.canManage ? 'a href="#oppsett"' : 'span';
  el.className = 'hlamps';
  el.innerHTML = L.map(x => `<${tag} class="hlamp ${x.state}" title="${esc(x.name)} (${esc(x.sys)}): ${esc(x.note || STATE_TXT[x.state])}" aria-label="${esc(x.name)}: ${esc(STATE_TXT[x.state])}">${dotHtml(x.state)}<span>${esc(x.name)}</span></${S.canManage ? 'a' : 'span'}>`).join('');
}
let plandayAutoTried = false, inboxAutoTried = false;
async function apiLoad(first){
  try {
    const j = await api('GET', '/api/data');
    applyDocs(j.docs); S.me = j.me; S.features = j.features || {}; S.integrations = j.integrations || {}; S.canManage = !!j.me.canManage; S.canWrite = j.me.canWrite !== false; S.mode = 'shared'; S.ready = true;
  } catch(e){ if (e && e.code === 'auth') return; S.mode = 'error'; S.ready = true; }
  const acI = (S.integrations || {}).accounting;
  if (!inboxAutoTried && acI && acI.connected && acI.inboxAuto !== false && (!acI.lastInbox || Date.now() - new Date(acI.lastInbox) > 12 * 36e5)){ inboxAutoTried = true; api('POST', '/api/tripletex/inbox', {}).then(r => { if (r && (r.imported || r.linked)){ toast(`${r.imported} nye fakturaer fra bilagsmottaket i regnskapet.`); apiLoad(false); } }).catch(() => {}); }
  const pdI = (S.integrations || {}).planday;
  if (!plandayAutoTried && pdI && pdI.connected && (!pdI.lastSync || Date.now() - new Date(pdI.lastSync) > 12 * 36e5)){ plandayAutoTried = true; api('POST', '/api/planday/sync', {}).then(() => apiLoad(false)).catch(() => {}); }
  // Ikke tegn siden på nytt midt i skriving, i en dialog eller i innstillingene
  const ae = document.activeElement; const busy = !first && ((ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) || LAYER().innerHTML || view === 'oppsett' || countDirty || countSaving);
  if (!busy) render(); else renderTabs(C ? C.items.filter(r => r.status === 'bestill').length : 0);
}
async function connect(){
  // Bare P/L-tilgang: ingen lagerdata hentes (serveren ville avvist det) – bare P/L-modulen vises
  if (PL_ONLY){ S.me = {name: BOOT.name, email: BOOT.email, org: BOOT.org}; S.canManage = false; S.features = {}; S.mode = 'shared'; S.ready = true;
    // Logo, farger og kapasitet (serveren sender bare disse til brukere uten Restoq-tilgang)
    try { const j = await api('GET', '/api/data'); ((j.docs || {}).config || []).forEach(c => { const {id, ...data} = c; if (id === 'brand') S.brand = data; if (id === 'kapasitet') S.kap = data; }); applyBrand && applyBrand(); } catch(e){}
    render(); return; }
  if (MODE_API){
    await apiLoad(true);
    setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - lastLocalWrite > 3000) apiLoad(false); }, 20000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') apiLoad(false); });
    return;
  }
  let db = null;
  try { if (window.claude && window.claude.use) db = await window.claude.use('db'); } catch(e){ db = null; }
  if (!db){ startLocal(); return; }
  DB = db;
  try { const u = await window.claude.use('user'); if (u && u.can){ const w = await u.can('data.write'); if (w === false) S.canWrite = false; } } catch(e){}
  let pending = 4; const timer = setTimeout(() => { if (!S.ready){ S.mode='slow'; S.ready = true; render(); } }, 10000);
  const done = () => { if (--pending <= 0 && !S.ready){ clearTimeout(timer); S.ready = true; S.mode='shared'; render(); } };
  const sub = (col) => { let first = true;
    DB.collection(col).onSnapshot(snap => { S[col] = snap.docs.map(d => ({...d.data(), id:d.id})); if (first && !snap.metadata.fromCache){ first=false; done(); } if (S.ready){ S.mode='shared'; render(); } },
      err => { S.mode = 'error'; S.ready = true; render(); }); };
  ['waste','orders','counts'].forEach(sub);
  let firstCfg = true;
  DB.collection('config').onSnapshot(snap => {
    snap.docs.forEach(d => { if (d.id === 'settings') S.settings = d.data(); if (d.id === 'items') S.itemcfg = d.data(); if (d.id === 'brand') S.brand = d.data(); });
    if (firstCfg && !snap.metadata.fromCache){ firstCfg = false; done(); }
    if (S.ready) render();
  }, () => { S.mode='error'; S.ready = true; render(); });
}
function startLocal(){
  const L = localLoad();
  S.waste = L.waste || []; S.orders = L.orders || []; S.counts = L.counts || []; S.settings = L.settings || null; S.itemcfg = L.itemcfg || {ov:{}}; S.brand = L.brand || null;
  S.mode = 'local'; S.ready = true; render();
}
const SET = () => { const s = S.settings || defaultSettings(); if (!s.freq) s.freq = {...FREQ_DEFAULT}; if (!s.suppliers) s.suppliers = {}; if (!s.weeks) s.weeks = []; return s; };
const freqFor = (set, stor) => { const f = set.freq && set.freq[stor]; return f > 0 ? f : (FREQ_DEFAULT[stor] || 7); };
const BRAND_DEFAULT = {accent:'#D2372B', head:'#141A18', logo:null};
const BRAND = () => { const b = S.brand || {}; return {accent:b.accent||BRAND_DEFAULT.accent, head:b.head||BRAND_DEFAULT.head, logo:b.logo||null}; };
const inkFor = hex => { const h = (hex||'#000').replace('#',''); const r = parseInt(h.substr(0,2),16), g = parseInt(h.substr(2,2),16), b = parseInt(h.substr(4,2),16); return (0.299*r + 0.587*g + 0.114*b) > 160 ? '#141A18' : '#FFFFFF'; };
function applyBrand(){
  const b = BRAND(); const root = document.documentElement.style;
  root.setProperty('--brand', b.accent); root.setProperty('--head', b.head); root.setProperty('--head-ink', inkFor(b.head));
  const lg = $('#hLogo'), tt = $('#hTitle');
  const pw = $('#hSub');
  // Topplinje: logo – firmanavn – powered by Restoq
  const name = (S.brand && S.brand.name) || (S.me && S.me.org) || '';
  if (b.logo){ lg.src = b.logo; lg.alt = name || 'Logo'; lg.setAttribute('translate','no'); lg.classList.remove('hide'); } else lg.classList.add('hide');
  tt.textContent = name || 'Restoq'; tt.classList.remove('hide');
  pw.classList.toggle('hide', !name && !b.logo);
  document.title = name ? name + ' – Restoq' : 'Restoq';
}
/* foreslå firmafarger fra logoen: vanligste mørke/fargesterke tone */
function colorsFromImage(img){
  const c = document.createElement('canvas'); const n = 64; c.width = n; c.height = n; const x = c.getContext('2d'); x.drawImage(img, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data; const bins = {};
  for (let i = 0; i < d.length; i += 4){ if (d[i+3] < 128) continue; const r = d[i]>>4, g = d[i+1]>>4, b = d[i+2]>>4; const k = (r<<8)|(g<<4)|b; bins[k] = (bins[k]||0) + 1; }
  const list = Object.entries(bins).map(([k,cnt]) => { k = +k; const r = ((k>>8)&15)*17, g = ((k>>4)&15)*17, b = (k&15)*17; const mx = Math.max(r,g,b), mn = Math.min(r,g,b); return {r,g,b,cnt, sat: mx ? (mx-mn)/mx : 0, lum: 0.299*r+0.587*g+0.114*b}; });
  const hex = o => '#' + [o.r,o.g,o.b].map(v => v.toString(16).padStart(2,'0')).join('');
  const notWhite = list.filter(o => o.lum < 235);
  const head = [...notWhite].sort((a,b) => b.cnt - a.cnt)[0];
  const accent = [...notWhite].filter(o => o.sat > .35 && o.lum > 40 && (!head || Math.abs(o.lum-head.lum) + Math.abs(o.r-head.r) > 40)).sort((a,b) => b.cnt*b.sat - a.cnt*a.sat)[0];
  return {head: head ? hex(head) : null, accent: accent ? hex(accent) : (head ? hex(head) : null)};
}
async function saveSettings(s){ await store.put('config','settings', s); }
async function saveItemCfg(c){ await store.put('config','items', c); }

/* ---------- varer (basisliste + justeringer + nye varer) ---------- */
function getItems(){
  const ov = (S.itemcfg && S.itemcfg.ov) || {};
  const list = BASE_ITEMS.map(b => ({...b, ...(ov[b.id] || {})}));
  Object.values(ov).forEach(o => { if (o.custom && !BASE_ITEMS.find(b => b.id === o.id)) list.push({h100:0, b13:0, b6:0, ...o}); });
  list.forEach(i => { if (i.stor && !STORES.includes(i.stor)) i.stor = storFix(i.stor); });
  return list.filter(i => !i.removed);
}
/** Dato for første fullførte telling (startbeholdningen). Varemottak og fakturaer på eller før denne datoen er med i de talte antallene og regnes ikke inn i beholdningen. */
const firstCountDate = () => S.counts.filter(c => c.status === 'fullført' && c.date).map(c => c.date).sort()[0] || null;
/** Varer importert uten leverandør samles under en plassholder-leverandør og kobles til riktig leverandør senere (Varer → «Koble til leverandør»). */
const NO_SUP = 'UTEN';
/** Leverandørens fulle navn (koden hvis navnet mangler) */
const supNm = c => (SET().suppliers[c] || {}).name || c || '';
/** Id for en vare: finnes varen allerede hos leverandøren med samme varenummer, brukes den (kan ha en annen id, f.eks. «UTEN-…» etter kobling). */
function itemIdFor(sup, no, cfg){
  const n = normNo(no);
  if (n){ const ex = getItems().find(i => i.sup === sup && normNo(i.no) === n); if (ex) return ex.id;
    const ov = (cfg && cfg.ov) || {}; const k = Object.keys(ov).find(id => ov[id] && !ov[id].removed && ov[id].sup === sup && normNo(ov[id].no) === n); if (k) return k; }
  return sup + '-' + String(no || '').replace(/[^A-Za-z0-9]/g, '');
}
const isNoSup = c => c === NO_SUP;
const realSupCodes = set => Object.keys(set.suppliers || {}).filter(c => !isNoSup(c));
function ensureNoSup(set){ if (!set.suppliers[NO_SUP]) set.suppliers[NO_SUP] = {name: 'Uten leverandør', placeholder: true, orgnr: '', wd: [], days: '', interval: 7, lead: 1, safety: 2, notes: 'Varer importert uten leverandør. Koble dem til riktig leverandør under Varer.', fees: '', contacts: []}; return set; }

/* ---------- beregningsmotor (samme logikk som Excel-arket) ---------- */
/** Omsetningsplan fra Planday for de neste 7 dagene (× matandel). null hvis ikke slått på eller ingen plan. */
function plandayWeekPlan(set){
  const pl = set.planday || {}; const days = (S.planday && S.planday.days) || {};
  if (!pl.useForSales) return null;
  let sum = 0, n = 0; const t = todayStr();
  for (let i = 0; i < 7; i++){ const d = days[addDays(t, i)]; if (d && d.plan != null){ sum += d.plan; n++; } }
  if (!n) return null;
  return Math.round(sum * (pl.foodShare > 0 ? pl.foodShare : 100) / 100);
}
function expectedSales(set){
  if (set.expectedSales) return set.expectedSales;
  const pw = plandayWeekPlan(set); if (pw) return pw;
  const w = [...set.weeks].sort((a,b) => a.from < b.from ? -1 : 1).slice(-4);
  return w.length ? w.reduce((s,x) => s + x.sales, 0) / w.length : 100000;
}
function avg13(set){ const w = [...set.weeks].sort((a,b)=>a.from<b.from?-1:1).slice(-13); return w.length ? w.reduce((s,x)=>s+x.sales,0)/w.length : 0; }
function nextDelivery(code, fromStr){
  const s = SET().suppliers[code]; const lead = Math.ceil(s.lead || 1); const wd = s.wd && s.wd.length ? s.wd : null;
  let d = addDays(fromStr, lead);
  if (!wd) return d;
  for (let i = 0; i < 21; i++){ if (wd.includes(pd(d).getDay())) return d; d = addDays(d, 1); }
  return addDays(fromStr, lead);
}
function compute(){
  const set = SET(); const today = todayStr(); const sales = expectedSales(set);
  const done = S.counts.filter(c => c.status === 'fullført').sort((a,b) => a.date < b.date ? 1 : (a.date > b.date ? -1 : (b.ts||0)-(a.ts||0)));
  const cur = done[0] || null, prev = done[1] || null;
  const rcv = []; const open = {};
  S.orders.forEach(o => (o.lines||[]).forEach(l => {
    if (o.status === 'mottatt') rcv.push({id:l.id, date:o.deliveryDate, qty: l.recv != null ? l.recv : l.qty, exp: l.exp || null});
    else if (o.status === 'bestilt') open[l.id] = (open[l.id]||0) + (l.qty||0);
  }));
  // Bare bevegelser ETTER tellingsdatoen telles: varer mottatt (og fakturert) på eller før tellingen er allerede med i de talte antallene.
  const sumIn = (arr, id, after, upTo) => arr.reduce((s,x) => s + ((x.id === id || x.itemId === id) && x.date && x.date > after && (!upTo || x.date <= upTo) ? (x.qty||0) : 0), 0);
  const wasteArr = S.waste.map(w => ({id:w.itemId, date:w.date, qty:w.qty}));
  // Siste manuelle bestandsendring per vare (signert med passord). Brukes som utgangspunkt hvis den er nyere enn tellingen.
  const lastAdj = {}; (S.adjust || []).forEach(a => { const o = lastAdj[a.itemId]; if (!o || a.date > o.date || (a.date === o.date && (a.ts||0) > (o.ts||0))) lastAdj[a.itemId] = a; });
  const res = getItems().map(it => {
    const sp = set.suppliers[it.sup] || {interval:7, lead:1, safety:2};
    const cl = cur && cur.lines ? cur.lines[it.id] : null;
    const counted = cl && cl.q != null && cl.q !== '';
    const r = {...it, countDate: counted ? cur.date : null, stockAtCount: counted ? cl.q : 0, expiry: counted && cl.exp ? cl.exp : null};
    const adj = lastAdj[it.id];
    if (adj && (!counted || adj.date > cur.date || (adj.date === cur.date && (adj.ts||0) > (cur.ts||0)))){ r.countDate = adj.date; r.stockAtCount = Number(adj.qty) || 0; r.adjusted = adj; }
    // faktisk forbruk mellom de to siste tellingene
    r.actual100 = null;
    if (counted && prev && prev.lines && prev.lines[it.id] && prev.lines[it.id].q != null && prev.lines[it.id].q !== '' && cur.sales > 0){
      const u = Math.max(0, prev.lines[it.id].q + sumIn(rcv, it.id, prev.date, cur.date) - sumIn(wasteArr, it.id, prev.date, cur.date) - cl.q);
      r.actualUsage = u; r.actual100 = u / (cur.sales / 1e5);
    }
    r.usageSource = it.manual != null && it.manual !== '' ? 'manuell' : (r.actual100 > 0 ? 'telling' : 'innkjøp');
    r.usageWeek = r.usageSource === 'manuell' ? Number(it.manual) : (r.actual100 > 0 ? r.actual100 : (it.h100||0)) * sales / 1e5;
    r.daysSince = r.countDate ? Math.max(0, daysBetween(r.countDate, today)) : 0;
    r.wasteSince = r.countDate ? sumIn(wasteArr, it.id, r.countDate) : 0;
    r.usedSince = r.countDate ? r.usageWeek / 7 * r.daysSince : 0;
    r.rcvSince = r.countDate ? sumIn(rcv, it.id, r.countDate) : 0;
    r.stockNow = Math.max(0, r.stockAtCount - r.wasteSince - r.usedSince + r.rcvSince);
    r.open = open[it.id] || 0;
    r.avail = r.stockNow + r.open;
    r.cover = r.usageWeek > 0 ? r.avail / (r.usageWeek / 7) : null;
    r.runsOut = r.cover != null ? addDays(today, Math.floor(r.cover)) : null;
    // Utløpsdatoer fra varemottak etter tellingen teller også (tidligste dato vinner)
    const rx = rcv.filter(x => x.id === it.id && x.exp && (!r.countDate || x.date >= r.countDate)).map(x => x.exp);
    // … og utløpsdatoer registrert med skanner-appen (Restoq Skann), til partiet er merket som brukt opp
    (S.expiry || []).forEach(x => { if (x.itemId === it.id && !x.done && x.exp && (!r.countDate || x.date >= r.countDate)) rx.push(x.exp); });
    if (rx.length) r.expiry = [r.expiry, ...rx].filter(Boolean).sort()[0];
    r.daysToExp = r.expiry ? daysBetween(today, r.expiry) : null;
    // Bestillingssyklus: så sjelden som lagertypen tilsier, men aldri oftere enn leverandøren leverer
    r.freq = freqFor(set, it.stor);
    r.cycle = Math.max(sp.interval||0, r.freq);
    const horizon = r.cycle + (sp.lead||0) + (sp.safety||0);
    r.horizon = it.shelf > 0 ? Math.min(it.shelf, horizon) : horizon;
    r.target = r.usageWeek / 7 * r.horizon;
    // Bestillingspunkt: må varen fylles på før neste mulige levering?
    r.reorderPoint = r.usageWeek / 7 * ((sp.interval||0) + (sp.lead||0) + (sp.safety||0));
    const pack = it.pack > 0 ? it.pack : 1;
    const due = !r.countDate || r.avail < r.reorderPoint;
    r.sugg = it.active && due ? Math.ceil(Math.max(0, Math.max(r.target, r.reorderPoint) - r.avail) / pack - 1e-9) * pack : 0;
    r.sugg = Math.round(r.sugg * 100) / 100;
    r.suggNok = r.sugg * (it.price||0);
    if (!it.active) r.status = 'behov';
    else if (!r.countDate) r.status = 'tell';
    else if ((r.cover ?? Infinity) < (sp.lead||0) + (sp.interval||0)) r.status = 'bestill';
    else if ((r.cover ?? Infinity) < (sp.lead||0) + (sp.interval||0) + (sp.safety||0)) r.status = 'snart';
    else r.status = 'ok';
    r.wasteRisk = r.daysToExp != null && r.cover != null && r.daysToExp < Math.min(r.cover, r.stockNow / Math.max(r.usageWeek, 0.0001) * 7);
    r.value = r.stockNow * (it.price||0);
    return r;
  });
  // Teoretisk beholdning på en dato: forrige telling + mottatt − avskrevet − forventet forbruk
  const byIdR = Object.fromEntries(res.map(r => [r.id, r]));
  const theo = (id, d) => { const r = byIdR[id]; if (!r || !r.countDate) return null; const days = Math.max(0, daysBetween(r.countDate, d)); return Math.max(0, r.stockAtCount + sumIn(rcv, id, r.countDate, d) - sumIn(wasteArr, id, r.countDate, d) - (r.usageWeek || 0) / 7 * days); };
  return {items:res, cur, prev, sales, today, theo};
}
const STATUS = {bestill:['Bestill nå','p-bestill'], snart:['Snart','p-snart'], ok:['OK','p-ok'], tell:['Tell','p-tell'], behov:['Ved behov','p-behov']};
const pill = s => `<span class="pill ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const coverTxt = r => r.cover == null ? '<span class="muted">ingen forbruk</span>' : (r.cover > 365 ? '365+ d' : nf0.format(Math.floor(r.cover)) + ' d');
function coverBar(r){
  if (r.cover == null) return '';
  const pct = Math.min(100, r.cover / 30 * 100);
  const col = r.status === 'bestill' ? 'var(--red)' : r.status === 'snart' ? 'var(--amber)' : 'var(--green)';
  return `<div class="bar"><span style="width:${pct}%;background:${col}"></span></div>`;
}

/* ---------- navigasjon ---------- */
/* Menyen nederst: Oversikt · Dispo · Staff · P/L · Booking.
 * Dispo samler lager og innkjøp; inne i Dispo er det en egen meny (Oversikt · Bestill · Leverandører · Varer · Varekontroll · Avskrivning · Varetelling). */
const DISPO = [
  // Rekkefølgen følger varestrømmen: hvem vi kjøper fra → hva vi har → bestilling → mottak og kontroll → avskrivning.
  // Varetelling ligger som egen fane inne i Varer (#telling åpner den).
  ['dispo','Oversikt'], ['leverandorer','Leverandører'], ['varer','Varer'], ['bestill','Bestillinger'], ['faktura','Varemottak og kontroll'], ['svinn','Avskrivning'],
];
const DISPO_VIEWS = new Set(DISPO.map(x => x[0]).concat('telling'));
/* Personal: vaktplanen fra Planday og personalmodulen (kontroll mot arbeidsmiljøloven, ansattregister og kontraktsautomat;
 * koden lastes fra /app/personal-modul.js). Administratoren gir hver bruker tilgang til sidene hver for seg (Innstillinger → Brukere).
 * Egen meny inne i Personal når det er flere sider. */
const HR_PAGE = {hrkontroll: 'kontroll', hransatte: 'ansatte', hrkontrakt: 'kontrakt'};
const PERSONAL = [['staff','Vaktplan'], ['hrkontroll','Kontroll'], ['hransatte','Ansatte'], ['hrkontrakt','Kontraktsautomat']]
  .filter(([k]) => k === 'staff' ? !!(MODE_API && BOOT && BOOT.staffPlan) : !!(MODE_API && BOOT && BOOT.hr && BOOT.hrAccess && BOOT.hrAccess[HR_PAGE[k]]));
const PERSONAL_VIEWS = new Set(PERSONAL.map(x => x[0]).concat('staff'));
const TABS = [
  ['oversikt','Oversikt','<path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z"/>'],
  // Dispo: lager og innkjøp (krever Restoq-tilgang)
  ['dispo','Dispo','<path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5.2 5H21l-2 8H7.4l-.4 2H19v2H4.6l1.6-8L4 3H1V1h4.2z"/>'],
  // Personal: vaktplanen fra Planday (når Planday er koblet til; administratorer og ansatte med Staff-tilgang) og personalmodulen (administrator)
  ['staff','Personal','<path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/>'],
  // P/L-analyse: tilleggsmodul (koden lastes fra /app/pl-modul.js)
  ['pl','Økonomi','<path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM9 17H7v-7h2zm4 0h-2V7h2zm4 0h-2v-4h2z"/>'],
  // Easytable (bookingsystem): tilleggsmodul per kunde – bare for brukere med tilgang
  ['booking','Booking','<path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V9h14zM7 11h5v5H7z"/>'],
].filter(t => (t[0] !== 'booking' || (MODE_API && BOOT && BOOT.easytable === true)) && (t[0] !== 'staff' || (MODE_API && BOOT && BOOT.staff === true)) && (t[0] !== 'pl' || (MODE_API && BOOT && BOOT.pl === true)) && (!PL_ONLY || t[0] === 'pl') && (!NO_RESTOQ || t[0] !== 'dispo') && (!EMBED || t[0] === 'dispo'));
/** Varemottak ligger nå som egen fane inne i Varekontroll; gamle lenker til #mottak åpner den. */
let KTAB0 = null;
/** Varetelling ligger som egen fane inne i Varer; lenker til #telling åpner den. */
let VTAB0 = null;
/** Innstillinger har seksjoner; «oppsett:integrasjoner» åpner riktig seksjon */
let SETTAB0 = null;
const viewOf = v => { if (typeof v === 'string' && v.startsWith('oppsett:')){ SETTAB0 = v.slice(8); return 'oppsett'; } if (v === 'mottak'){ KTAB0 = 'mottak'; return 'faktura'; } if (v === 'telling'){ VTAB0 = 'telling'; return 'varer'; } if (v === 'staff' && MODE_API && BOOT && !BOOT.staffPlan && PERSONAL.length) return PERSONAL[0][0]; return v; };
const takeKtab = () => { if (KTAB0){ UI.kTab = KTAB0; KTAB0 = null; } if (VTAB0){ UI.vTab = VTAB0; VTAB0 = null; } };
/** Sider brukeren kan åpne: fanene + innstillinger o.l. (ikke uten Restoq-tilgang) */
const allowedView = v => EMBED ? (DISPO_VIEWS.has(v) || v === 'dispo' || (v === 'oppsett' && PERMS.admin)) : TABS.some(t => t[0] === v) || PERSONAL.some(t => t[0] === v) || (!NO_RESTOQ && !PL_ONLY && (DISPO_VIEWS.has(v) || ['oppsett', 'komigang', 'revisjon'].includes(v)));
const firstView = () => (TABS[0] && TABS[0][0]) || 'oversikt';
let view = PL_ONLY ? 'pl' : viewOf((location.hash || '#oversikt').slice(1));
if (!allowedView(view)) view = firstView();
function go(v){ if (PL_ONLY) v = 'pl'; v = viewOf(v); takeKtab(); if (!allowedView(v)) v = firstView(); view = v; if (location.hash !== '#'+v) history.replaceState(null,'','#'+v); $('#main').scrollTop = 0; if (EMBED) window.scrollTo(0, 0); render(); embedPageMsg(); }
/* LetME: siden i Dispo (LetMEs navn), høyden på innholdet og navigering fra LetME */
function embedPageMsg(){ if (!EMBED) return; const page = Object.keys(EMBED_PAGES).find(k => EMBED_PAGES[k] === view) || (view === 'varer' && UI && UI.vTab === 'telling' ? 'count' : null) || 'overview'; embedPost({type: 'dispo:page', page}); }
if (EMBED){
  let lastH = 0;
  const sendH = () => { const h = Math.ceil(document.documentElement.scrollHeight); if (Math.abs(h - lastH) > 2){ lastH = h; embedPost({type: 'dispo:height', height: h}); } };
  try { new ResizeObserver(sendH).observe(document.body); } catch(e){ setInterval(sendH, 1000); }
  window.addEventListener('load', sendH);
  window.addEventListener('message', e => {
    if (!EMBED_PARENTS.includes(e.origin) || !e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'letme:navigate' && EMBED_PAGES[e.data.page]) go(EMBED_PAGES[e.data.page]);
    if (e.data.type === 'letme:theme' && (e.data.mode === 'light' || e.data.mode === 'dark')) document.documentElement.setAttribute('data-theme', e.data.mode);
  });
  setTimeout(() => { embedPost({type: 'dispo:ready', venue: BOOT.org || ''}); embedPageMsg(); sendH(); }, 0);
}
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('#hHome'); if (!a) return; e.preventDefault(); try { if (typeof closeModal === 'function') closeModal(); if (typeof closeDrawer === 'function') closeDrawer(); } catch(_){} go('oversikt'); });
window.addEventListener('hashchange', () => { let v = PL_ONLY ? 'pl' : viewOf(location.hash.slice(1)); takeKtab(); if (v && !allowedView(v)) v = firstView(); if (v && v !== view){ view = v; render(); } });
if ($('#btnSettings')) $('#btnSettings').onclick = () => go('oppsett');

/* ---------- UI-tilstand (ikke lagret delt) ---------- */
const UI = { sup:'SG', delivery:null, draft:{}, showAll:false, ordSearch:'',
  cStore:'Kjøl', cSearch:'', cOnlyOpen:false, cClean:false, kTab: 'mottak',
  wItem:null, wSearch:'', wQty:'', wReason:REASONS[0], wDate:null, wComment:'',
  vSearch:'', vSup:'', vStore:'', vStatus:'', vSort:'cover', vDir:1, vActive:true };
try { UI.oh = localStorage.getItem('restoq.oh') || 'graf'; UI.ohPf = localStorage.getItem('restoq.ohpf') || 'diagram'; } catch(_){ UI.oh = 'graf'; UI.ohPf = 'diagram'; }
try { const d = JSON.parse(localStorage.getItem('ac-dispo-draft')); if (d) UI.draft = d; } catch(e){}
const saveDraft = () => { try { localStorage.setItem('ac-dispo-draft', JSON.stringify(UI.draft)); } catch(e){} };
takeKtab(); // fane fra adressen ved oppstart (#mottak, #telling)

let C = null; // siste beregning
function render(){
  const sync = $('#sync');
  const m = {connecting:['','Kobler til …'], shared:['ok', MODE_API ? 'Koblet til server' : 'Delt · lagres for alle'], local:['local','Lagres kun på denne enheten'], slow:['local','Venter på nett …'], error:['local', MODE_API ? 'Ingen kontakt med serveren' : 'Mistet forbindelsen']}[S.mode] || ['',''];
  sync.className = 'sync ' + m[0]; sync.lastElementChild.textContent = m[1] + (S.canWrite ? '' : ' · kun lesing');
  applyBrand(); headerLamps();
  if (!S.ready){ $('#view').innerHTML = '<div class="empty">Laster lagerdata …</div>'; renderTabs(0); return; }
  if (PL_ONLY && !(BOOT && BOOT.pl)){ renderTabs(0); $('#view').innerHTML = '<div class="card"><div class="empty">Resultatregnskapet (P/L) er ikke tilgjengelig for denne kunden akkurat nå. Ta kontakt med administratoren.</div></div>'; return; }
  C = compute();
  const nB = C.items.filter(r => r.status === 'bestill').length;
  renderTabs(nB);
  greetBar();
  const ae = document.activeElement; const keep = ae && ae.id ? {id:ae.id, s:ae.selectionStart, e:ae.selectionEnd} : null;
  ({hrkontroll: () => hrView('kontroll'), hransatte: () => hrView('ansatte'), hrkontrakt: () => hrView('kontrakt'), oversikt:vHome, dispo:vDispo, bestill:vBestill, mottak:vVarekontroll, telling:vVarerSide, booking:vBooking, staff:vStaff, svinn:vSvinn, varer:vVarerSide, faktura:vVarekontroll, oppsett:vOppsett, leverandorer:vLeverandorer, komigang:vKomigang, revisjon:vRevisjon, pl:() => (typeof vPL === 'function' ? vPL() : ($('#view').innerHTML = '<div class="empty">Laster P/L …</div>'))}[view] || vHome)();
  if (keep){ const el = document.getElementById(keep.id); if (el && el !== document.activeElement){ el.focus(); try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch(e){} } }
}
const nInv = () => S.invoices.filter(i => ['kontroll','avvik'].includes(i.status)).length;
/** Personal-sidene fra /app/personal-modul.js (lastes etter appen) */
const hrView = sub => (typeof vHR === 'function' ? vHR(sub) : ($('#view').innerHTML = '<div class="empty">Laster Personal …</div>'));
function renderTabs(nB){
  const openO = S.orders.filter(o => o.status === 'bestilt').length;
  const isOn = k => view === k || (k === 'dispo' && DISPO_VIEWS.has(view)) || (k === 'staff' && PERSONAL_VIEWS.has(view));
  $('#tabs').innerHTML = TABS.map(([k,l,p]) => `<button class="${isOn(k)?'on':''}" data-go="${k}" aria-label="${l}"><svg viewBox="0 0 24 24" fill="currentColor">${p}</svg>${l}${k==='dispo'&&nB?`<span class="badge">${nB}</span>`:''}</button>`).join('');
  // Menyen inne i Dispo (over innholdet), med samme merker som før
  let sub = $('#subnav'); if (!sub){ sub = document.createElement('nav'); sub.id = 'subnav'; sub.className = 'wrap subnav'; sub.setAttribute('aria-label', 'Dispo'); $('#view').before(sub); }
  const inP = PERSONAL_VIEWS.has(view) && PERSONAL.length > 1;
  sub.hidden = !DISPO_VIEWS.has(view) && !inP;
  sub.setAttribute('aria-label', inP ? 'Personal' : 'Dispo');
  if (inP) sub.innerHTML = PERSONAL.map(([k, l]) => `<button class="chip ${view === k ? 'on' : ''}" data-go="${k}"${view === k ? ' aria-current="page"' : ''}>${l}</button>`).join('');
  else if (!sub.hidden) sub.innerHTML = (MODE_API && S.canWrite !== false ? `<button class="chip" data-scanpair style="order:98;margin-left:auto" title="Koble telefonen til skanneren (nettleser eller appen Restoq Skann)">📱 Skanner</button>` : '') + `<button class="chip dtour-btn" data-dtour-start style="order:99;${MODE_API && S.canWrite !== false ? '' : 'margin-left:auto'}">Vis meg rundt</button>` + DISPO.map(([k, l]) => `<button class="chip ${view === k ? 'on' : ''}" data-go="${k}"${view === k ? ' aria-current="page"' : ''}>${l}${k==='bestill'&&nB?` <span class="num">${nB}</span>`:''}${k==='faktura'&&MODE_API&&nInv()?` <span class="num amber">${nInv()}</span>`:k==='faktura'&&openO?` <span class="num">${openO}</span>`:''}</button>`).join('');
  // Valgt fane synlig når fanelinja kan rulles (smale skjermer)
  const on = $('#tabs .on'); if (on && $('#tabs').scrollWidth > $('#tabs').clientWidth) on.scrollIntoView({block: 'nearest', inline: 'nearest'});
}
document.addEventListener('click', e => { if (e.target.closest('[data-ins-open]')) return; const g = e.target.closest('[data-go]'); if (g){ e.preventDefault(); if (g.dataset.valt){ UI.vAlt = g.dataset.valt; UI.vTab = 'varer'; UI.vSearch = ''; UI.vSup = ''; UI.vStatus = ''; } if (g.dataset.sup) UI.sup = g.dataset.sup; if (g.dataset.sup) UI.delivery = null; go(g.dataset.go); } });
const ro = () => S.canWrite ? '' : 'disabled';
const roM = () => S.canWrite && S.canManage ? '' : 'disabled';
const roNote = () => S.canWrite ? '' : `<div class="note warn">Du har bare lesetilgang. Eier må gi deg tilgang som Bidragsyter for at du skal kunne registrere.</div>`;

/* ───────── Leverandører: alle måtene å legge inn nye leverandører på, samlet øverst på siden ───────── */
function supAddOptionsHtml(nSup){
  if (!S.canManage || PL_ONLY) return '';
  const ai = !!S.features?.readInvoice;
  const ac = (S.integrations || {}).accounting || {};
  const opt = (icon, title, text, btn) => `<div class="supadd-opt"><div class="supadd-h"><span class="supadd-ic" aria-hidden="true">${icon}</span><b>${title}</b></div><div class="small muted">${text}</div><div class="supadd-btn">${btn}</div></div>`;
  const opts = [
    opt('✍️', 'Skriv inn selv', 'Skriv org.nr., så henter Restoq navn og adresse fra Enhetsregisteret. Legg til kontonummer, leveringsdager og gebyrer.', `<button class="btn primary" id="saManual">+ Ny leverandør</button>`),
    ai ? opt('📄', 'Les fra faktura', 'Last opp en eller flere fakturaer (PDF, bilde eller EHF). Claude leser navn, org.nr., adresse, kontonummer og kontaktperson – og varene på fakturaen.', `<label class="btn" style="cursor:pointer">Velg fakturaer<input type="file" id="saInv" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.xml" multiple class="hide"></label>`) : '',
    ai && ac.available ? opt('🔗', 'Hent fra Tripletex', ac.connected ? 'Henter leverandørfakturaene fra de siste ukene, gruppert per leverandør. Du krysser av for hvem som skal med.' : 'Koble til Tripletex, så hentes leverandørene fra de bokførte fakturaene.', ac.connected ? `<button class="btn" id="saTtx">Hent fra Tripletex</button>` : `<button class="btn" data-go="oppsett:integrasjoner">Koble til Tripletex</button>`) : '',
    opt('📊', 'Fra vareliste (Excel/CSV)', 'Har lista en kolonne for leverandør, opprettes de som mangler når du importerer varene.', `<button class="btn" id="saSheet">Importer vareliste</button>`),
  ].filter(Boolean);
  // Få leverandører: vis alle valgene åpent. Ellers en kompakt, sammenleggbar boks.
  return `<details class="card supadd" ${nSup < 3 ? 'open' : ''}><summary><b>Legg til leverandører</b> <span class="small muted">· ${opts.length} måter</span></summary><div class="supadd-grid">${opts.join('')}</div><div class="small muted">Står en ny leverandør på en faktura du registrerer under Varemottak og kontroll, spør Restoq også om å opprette den.</div></details>`;
}
/** Åpner Kom i gang-veiviseren på riktig steg, så de samme gjennomgangene brukes som der. */
function wzOpenAt(step){ go('komigang'); if (WZ){ WZ.step = step; render(); } }
function bindSupAddOptions(){
  const m = $('#saManual'); if (m) m.onclick = () => supplierEditModal(null, {}, () => render());
  const fi = $('#saInv'); if (fi) fi.onchange = e => { const files = [...e.target.files].slice(0, 20); if (!files.length) return; wzOpenAt(1); wzReadInvoices(files); };
  const t = $('#saTtx'); if (t) t.onclick = () => { wzOpenAt(1); wzTtxModal(); };
  const sh = $('#saSheet'); if (sh) sh.onclick = () => wzOpenAt(2);
}
/* ───────── Felles EAN-database: forslag til strekkoder for varer som mangler dem (lib/catalog.ts) ───────── */
function eanSuggestModal(){
  modal(`<h3>Strekkoder fra felles EAN-database</h3>
    <div class="small muted">Forslag til strekkoder for varer som mangler dem, fra strekkoder andre steder i Restoq har registrert på varer med samme navn og størrelse. Se over før du legger dem inn.</div>
    <div id="esBox" class="small muted">Leter …</div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary hide" id="esApply">Legg inn valgte</button></div>`, async m => {
    const box = m.querySelector('#esBox'), apply = m.querySelector('#esApply');
    let list = [];
    try { list = (await api('GET', '/api/catalog/suggest')).suggestions || []; } catch(e){ box.textContent = e.message || 'Kunne ikke hente forslag.'; return; }
    if (!list.length){ box.textContent = 'Fant ingen forslag ennå. Forslagene blir flere etter hvert som flere steder kobler strekkoder til varene sine.'; return; }
    box.className = 'small';
    box.innerHTML = `<div class="tblwrap"><table><thead><tr><th></th><th>Varen deres</th><th>Strekkode</th><th>Navn i databasen</th><th class="n">Steder</th></tr></thead><tbody>${list.map((x, i) => `<tr><td><input type="checkbox" data-es="${i}" ${x.score >= 0.9 ? 'checked' : ''} style="width:20px;height:20px"></td><td class="iname">${esc(x.itemName)}</td><td translate="no">${esc(x.gtin)}</td><td class="iname">${esc(x.entry.name)}${x.entry.size ? ` <span class="muted">${esc(x.entry.size)}</span>` : ''}${x.entry.verified ? ' <span class="tag s-ferdig">kontrollert</span>' : ''}</td><td class="n">${x.entry.places}</td></tr>`).join('')}</tbody></table></div>`;
    apply.classList.remove('hide');
    apply.onclick = async () => {
      const pick = [...m.querySelectorAll('[data-es]:checked')].map(b => list[+b.dataset.es]);
      if (!pick.length){ toast('Velg minst én.'); return; }
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov: {}})); cfg.ov = cfg.ov || {}; let n = 0;
      pick.forEach(x => { const o = cfg.ov[x.itemId]; if (!o || o.gtin) return; o.gtin = x.gtin; o.gs = Date.now(); n++; });
      apply.disabled = true;
      try { await saveItemCfg(cfg); closeModal(); toast(`${n} varer har fått strekkode.`); render(); } catch(e){ apply.disabled = false; toast(e.message || 'Kunne ikke lagre.'); }
    };
  });
}
/* ───────── Skanner-appen (Restoq Skann): koble en iPhone med QR-kode, se og koble fra telefoner ───────── */
function scanPairModal(){
  let poll = null, known = null;
  const stop = () => { if (poll){ clearInterval(poll); poll = null; } };
  modal(`<h3>Skanner (nettleser eller appen Restoq Skann)</h3>
    <div class="small muted">Skann strekkoder med mobilkameraet når dere teller og avskriver, og koble ukjente strekkoder til riktig vare. I appen Restoq Skann kan dere i tillegg ta imot varer og registrere best før-dato. Registreringene havner her i Restoq med en gang, i ditt navn.</div>
    <div id="spBox" class="grid" style="justify-items:center;gap:8px;text-align:center"><button class="btn primary" id="spNew">Vis QR-kode for å koble telefonen</button></div>
    <div><b>Koblede telefoner</b><div id="spList" class="small muted" style="margin-top:6px">Henter …</div></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close id="spClose">Lukk</button></div>`, m => {
    const list = async () => {
      const box = m.querySelector('#spList'); if (!box) { stop(); return; }
      try {
        const j = await api('GET', '/api/scan/devices');
        if (known && j.devices.some(d => !known.has(d.id))){ stop(); m.querySelector('#spBox').innerHTML = '<div class="note good"><div><b>Telefonen er koblet til.</b> Du kan begynne å skanne.</div></div>'; }
        known = new Set(j.devices.map(d => d.id));
        box.className = 'small';
        box.innerHTML = j.devices.length ? `<div class="tblwrap"><table><thead><tr><th>Telefon</th><th>Bruker</th><th>Sist brukt</th><th></th></tr></thead><tbody>${j.devices.map(d => `<tr><td translate="no">${esc(d.name)}</td><td translate="no">${esc(d.user)}${d.mine ? ' <span class="muted">(deg)</span>' : ''}</td><td>${d.lastUsedAt ? fmtDL(String(d.lastUsedAt).slice(0, 10)) : '–'}</td><td class="n"><button class="btn sm danger" data-sprev="${d.id}">Koble fra</button></td></tr>`).join('')}</tbody></table></div>` : '<span class="muted">Ingen telefoner er koblet til ennå.</span>';
        box.querySelectorAll('[data-sprev]').forEach(b => b.onclick = async () => {
          if (b.dataset.sure !== '1'){ b.dataset.sure = '1'; b.textContent = 'Bekreft'; return; }
          b.disabled = true; try { await api('DELETE', '/api/scan/devices/' + b.dataset.sprev); toast('Telefonen er koblet fra.'); list(); } catch(e){ toast(e.message || 'Kunne ikke koble fra.'); b.disabled = false; }
        });
      } catch(e){ box.textContent = 'Kunne ikke hente telefonene.'; }
    };
    list();
    m.querySelector('#spClose').addEventListener('click', stop);
    m.querySelector('#spNew').onclick = async () => {
      const box = m.querySelector('#spBox');
      try {
        const r = await api('POST', '/api/scan/pair-code', {});
        const until = new Date(r.expiresAt);
        box.innerHTML = `<div style="background:#fff;padding:8px;border-radius:12px;line-height:0;max-width:260px">${r.qrSvg}</div>
          <div class="small">Skann QR-koden med kameraet på telefonen og velg «Bruk nettleserskanneren» – da skanner du rett i nettleseren, uten app. Har du appen Restoq Skann, trykk «Koble til» i appen og skann koden derfra.</div>
          <div class="small muted">Eller skriv inn koden <b translate="no" style="font-size:16px;letter-spacing:1px">${esc(r.code)}</b> og adressen <span translate="no">${esc(r.server)}</span>.</div>
          <div class="small muted">Koden virker én gang, til kl. ${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')}.</div>`;
        const svg = box.querySelector('svg'); if (svg){ svg.style.width = '100%'; svg.style.height = 'auto'; }
        stop(); const t0 = Date.now(); poll = setInterval(() => { if (!document.body.contains(box) || Date.now() - t0 > r.minutes * 60e3) stop(); else list(); }, 4000);
      } catch(e){ toast(e.message || 'Kunne ikke lage kode.'); }
    };
  });
}
document.addEventListener('click', e => { if (e.target.closest('[data-scanpair]')){ e.preventDefault(); scanPairModal(); } });
/* ───────── «Vis meg rundt» i Dispo: viser delene på siden du står på (deler som ikke vises, hoppes over) ───────── */
const D_TOUR_KEY = 'restoq.dispoTourSeen';
function dTourSeen(check){
  try { if (check) return localStorage.getItem(D_TOUR_KEY) === '1'; localStorage.setItem(D_TOUR_KEY, '1'); } catch(e){ return true; }
  return true;
}
const D_TOUR = [
  {sel: '#subnav', t: 'Sidene i Dispo', x: 'Følger varestrømmen: Oversikt, Leverandører (hvem dere kjøper fra), Varer (sortiment, beholdning og varetelling), Bestillinger, Varemottak og kontroll, og Avskrivning. «Vis meg rundt» viser siden du står på.'},
  {sel: '[data-scanpair]', t: 'Skanner-app', x: 'Koble telefonen til skanneren: trykk her og skann QR-koden med kameraet på telefonen. Da skanner dere rett i nettleseren (restoq.no/skann), eller i appen Restoq Skann når den er installert. I nettleseren skanner dere strekkoden (EAN) når dere teller og avskriver; appen kan i tillegg ta imot varer og lese best før-dato med kameraet. Alt havner her med en gang. Ukjente strekkoder kobles til riktig vare første gang.'},
  {sel: '[data-dtour="acts"]', t: 'Snarveier', x: 'Registrer en avskrivning eller lag en bestilling rett herfra.'},
  {sel: '[data-dtour="tiles"]', t: 'Nøkkeltall', x: 'Bestill nå, Snart, Svinnrisiko og Lagerverdi. Trykk på en boks for å se varene, eller på «?» for hvordan tallet regnes ut.'},
  {sel: '[data-dtour="kpi"]', t: 'Nøkkeltall', x: 'Siste varetelling, avvik i varebestanden, avskrivninger, varekjøp, avvik i leveranser og fakturaer, åpne bestillinger, varer som er billigere et annet sted og varer som mangler info. Grønt er bra, oransje bør følges med på, rødt bør tas tak i. Trykk på et tall for å gå dit.'},
  {sel: '[data-dtour="cal"]', t: 'Kalender', x: 'Bestillingsfrister og leveranser per leverandør, og omsetning fra Planday når det er koblet til.'},
  {sel: '[data-dtour="crit"]', t: 'Går tom først', x: 'Varene som går tom først, med forslag til hvor mye som bør bestilles. Trykk på en vare for detaljer.'},
  {sel: '[data-dtour="waste"]', t: 'Bruk først', x: 'Varer som går ut på dato før de er brukt opp. Bruk dem først, eller bestill mindre neste gang.'},
  {sel: '[data-dtour="rank"]', t: 'Leverandørene', x: 'Volum, sortiment, gebyrer, betalingsfrister og feilleveranser de siste 90 dagene. «?» forklarer hver liste.'},
  {sel: '[data-dtour="audit"]', t: 'Revisjon av leverandører og priser', x: 'Claude går gjennom innkjøpstallene og foreslår hvor dere kan spare.'},
  {sel: '.supadd:not([data-dtour])', t: 'Legg til leverandører', x: 'Alle måtene samlet: skriv inn selv (navn og adresse hentes fra Enhetsregisteret), les fra faktura, hent fra Tripletex eller importer en vareliste med leverandørkolonne.'},
  {sel: '[data-dtour="supsearch"]', t: 'Leverandørkartoteket', x: 'Søk på leverandør, vare, varenummer, kategori, org.nr., sted eller kontaktperson. Søker du på en vare, vises leverandørene som har den. Filtrer på faktura- eller kontantleverandører (kort, utlegg, kontant). På mobil kan du sveipe en leverandør til venstre for å slette den, eller bruke «Slett leverandør» under Rediger. Velg liste eller kort, og huk av «Mangler info» for å finne leverandører uten org.nr. eller kontonummer.'},
  {sel: '#supNew', t: 'Ny leverandør', x: 'Snarvei til å legge inn en leverandør for hånd. «Rediger» på hver leverandør endrer kontaktinfo, kontonummer, leveringsdager, ledetid og gebyrer.'},
  {sel: '.vt-nav', t: 'Varer og varetelling', x: '«Varer og beholdning» er sortimentet med beregnet beholdning. «Varetelling» er der dere teller lageret, helst siste dag i måneden.'},
  {sel: '#cSheet', t: 'Last ned telleliste', x: 'Velg Excel, PDF eller CSV, og eventuelt ett lager. Under en telling kan du ta med det som allerede er talt, eller bare det som gjenstår.'},
  {sel: '#cPause', t: 'Sett på pause', x: 'Lagrer det som er talt og stopper tidtakingen, så du eller en kollega kan fortsette senere. Tiden lagres med tellingen. «Avbryt telling» sletter tellingen.'},
  {sel: '#cResume', t: 'Fortsett telling', x: 'Tellingen står på pause. Fortsett der du slapp, eller avbryt den.'},
  {sel: '#vNew1', t: 'Ny vare', x: 'Legg inn en vare for hånd. «Importer varer» henter fra Excel/CSV eller faktura. En vare slettes fra varedetaljene.'},
  {sel: '[data-eansug]', t: 'Strekkoder fra fellesdatabasen', x: 'Restoq bygger en felles EAN-database for alle stedene som bruker Restoq (bare navn, størrelse og kategori – aldri priser eller leverandører). Her får dere forslag til strekkoder for varer som mangler dem, så skanneren kjenner dem igjen.'},
  {sel: '[data-dtour="itemadd"]', t: 'Legg til varer', x: 'Alle måtene å legge inn varer på: skriv inn selv, les fra faktura, hent fra Tripletex eller importer en vareliste.'},
  {sel: '[data-dtour="vlist"]', t: 'Varekartoteket', x: 'Søk på vare, varenummer, leverandør, kategori eller lagertype, og filtrer på status. «Finnes hos flere leverandører» og «Billigere hos annen leverandør» viser varer dere kan kjøpe billigere et annet sted. Velg liste eller kort, og trykk på en vare for detaljer.'},
  {sel: '[data-dtour="ofilter"]', t: 'Hva vil du bestille?', x: 'Velg lagertype (kjøl, frys, tørr) og kategori, eller søk etter en vare. Bestillingen tar bare med varene du ser. Finnes varen hos en annen leverandør, vises den under tabellen.'},
  {sel: '[data-dtour="osup"]', t: 'Leverandørene', x: 'Her står leverandørene som leverer det du har valgt, f.eks. alle som leverer frukt og grønt, med antall bestillingsforslag. Trykk på den du vil bestille fra.'},
  {sel: '[data-dtour="ofoot"]', t: 'Fullfør bestillingen', x: '«Send bestilling» sender bestillingen på e-post fra Restoq (PDF og Excel vedlagt), åpner nettbutikken med lista kopiert, viser lista for telefonbestilling, eller laster ned PDF, Excel eller CSV. Bestillingen lagres som bestilt og regnes med i beholdningen og varemottaket. Hvordan hver leverandør tar imot bestillinger, velger du under Leverandører.'},
  {sel: '.kv-nav', t: 'Varemottak og kontroll', x: 'Varemottak: sjekk varene og pakkseddelen mot bestillingen når de kommer. Faktura: fakturaen matches mot bestilling og mottak, og avvik vises.'},
  {sel: '#rcvNoOrder', t: 'Mottak uten bestilling', x: 'Kom det varer som ikke var bestilt i Restoq? Velg leverandør, søk opp varene og skriv antall. Lageret oppdateres med en gang.'},
  {sel: '.rcvx', t: 'Ved mottak', x: 'Skriv tidligste utløpsdato per vare, mål temperaturen på kjøl- og frysevarer (varsel over 4 °C og −18 °C), ta bilde av pakkseddelen og skriv en merknad. Kom bare noe av bestillingen? Kryss av for dellevering, så står resten som åpen bestilling.'},
  {sel: '[data-dtour="wnew"]', t: 'Ny avskrivning', x: 'Registrer alt som kastes eller tas ut: brekkasje, utgått, R&D, personalmat og annet. Det trekkes fra lageret.'},
];
function dTour(){
  const steps = D_TOUR.filter(st => { const el = document.querySelector(st.sel); return el && el.offsetParent !== null && !el.hidden; });
  if (!steps.length) return;
  dTourSeen();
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
document.addEventListener('click', e => {
  if (e.target.closest('[data-dtour-start]')){ e.preventDefault(); dTourSeen(); render(); setTimeout(dTour, 60); }
  else if (e.target.closest('[data-dtour-no]')){ e.preventDefault(); dTourSeen(); render(); }
});
/* ================= OVERSIKT ================= */
/* ================= KALENDER (Oversikt) ================= */
function calData(from, to){
  const set = SET(); const ev = {}; const E = d => (ev[d] = ev[d] || {del: [], ord: []});
  const pdays = (S.planday && S.planday.days) || {};
  for (let d = from; d <= to; d = addDays(d, 1)){ const e = E(d); const p = pdays[d]; if (p){ e.plan = p.plan; e.actual = p.actual; } }
  const today = todayStr();
  S.orders.forEach(o => {
    if (o.status === 'kansellert') return;
    if (o.deliveryDate >= from && o.deliveryDate <= to) E(o.deliveryDate).del.push({sup: o.sup, kind: o.status === 'mottatt' ? 'mottatt' : 'bestilt'});
  });
  Object.keys(set.suppliers).forEach(code => {
    const sp = set.suppliers[code]; const wd = sp.wd || []; if (!wd.length) return;
    const lead = Math.ceil(sp.lead || 1);
    for (let d = from; d <= addDays(to, lead); d = addDays(d, 1)){
      if (!wd.includes(pd(d).getDay())) continue;
      if (d <= to && d >= today && !E(d).del.some(x => x.sup === code)) E(d).del.push({sup: code, kind: 'mulig'});
      const od = addDays(d, -lead);
      if (od >= today && od >= from && od <= to && !S.orders.some(o => o.sup === code && o.deliveryDate === d && o.status !== 'kansellert')) E(od).ord.push({sup: code, del: d});
    }
  });
  return ev;
}
function calHtml(){
  const set = SET(); const today = C.today;
  const monday = d => addDays(d, -((pd(d).getDay() + 6) % 7));
  if (!UI.calStart) UI.calStart = monday(today);
  if (!UI.calWeeks){ try { UI.calWeeks = +localStorage.getItem('restoq-calweeks') || 2; } catch(e){ UI.calWeeks = 2; } }
  const weeks = UI.calWeeks || 2; const from = UI.calStart, to = addDays(from, weeks * 7 - 1);
  const ev = calData(from, to);
  const hasRev = Object.values(ev).some(e => e.plan != null || e.actual != null);
  const pl = set.planday || {}; const connected = !!(S.planday && S.planday.syncedAt);
  const kk = v => v == null ? '' : nf0.format(Math.round(v / 100) * 100) + ' kr';
  // Staff (bare med Staff-tilgang): planlagte timer og effektivitet (omsetning per planlagte time) per dag fra Planday
  const staffOn = !!(MODE_API && BOOT && BOOT.staffPlan);
  const sk = from + ':' + to; const sd = staffOn ? STD[sk] : null;
  if (staffOn && (!sd || (!sd.data && !sd.loading && !sd.err) || (sd.at && Date.now() - sd.at > 10 * 6e4 && !sd.loading))) loadStaff(from, to);
  const stMin = {}; if (sd && sd.data) for (const x of sd.data.shifts || []) if (x.employeeId) stMin[x.date] = (stMin[x.date] || 0) + x.minutes;
  const effOf = (rev, m) => m ? rev / (m / 60) : null;
  const weekNo = d => { const t = pd(d); const x = new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())); const dn = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dn + 3); const fy = new Date(Date.UTC(x.getUTCFullYear(), 0, 4)); return 1 + Math.round(((x - fy) / 864e5 - 3 + ((fy.getUTCDay() + 6) % 7)) / 7); };
  let h = `<div class="card cal has-qh" data-dtour="cal"><div class="row between"><div><h3>Kalender${qi('Når dere må bestille og når varene kommer, per leverandør, og omsetning per dag fra Planday når det er koblet til.', 'Bestillingsfristen er leveringsdagen minus leverandørens ledetid. Leveringsdagene hentes fra leverandørene.', true)}</h3><div class="small muted">Bestillingsfrister og leveranser${hasRev || connected ? ', og omsetning fra Planday (plan og faktisk)' : ''}.</div></div>
    <div class="row" style="gap:6px"><button class="btn sm" data-calnav="-1" aria-label="Forrige">‹</button><button class="btn sm" data-calnav="0">I dag</button><button class="btn sm" data-calnav="1" aria-label="Neste">›</button><span class="segsm">${[1, 2, 4].map(n => `<button class="btn sm ${weeks === n ? 'on' : ''}" data-calweeks="${n}">${n === 1 ? '1 uke' : n + ' uker'}</button>`).join('')}</span>${connected ? `<button class="btn sm" id="calSync" title="Hent omsetning og plan fra Planday">↻ Planday</button>` : ''}</div></div>
    <div class="calgrid"><div class="calhead">${[1,2,3,4,5,6,0].map(d => `<div>${cap(WD[d])}</div>`).join('')}</div>`;
  for (let w = 0; w < weeks; w++){
    const ws = addDays(from, w * 7); let wPlan = 0, wAct = 0, wPlanAct = 0, wHasP = false, wHasA = false, wMin = 0, wMinA = 0;
    h += `<div class="calweek"><div class="calwn">Uke ${weekNo(ws)}</div>`;
    for (let i = 0; i < 7; i++){
      const d = addDays(ws, i); const e = ev[d] || {del: [], ord: []}; const past = d < today;
      if (e.plan != null){ wPlan += e.plan; wHasP = true; } if (e.actual != null){ wAct += e.actual; wHasA = true; if (e.plan != null) wPlanAct += e.plan; }
      const pct = e.plan && e.actual != null ? Math.round((e.actual / e.plan - 1) * 100) : null;
      const m = stMin[d] || 0; wMin += m; if (e.actual != null) wMinA += m;
      const eff = m ? (e.actual != null ? effOf(e.actual, m) : e.plan != null ? effOf(e.plan, m) : null) : null;
      const staffLine = staffOn && sd && sd.data && m ? `<div class="cd-staff" title="Planlagte timer fra Planday${eff != null ? ' · omsetning per planlagte time' : ''}"><span>${hrs(m)} t</span>${eff != null ? ` · <span>${nf0.format(Math.round(eff))} kr/t</span>${e.actual == null ? ' <span class="muted">(plan)</span>' : ''}` : ''}</div>` : '';
      h += `<div class="calday ${d === today ? 'today' : ''} ${past ? 'past' : ''}"><div class="cd-h"><span class="cd-wd">${cap(WD[pd(d).getDay()])}</span> <b>${pd(d).getDate()}.</b>${pd(d).getDate() === 1 || (w === 0 && i === 0) ? ` <span class="muted small">${['jan','feb','mar','apr','mai','jun','jul','aug','sep','okt','nov','des'][pd(d).getMonth()]}</span>` : ''}</div>${mdHtml(d, 'cd-md')}
        ${e.actual != null || e.plan != null ? `<div class="cd-rev">${e.plan != null ? `<div class="muted"><span>Plan</span> <span>${kk(e.plan)}</span></div>` : ''}${e.actual != null ? `<div><span>Faktisk</span> <b>${kk(e.actual)}</b>${pct != null ? ` <span class="${pct < 0 ? 'neg' : 'pos'}">${pct > 0 ? '+' : ''}${pct} %</span>` : ''}</div>` : ''}</div>` : ''}
        ${staffLine}
        ${e.ord.length || e.del.length ? `<div class="cd-chips">` : ''}${e.ord.map(o => `<button class="cchip ord" data-go="bestill" data-sup="${esc(o.sup)}" title="Bestill innen denne dagen for levering ${fmtD(o.del)}">🛒 Bestill <span translate="no">${esc(supNm(o.sup))}</span></button>`).join('')}
        ${e.del.map(x => `<span class="cchip del ${x.kind}" title="${x.kind === 'bestilt' ? 'Bestilt levering' : x.kind === 'mottatt' ? 'Mottatt' : 'Mulig leveringsdag'}">${x.kind === 'mottatt' ? '✓' : '📦'} <span translate="no">${esc(supNm(x.sup))}</span></span>`).join('')}${e.ord.length || e.del.length ? '</div>' : ''}
      </div>`;
    }
    h += `${wHasP || wHasA ? `<div class="calwsum small"><span>Uke ${weekNo(ws)}</span>: ${wHasP ? `<span>Plan</span> <span>${kk(wPlan)}</span>` : ''}${wHasA ? `${wHasP ? ' · ' : ''}<span>Faktisk</span> <b>${kk(wAct)}</b>` : ''}${wHasP && wHasA && wPlanAct ? ` · <span>${wAct >= wPlanAct ? '+' : ''}${Math.round((wAct / wPlanAct - 1) * 100)} %</span> <span>mot plan</span>${wPlanAct < wPlan ? ' <span>hittil</span>' : ''}` : ''}${staffOn && wMin ? ` · <span>${hrs(wMin)} t</span>${wHasA && wMinA ? ` · <span>${nf0.format(Math.round(wAct / (wMinA / 60)))} kr/t</span>` : wHasP ? ` · <span>${nf0.format(Math.round(wPlan / (wMin / 60)))} kr/t</span> <span class="muted">(plan)</span>` : ''}` : ''}</div>` : ''}</div>`;
  }
  h += `</div><div class="small muted callegend"><span class="cchip ord">🛒 Bestill</span><span>siste dag å bestille til neste levering</span> · <span class="cchip del bestilt">📦</span><span>bestilt levering</span> · <span class="cchip del mulig">📦</span><span>mulig leveringsdag</span> · <span class="cchip del mottatt">✓</span><span>mottatt</span>${staffOn ? ' · <span>t = planlagte timer, kr/t = omsetning per planlagte time (Personal)</span>' : ''}${connected ? ` · <span>Planday hentet</span> <span translate="no">${new Date(S.planday.syncedAt).toLocaleString('nb-NO', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'})}</span>` : S.canManage ? ' · <a href="#oppsett">Koble til Planday</a> <span>for omsetningsplan og faktisk omsetning</span>' : ''}</div></div>`;
  return h;
}
function bindCal(){
  const today = C.today; const monday = d => addDays(d, -((pd(d).getDay() + 6) % 7));
  document.querySelectorAll('[data-calnav]').forEach(b => b.onclick = () => { const n = +b.dataset.calnav; UI.calStart = n === 0 ? monday(today) : addDays(UI.calStart, n * 7 * (UI.calWeeks || 2)); render(); });
  document.querySelectorAll('[data-calweeks]').forEach(b => b.onclick = () => { UI.calWeeks = +b.dataset.calweeks; try { localStorage.setItem('restoq-calweeks', UI.calWeeks); } catch(e){} render(); });
  const cs = $('#calSync'); if (cs) cs.onclick = async () => { cs.disabled = true; try { const r = await api('POST', '/api/planday/sync', {}); await apiLoad(true); toast(`Hentet omsetning for ${r.days} dager fra Planday.`); } catch(e){ toast(e.message || 'Kunne ikke hente fra Planday.'); cs.disabled = false; } };
}
// Klokke og dato (norsk tid) til venstre for knappene på Oversikt – oppdateres hvert sekund
const CLOCK_LOC = {nb: 'nb-NO', en: 'en-GB', de: 'de-DE', pl: 'pl-PL', es: 'es-ES'};
function clockParts(){
  const n = new Date(), loc = CLOCK_LOC[UI_LANG()] || 'nb-NO';
  const time = new Intl.DateTimeFormat(loc, {hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Oslo'}).format(n);
  const day = new Intl.DateTimeFormat(loc, {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Oslo'}).format(n);
  return {time, day: day.charAt(0).toUpperCase() + day.slice(1), iso: n.toISOString()};
}
// Bare klokkeslett – datoen står allerede under hilsenen
function clockHtml(){ const c = clockParts(); return `<time class="rq-clock notranslate" id="rqClock" datetime="${c.iso}"><span class="rq-clock-time">${c.time}</span></time>`; }
setInterval(() => { const el = document.getElementById('rqClock'); if (!el) return; const c = clockParts(); el.setAttribute('datetime', c.iso); el.firstElementChild.textContent = c.time; }, 1000);
/** Nøkkeltall på Dispo-oversikten: telling, lageravvik, avskrivning, innkjøp, leveranser, fakturaer, bestillinger, datakvalitet og pris. */
function dispoKpiHtml(){
  const today = C.today, it = C.items, set = SET();
  const d30 = addDays(today, -30), d60 = addDays(today, -60), d90 = addDays(today, -90);
  const kpi = (cls, lbl, big, sub, go, what, how) => { const [g, va] = String(go || '').split('|'); return `<button class="tile kpi ${cls}" ${g ? `data-go="${g}"` : ''} ${va ? `data-valt="${va}"` : ''}><span class="lbl">${lbl}</span>${qi(what, how)}<span class="big">${big}</span><span class="small muted">${sub}</span></button>`; };
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
  const out = [];
  // 1 Siste varetelling
  const cur = C.cur; const running = S.counts.find(c => c.status === 'pågår' || c.status === 'pause');
  const ago = cur ? daysBetween(cur.date, today) : null;
  out.push(kpi(!cur ? 'red' : ago > 35 ? 'amber' : 'green', 'Siste varetelling', cur ? fmtDL(cur.date) : '–',
    cur ? `${ago} ${ago === 1 ? 'dag' : 'dager'} siden${cur.elapsedMs ? ' · tok ' + fmtDur(cur.elapsedMs) : ''}${running ? ` · ${running.status === 'pause' ? 'en telling står på pause' : 'telling pågår'}` : ''}` : (running ? 'første telling pågår' : 'ingen telling ennå'),
    'telling', 'Når lageret sist ble talt og signert. Bør gjøres minst én gang i måneden.', 'Dato for siste fullførte og signerte varetelling. Blir oransje etter 35 dager.'));
  // 2 Lageravvik siste telling
  const sg = cur && cur.signed; const theo = sg ? (sg.theoValue ?? null) : null; const diff = sg ? (sg.diff ?? (theo != null ? sg.actualValue - theo : null)) : null; const dp = diff != null && theo ? pct(diff, theo) : null;
  out.push(kpi(diff == null ? '' : Math.abs(dp ?? 0) > 5 ? 'red' : Math.abs(dp ?? 0) > 2 ? 'amber' : 'green', 'Avvik varebestand', diff == null ? '–' : `${diff > 0 ? '+' : ''}${kr(diff)}`,
    diff == null ? 'krever to signerte tellinger' : `${dp != null ? (dp > 0 ? '+' : '') + nf1.format(dp) + ' % · ' : ''}talt ${kr(sg.actualValue)} mot beregnet ${kr(theo)}`,
    'telling', 'Forskjellen mellom det som ble talt og det systemet hadde beregnet ved siste telling.', 'Faktisk verdi (talt × pris) minus teoretisk verdi (forrige telling + mottatt − avskrevet − beregnet forbruk). Rødt over 5 %, oransje over 2 %. Negativt betyr at mer er borte enn forventet.'));
  // 3 Avskrivning siste 30 dager
  const wIn = (f, t) => S.waste.filter(w => w.date > f && w.date <= t);
  const sumT = (arr, t) => arr.filter(w => reasonInfo(w.reason).t === t).reduce((a, w) => a + (w.value || 0), 0);
  const w30 = wIn(d30, today), wPrev = wIn(d60, d30);
  const kass = sumT(w30, 'kassert'), kassPrev = sumT(wPrev, 'kassert'), rnd = sumT(w30, 'utvikling'), utt = sumT(w30, 'uttak');
  const buy = (f, t) => S.orders.filter(o => o.status === 'mottatt' && o.deliveryDate > f && o.deliveryDate <= t).reduce((s, o) => s + o.lines.reduce((a, l) => a + (l.recv != null ? l.recv : l.qty) * (l.price || 0), 0), 0);
  const buy30 = buy(d30, today); const kp = pct(kass, buy30);
  const trend = kassPrev ? Math.round((kass - kassPrev) / kassPrev * 100) : null;
  out.push(kpi(kp != null && kp > 5 ? 'red' : kp != null && kp > 3 ? 'amber' : 'green', 'Avskrevet 30 dager', kr(kass),
    `svinn${kp != null ? ` · ${nf1.format(kp)} % av innkjøp` : ''}${trend != null ? ` · ${trend > 0 ? '+' : ''}${trend} % mot forrige 30 d` : ''}${rnd ? ` · R&D ${kr(rnd)}` : ''}${utt ? ` · uttak ${kr(utt)}` : ''}`,
    'svinn', 'Verdien av det som er kastet de siste 30 dagene. R&D og personalmat/representasjon vises for seg og regnes ikke som svinn.', 'Sum verdi av avskrivninger med årsak av typen «kassert» (bedervet, brekkasje, overproduksjon osv.) siste 30 dager, sammenlignet med de 30 dagene før og med varekjøpet i samme periode.'));
  // 4 Varekjøp siste 30 dager
  const buyPrev = buy(d60, d30); const bt = buyPrev ? Math.round((buy30 - buyPrev) / buyPrev * 100) : null;
  const nRcv = S.orders.filter(o => o.status === 'mottatt' && o.deliveryDate > d30 && o.deliveryDate <= today).length;
  out.push(kpi('blue', 'Varekjøp 30 dager', kr(buy30), `${nRcv} mottak${bt != null ? ` · ${bt > 0 ? '+' : ''}${bt} % mot forrige 30 d` : ''}`,
    'mottak', 'Verdien av varene dere har tatt imot de siste 30 dagene, eks. mva.', 'Mottatt antall × innkjøpspris for alle registrerte varemottak (også uten bestilling) siste 30 dager.'));
  // 5 Avvik leveranser siste 90 dager
  const rc = S.orders.filter(o => o.status === 'mottatt' && !o.noOrder && o.deliveryDate > d90);
  const short = rc.filter(o => o.lines.some(l => l.recv != null && Math.abs(l.recv - l.qty) > 1e-6));
  const part = S.orders.filter(o => o.partOf && o.deliveryDate > d90).length;
  const tw = S.orders.filter(o => o.tempWarn && o.deliveryDate > d90).length;
  const late = S.orders.filter(o => o.status === 'bestilt' && o.deliveryDate < today).length;
  const sp = pct(short.length, rc.length);
  out.push(kpi(sp != null && sp > 15 || tw ? 'red' : short.length || late ? 'amber' : 'green', 'Avvik leveranser', rc.length ? `${short.length} av ${rc.length}` : '–',
    rc.length ? [`${sp != null ? nf1.format(sp) + ' % med feil antall' : ''}`, part && `${part} delleveringer`, tw && `${tw} for varme`, late && `${late} forsinket nå`].filter(Boolean).join(' · ') : 'ingen mottak siste 90 dager',
    'mottak', 'Hvor ofte leveransene ikke stemmer med bestillingen de siste 90 dagene.', 'Mottak der mottatt antall avviker fra bestilt på minst én vare, delt på alle mottak mot bestilling. I tillegg: delleveringer, mottak med temperatur over grensen og bestillinger som skulle vært levert.'));
  // 6 Fakturaavvik (bare innlogget)
  if (MODE_API){
    const iv = S.invoices.filter(i => i.status === 'avvik'); const ctrl = S.invoices.filter(i => i.status === 'kontroll').length;
    out.push(kpi(iv.length ? 'red' : ctrl ? 'amber' : 'green', 'Fakturaavvik', String(iv.length), `${iv.length ? 'fakturaer med avvik' : 'ingen åpne avvik'}${ctrl ? ` · ${ctrl} til kontroll` : ''}`,
      'faktura', 'Fakturaer der pris eller antall ikke stemmer med bestilling og mottak.', 'Fakturaer med status «avvik» som ikke er løst. «Til kontroll» er fakturaer som ikke er gjennomgått ennå.'));
  }
  // 7 Åpne bestillinger
  const oo = S.orders.filter(o => o.status === 'bestilt'); const ov = oo.reduce((a, o) => a + (o.total || 0), 0);
  out.push(kpi(late ? 'amber' : 'blue', 'Åpne bestillinger', String(oo.length), oo.length ? `${kr(ov)}${late ? ` · ${late} forsinket` : ''}` : 'ingen åpne',
    'mottak', 'Bestillinger som er sendt, men ikke tatt imot ennå.', 'Bestillinger med status «bestilt». Forsinket betyr at forventet leveringsdato er passert uten registrert mottak.'));
  // 8 Mulig besparelse: samme vare billigere hos en annen leverandør
  const sv = altSaveTotals();
  out.push(kpi(sv.n ? 'amber' : 'green', 'Mulig besparelse', sv.month >= 1 ? `${kr(sv.month)}<span class="kpi-unit">/mnd</span>` : sv.n ? '–' : '0 kr',
    sv.n ? `${sv.year >= 1 ? `ca. <b>${kr(sv.year)}</b> per år · ` : ''}${sv.n} ${sv.n === 1 ? 'vare er' : 'varer er'} billigere hos en annen leverandør${sv.month < 1 ? ' (mangler forbruk)' : ''}` : 'ingen varer er billigere et annet sted',
    'varer|billigere', 'Hva dere kan spare ved å kjøpe varer hos den leverandøren som har dem billigst.', 'For hver vare som finnes minst 2 % billigere hos en annen leverandør: prisforskjell (sammenlignbar pris) × forbruk per måned. Per år = per måned × 12. Varer uten beregnet forbruk teller ikke med i beløpet.'));
  // 9 Datakvalitet
  const noCat = it.filter(r => !r.discontinued && (!catOf(r).cat || !STORES.includes(r.stor))).length;
  const noSup = it.filter(r => !r.discontinued && isNoSup(r.sup)).length;
  const noPrice = it.filter(r => !r.discontinued && !r.price).length;
  const dq = noCat + noSup + noPrice;
  out.push(kpi(dq ? 'amber' : 'green', 'Varer som mangler info', String(dq), dq ? [noCat && `${noCat} kategori/lager`, noSup && `${noSup} leverandør`, noPrice && `${noPrice} pris`].filter(Boolean).join(' · ') : 'alt er på plass',
    'varer', 'Varer som mangler kategori, lagertype, leverandør eller pris. Uten dette blir forslag og verdier mindre presise.', 'Aktive varer uten kategori eller lagertype, uten leverandør, eller uten innkjøpspris.'));
  return `<div class="card has-qh" data-dtour="kpi"><h3>Nøkkeltall</h3><div class="small muted">Siste 30 dager der ikke annet står. Trykk på et tall for detaljer.</div><div class="kpi-grid">${out.join('')}</div></div>`;
}
function vDispo(){
  const it = C.items, set = SET();
  const act = it.filter(r => r.active);
  const nB = act.filter(r => r.status==='bestill'), nS = act.filter(r => r.status==='snart'), nT = act.filter(r => r.status==='tell'), wr = it.filter(r => r.wasteRisk);
  const value = it.reduce((s,r) => s + r.value, 0);
  const openO = S.orders.filter(o => o.status === 'bestilt');
  const today = C.today;
  const due = openO.filter(o => o.deliveryDate <= today);
  let h = `<div class="row between"><div><h2>Dispo</h2><div class="muted">${cap(WDL[pd(today).getDay()])} ${fmtD(today)} · forventet matsalg ${kr(C.sales)} per uke</div></div>
    <div class="row head-acts" data-dtour="acts"><button class="btn" data-go="svinn">+ Avskrivning</button><button class="btn primary" data-go="bestill">Lag bestilling</button></div></div>`;
  h += roNote();
  if (!dTourSeen(true)) h += `<div class="note info small"><div><b>Ny i Dispo?</b> <span>Ta en kort omvisning, så viser vi hva du finner hvor.</span></div><div class="row" style="gap:6px"><button class="btn sm primary" data-dtour-start>Vis meg rundt</button><button class="btn sm" data-dtour-no>Nei takk</button></div></div>`;
  if (S.mode === 'local') h += `<div class="note warn"><b>Lagres bare på denne enheten.</b>&nbsp;Åpne appen innlogget via lenken fra eier, så deler alle ansatte samme tall.</div>`;
  if (S.canManage && !SET().setupHidden && setupTasks().some(t => t.req && !t.done)) h += setupChecklistHtml({title: 'Kom i gang med Restoq', hideBtn: true});
  else if (!getItems().length || (!C.cur && !SET().onboarded)) h += `<div class="note info wzbanner"><div><b>Kom i gang:</b> ${S.canManage ? 'legg inn leverandører og varer fra vareliste (Excel/CSV) og/eller fakturaer. Du velger selv hvilke varer som tas med, og om beholdningen skal legges inn nå.' : 'administrator hos dere må legge inn leverandører og varer før dere kan telle og bestille.'}</div>${S.canManage ? '<button class="btn primary" data-go="komigang">Start veiviseren</button>' : ''}</div>`;
  else if (!C.cur) h += `<div class="note info"><div><b>Start med første varetelling.</b> Uten telling vet ikke systemet hva som står på lager, og alle varer står som «Tell». Når tellingen er ført, regner appen ut beholdning, hvor mange dager den holder og hva som bør bestilles.<div style="margin-top:10px"><button class="btn primary" data-go="telling">Gå til varetelling</button></div></div></div>`;
  else if (daysBetween(C.cur.date, today) > 35) h += `<div class="note warn">Siste telling var ${fmtDL(C.cur.date)} (${daysBetween(C.cur.date,today)} dager siden). Tell på nytt så tallene holder seg riktige.&nbsp;<button class="btn sm" data-go="telling">Tell nå</button></div>`;
  if (due.length) h += `<div class="note info">📦 ${due.length} bestilling${due.length>1?'er':''} skulle vært levert innen i dag. Registrer varemottak når varene er sjekket.&nbsp;<button class="btn sm" data-go="mottak">Til varemottak</button></div>`;
  h += `<div class="grid g4" data-dtour="tiles">
    <button class="tile red" data-filter="bestill"><span class="lbl">Bestill nå</span>${qi('Varer som går tom før neste levering kan komme. Trykk for å se dem.', 'Beregnet beholdning (siste telling + mottatt − forbruk − avskrevet, pluss åpne bestillinger) delt på forbruket per dag. Holder den kortere enn leverandørens ledetid + dager mellom leveranser, står varen som «Bestill nå».')}<span class="big">${nB.length}</span><span class="small muted">holder ikke til neste levering</span></button>
    <button class="tile amber" data-filter="snart"><span class="lbl">Snart</span>${qi('Varer som holder til neste levering, men tar av sikkerhetslageret. Bør med i neste bestilling.', 'Som «Bestill nå», men med leverandørens sikkerhetsdager lagt til: holder varen kortere enn ledetid + dager mellom leveranser + sikkerhetsdager.')}<span class="big">${nS.length}</span><span class="small muted">tar av sikkerhetslageret</span></button>
    <button class="tile ${wr.length?'amber':'green'}" data-filter="svinn"><span class="lbl">Svinnrisiko</span>${qi('Varer som går ut på dato før de er brukt opp. Bruk dem først, eller bestill mindre neste gang.', 'Tidligste utløpsdato fra varetellingen sammenlignet med hvor lenge beholdningen varer med dagens forbruk.')}<span class="big">${wr.length}</span><span class="small muted">går ut før det brukes opp</span></button>
    <button class="tile blue" data-go="varer"><span class="lbl">Lagerverdi nå</span>${qi('Hva varelageret er verdt nå, eks. mva.', 'Beregnet beholdning per vare × innkjøpspris, for alle varer. Beholdningen er siste telling + varemottak − forbruk − avskrivninger siden tellingen.')}<span class="big">${C.cur ? kr(value) : '–'}</span><span class="small muted">${C.cur ? 'beregnet, eks. mva' : 'krever telling'}</span></button>
  </div>`;
  h += dispoKpiHtml();
  h += calHtml();
  // går tom først
  const crit = act.filter(r => r.status==='bestill' || r.status==='snart').sort((a,b) => (a.cover??999)-(b.cover??999)).slice(0,12);
  h += `<div class="grid g2"><div class="card flush has-qh" data-dtour="crit"><div style="padding:14px 16px 6px"><h3>Går tom først${qi('De varene som går tom først, med hvor mye dere har, hvor lenge det holder og forslag til bestilling.', '«Holder» er beregnet beholdning inkl. åpne bestillinger delt på forbruk per dag. Forslaget fyller opp til mållageret: forbruk for bestillingsrytmen + ledetid + sikkerhetsdager (aldri lenger enn holdbarheten), rundet opp til hel pakning.', true)}</h3><div class="small muted">Beregnet beholdning inkl. åpne bestillinger</div></div>`;
  h += crit.length ? `<table><thead><tr><th>Vare</th><th class="n">Har</th><th>Holder</th><th class="n">Forslag</th></tr></thead><tbody>${crit.map(r => `<tr class="click" data-item="${esc(r.id)}"><td><div class="iname">${esc(r.name)}</div><div class="isub"><span translate="no">${esc(supNm(r.sup))}</span> · ${esc(r.stor)} · tom ca. ${fmtD(r.runsOut)}</div></td><td class="n">${q(r.avail)} ${esc(r.unit)}</td><td><div class="row" style="gap:8px;flex-wrap:nowrap">${coverBar(r)}<span class="tab">${coverTxt(r)}</span></div></td><td class="n"><b>${q(r.sugg)}</b></td></tr>`).join('')}</tbody></table>` : `<div class="empty">${C.cur ? 'Ingen varer er i ferd med å gå tom. 👍' : 'Vises når første telling er ført.'}</div>`;
  h += `</div><div class="card flush has-qh" data-dtour="waste"><div style="padding:14px 16px 6px"><h3>Bruk først (svinnrisiko)${qi('Varer der eldste pakning går ut før lageret er brukt opp. Bruk dem i dagens rett eller som personalmat.', 'Tidligste utløpsdato fra varetellingen mot hvor mange dager beholdningen varer med dagens forbruk.', true)}</h3><div class="small muted">Eldste pakning går ut før lageret er brukt opp</div></div>`;
  h += wr.length ? `<table><thead><tr><th>Vare</th><th class="n">Har</th><th>Går ut</th></tr></thead><tbody>${wr.sort((a,b)=>a.daysToExp-b.daysToExp).map(r => `<tr class="click" data-item="${esc(r.id)}"><td><div class="iname">${esc(r.name)}</div><div class="isub">Bruk i dagens rett/personalmat · bestill mindre neste gang</div></td><td class="n">${q(r.stockNow)} ${esc(r.unit)}</td><td><b>${fmtD(r.expiry)}</b> <span class="small muted">(${r.daysToExp} d)</span></td></tr>`).join('')}</tbody></table>` : `<div class="empty">Ingen varer med svinnrisiko. Datoene hentes fra «tidligste utløpsdato» i varetellingen.</div>`;
  h += `</div></div>`;
  h += supRankHtml(set, act, openO);
  if (nT.length && C.cur) h += `<div class="note info">${nT.length} aktive varer mangler telling og står som «Tell». Tell dem neste gang, eller sett dem til «Ved behov» under Varer.</div>`;
  h += auditCardHtml('oversikt'); // revisjon av leverandører nederst på Dispo-siden
  $('#view').innerHTML = h; bindSetupChecklist($('#view'));
  document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { const f = b.dataset.filter; UI.vStatus = f; UI.vSup=''; UI.vStore=''; UI.vSearch=''; UI.vTab = 'varer'; go('varer'); });
  bindItemRows(); bindCal();
}
/** Månedstall fra alle innleste resultatregnskap: «ÅÅÅÅ-MM» → nøkkeltall. Varekostnaden korrigeres for varelager der det finnes. */
function plMonths(items){
  const out = {};
  // Eldste først, så det nyeste regnskapet vinner når samme måned finnes flere steder
  for (const it of [...items].reverse()){
    const rep = it.report; if (!rep) continue;
    const find = (f) => rep.rows.find(f);
    const row = { salg: find(r => r.key === 'salg' && r.kind === 'subtotal'), vk: find(r => r.key === 'varekost' && r.kind === 'subtotal'), vkk: find(r => r.kind === 'subtotal' && /korrigert for varelager/i.test(r.label)), lonn: find(r => r.key === 'lonn' && r.kind === 'subtotal'), brutto: find(r => r.key === 'bruttofortjeneste' && r.kind === 'result'), ebitda: find(r => r.key === 'ebitda' && r.kind === 'result'), res: find(r => r.key === 'resultat_for_skatt' && r.kind === 'final') };
    rep.cols.forEach((c, i) => {
      if (c.kind !== 'actual' || !/^\d{4}-\d{2}$/.test(c.key)) return;
      const val = k => row[k] ? row[k].values[i] : null;
      const vk = val('vk'), vkk = val('vkk'); const adj = vkk != null && vk != null ? vk - vkk : 0;
      if (val('salg') == null) return;
      out[c.key] = { salg: val('salg'), varekost: vkk ?? vk, korrigert: vkk != null, lonn: val('lonn'), brutto: val('brutto') != null ? val('brutto') + adj : null, ebitda: val('ebitda') != null ? val('ebitda') + adj : null, res: val('res') != null ? val('res') + adj : null, source: it.name };
    });
  }
  return out;
}
function plHomeHtml(items, today){
  const M = plMonths(items); const keys = Object.keys(M).sort();
  if (!keys.length) return '<div class="muted small">Ingen resultatregnskap med månedstall er lest inn ennå.</div>';
  const cur = today.slice(0, 7); const m = M[cur] ? cur : keys[keys.length - 1];
  const prevYear = k => (+k.slice(0, 4) - 1) + k.slice(4);
  const sumKeys = ks => { const t = {salg: 0, varekost: 0, lonn: 0, brutto: 0, ebitda: 0, res: 0}; const has = {}; for (const k of ks){ const x = M[k]; if (!x) return null; for (const f in t) if (x[f] != null){ t[f] += x[f]; has[f] = 1; } } for (const f in t) if (!has[f]) t[f] = null; return t; };
  const ytdKeys = []; for (let i = 1; i <= +m.slice(5); i++) ytdKeys.push(m.slice(0, 5) + String(i).padStart(2, '0'));
  const A = M[m], B = M[prevYear(m)] || null;
  const Y = sumKeys(ytdKeys), YB = sumKeys(ytdKeys.map(prevYear));
  const monthLbl = k => new Intl.DateTimeFormat(CLOCK_LOC[UI_LANG()] || 'nb-NO', {month: 'long', year: 'numeric'}).format(pd(k + '-01'));
  const pc = (a, s) => a == null || !(s > 0) ? null : a / s * 100;
  const fmtK = v => v == null ? '<span class="muted">–</span>' : kr(v);
  const fmtP = v => v == null ? '' : `<div class="small muted">${(Math.round(v * 10) / 10).toLocaleString('nb-NO')} %</div>`;
  const chg = (a, b, cost) => { if (a == null || b == null || !b) return '<span class="muted">–</span>'; const d = (a - b) / Math.abs(b) * 100; const good = cost ? d <= 0 : d >= 0; return `<span class="${good ? 'pos' : 'neg'}">${d > 0 ? '+' : ''}${Math.round(d)} %</span>`; };
  const rows = [['Salgsinntekter', 'salg', false, false], ['Varekostnad', 'varekost', true, true], ['Bruttofortjeneste', 'brutto', false, true], ['Lønnskostnader', 'lonn', true, true], ['EBITDA', 'ebitda', false, true], ['Resultat før skatt', 'res', false, true]];
  const cell = (x, f, pct) => x ? `${fmtK(x[f])}${pct ? fmtP(pc(x[f], x.salg)) : ''}` : '<span class="muted">–</span>';
  const korr = A.korrigert || (B && B.korrigert);
  return `<div class="bk-wrap"><table class="pl-home"><thead><tr><th></th><th class="n notranslate">${esc(cap(monthLbl(m)))}</th><th class="n notranslate">${esc(cap(monthLbl(prevYear(m))))}</th><th class="n">Endring</th><th class="n">Hittil i år</th><th class="n">Hittil i fjor</th><th class="n">Endring</th></tr></thead><tbody>
    ${rows.map(([lbl, f, cost, pct]) => `<tr><td>${lbl}</td><td class="n"><b>${cell(A, f, pct)}</b></td><td class="n">${cell(B, f, pct)}</td><td class="n">${chg(A[f], B && B[f], cost)}</td><td class="n"><b>${cell(Y, f, pct)}</b></td><td class="n">${cell(YB, f, pct)}</td><td class="n">${chg(Y && Y[f], YB && YB[f], cost)}</td></tr>`).join('')}
  </tbody></table></div>
  <div class="small muted">${m !== cur ? `<span>Siste måned med regnskapstall</span> <span class="notranslate">(${esc(monthLbl(m))})</span><span>.</span> ` : ''}${korr ? '<span>Varekostnaden er korrigert for endring i varelageret, og bruttofortjeneste, EBITDA og resultat er justert tilsvarende.</span> ' : ''}${!B || !YB ? '<span>Les inn fjorårets regnskap i P/L for å sammenligne med i fjor.</span>' : ''}</div>`;
}
/** Halvsirkel-måler for en indikator: fem felt fra rødt (ikke tilfredsstillende) til grønt (meget god),
 *  nål for i år og en liten markør for i fjor. Hvert felt er like bredt; plasseringen innenfor feltet er lineær. */
function kfGauge(v, prev, steps, prevLabel){
  const lo = steps[0] - (steps[1] - steps[0]) * 2, hi = steps[3] + (steps[3] - steps[2]) * 2;
  const edges = [lo, ...steps, hi];
  const pos = x => { if (x == null || !Number.isFinite(x)) return null; if (x <= lo) return 0; if (x >= hi) return 1; for (let i = 0; i < 5; i++) if (x <= edges[i + 1]) return (i + (x - edges[i]) / (edges[i + 1] - edges[i])) / 5; return 1; };
  const cx = 70, cy = 66, R = 56, w = 12;
  const pt = (t, r) => { const a = Math.PI * (1 - t); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
  const arc = (t0, t1) => { const [x0, y0] = pt(t0, R), [x1, y1] = pt(t1, R); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${R} ${R} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  const cols = ['var(--red)', 'color-mix(in srgb,var(--red) 55%,var(--amber))', 'var(--amber)', 'color-mix(in srgb,var(--green) 60%,var(--amber))', 'var(--green)'];
  const segs = cols.map((c, i) => `<path d="${arc(i / 5 + 0.006, (i + 1) / 5 - 0.006)}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="butt"/>`).join('');
  const p = pos(v), q = pos(prev);
  const needle = p == null ? '' : (() => { const [x, y] = pt(p, R - 18); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="5" fill="var(--ink)"/>`; })();
  const tick = q == null ? '' : (() => { const [x0, y0] = pt(q, R + w / 2 + 1), [x1, y1] = pt(q, R + w / 2 + 8); return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="var(--muted)" stroke-width="3" stroke-linecap="round"><title>${esc(prevLabel)}</title></line>`; })();
  return `<svg class="kf-gauge" viewBox="-8 -10 156 82" role="img" aria-label="Måler: nål = i år, strek utenfor = ${esc(prevLabel)}">${segs}${tick}${needle}</svg>`;
}
/* Nøkkeltall som på Proff: indikatorer (likviditet, lønnsomhet, soliditet) og tabell – fra Tripletex via P/L-modulen */
let KF_HOME = null;
async function loadKfHome(fresh){ KF_HOME = {...(KF_HOME || {}), loading: true}; try { KF_HOME = {data: await api('GET', '/api/pl/nokkeltall' + (fresh ? '?ny=1' : ''))}; } catch(e){ KF_HOME = {err: e.message || 'Kunne ikke hente nøkkeltallene.'}; } if (view === 'oversikt' || view === 'pl') render(); else greetBar(); }
function kfHomeHtml(collapsible){
  if (!KF_HOME) loadKfHome();
  if (!KF_HOME || KF_HOME.loading && !KF_HOME.data) return '<div class="muted small">Henter nøkkeltall fra Tripletex …</div>';
  if (KF_HOME.err) return `<div class="muted small">${esc(KF_HOME.err)}</div>`;
  const D = KF_HOME.data; const V = D.values; const P = D.periods;
  const cls = r => ({'Meget god': 'kf-mg', 'God': 'kf-g', 'Tilfredsstillende': 'kf-t', 'Svak': 'kf-s', 'Ikke tilfredsstillende': 'kf-i'})[r] || '';
  const short = r => r === 'Tilfredsstillende' ? 'Tilfredsst.' : r === 'Ikke tilfredsstillende' ? 'Ikke tilfredsst.' : r;
  const fmtV = (v, unit) => v == null ? '–' : unit === '%' ? `${nf1.format(v)} %` : unit === 'x' ? nf1.format(v) : nf0.format(Math.round(v / 1000));
  // Grenser for vurderingene (samme som på serveren): ikke tilfredsst. | svak | tilfredsst. | god | meget god
  const STEPS = {likviditet: [0.5, 1, 1.5, 2], lonnsomhet: [1, 6, 10, 15], soliditet: [3, 10, 18, 40]};
  const ind = (title, key, vkey, unit) => { const r = D.ratings[key]; return `<div class="kf-ind click" data-kf="${vkey}" tabindex="0" role="button" aria-label="${title}: vis detaljer"><div class="kf-txt"><div class="kf-title">${title}</div><div class="kf-badge ${cls(r[1])}">${r[1] ? short(r[1]) : '–'}</div><div class="kf-v">${fmtV(V[vkey][1], unit)}</div><div class="small muted"><span>${esc(P[0].label)}:</span> <span class="${cls(r[0])}-t">${r[0] ? short(r[0]) : '–'}</span> ${fmtV(V[vkey][0], unit)}</div></div>${kfGauge(V[vkey][1], V[vkey][0], STEPS[key], P[0].label)}</div>`; };
  const rows = [['Totalrentabilitet i % (Lønnsomhet)', 'totalrentabilitet', '%'], ['Resultat av driften i %', 'driftsmargin', '%'], ['Egenkapitalens rentabilitet før skatt i %', 'ekRentabilitet', '%'], ['Likviditetsgrad 1', 'likviditetsgrad1', 'x'], ['Egenkapital i % (Soliditet)', 'egenkapitalandel', '%'], ['Gjeldsgrad', 'gjeldsgrad', 'x'], ['Driftsinntekter (i 1000)', 'driftsinntekter', 'k'], ['EBITDA (i 1000)', 'ebitda', 'k'], ['Resultat før skatt (i 1000)', 'resultatForSkatt', 'k']];
  return `<div class="grid g3 kf-inds">${ind('Likviditet', 'likviditet', 'likviditetsgrad1', 'x')}${ind('Lønnsomhet', 'lonnsomhet', 'totalrentabilitet', '%')}${ind('Soliditet', 'soliditet', 'egenkapitalandel', '%')}</div>
    ${collapsible ? `<details class="kf-more" ${UI.kfOpen ? 'open' : ''}><summary class="btn sm">${UI.kfOpen ? 'Skjul nøkkeltallstabellen' : 'Vis alle nøkkeltall'}</summary>` : ''}<div class="bk-wrap"><table class="kf-tab"><thead><tr><th>Beløp i 1000</th>${P.map(p => `<th class="n">${esc(p.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(([l, k, u]) => `<tr class="click" data-kf="${k}" tabindex="0"><td>${l} <span class="muted">›</span></td>${V[k].map(v => `<td class="n">${fmtV(v, u)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${D.mismatch ? `<div class="note warn small"><div><b>Avvik i ${D.mismatch.year}:</b> <span>Tripletex viser</span> ${kr(D.mismatch.tripletex)} <span>i driftsinntekter, mens det innsendte årsregnskapet viser</span> ${kr(D.mismatch.brreg)}. <span>Nøkkeltallene for</span> ${D.mismatch.year} <span>bruker årsregnskapet. Be regnskapsføreren sjekke posteringene i Tripletex.</span></div></div>` : ''}
    <div class="small muted">${D.sources && D.sources[0] === 'brreg' ? `<span>${esc(P[0].label)}:</span> <span>innsendt årsregnskap fra Brønnøysundregistrene (samme kilde som Proff), avskrivninger fra Tripletex.</span> <span>${esc(P[1].label)}:</span> <span>regnet ut fra Tripletex,</span>` : `<span>Regnet ut fra Tripletex:</span> <span>${esc(P[0].label)}</span> <span>er hele året,</span>`} <span>${esc(P[1].label)}</span> <span>er</span> ${fmtD(P[1].from)}–${fmtD(P[1].to)} <span>(ikke omregnet til helt år).</span> <span>Vurderingene følger vanlige tommelfingerregler: likviditetsgrad 1 over 2 er meget god og under 0,5 ikke tilfredsstillende; totalrentabilitet over 15 % er meget god og under 1 % ikke tilfredsstillende; egenkapitalandel over 40 % er meget god og under 3 % ikke tilfredsstillende.</span> <span>Trykk på et tall for å se hvordan det er regnet ut.</span> <button class="btn sm" id="kfRef">Hent på nytt</button></div>${collapsible ? '</details>' : ''}`;
}
/** Kort infolinje: omsetning fra kassen (Katria) hentes hver time, og når den sist ble hentet */
function katriaInfoHtml(inline){
  if (!KATRIA) loadKatria();
  if (!KATRIA || KATRIA.loading || KATRIA.err || !(KATRIA.lastOk || KATRIA.lastError)) return '';
  const osloDay = t => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Oslo'}).format(t); const today = osloDay(new Date());
  const at = s => { const t = new Date(s); const hm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; return osloDay(t) === today ? `<span>i dag kl.</span> ${hm}` : `${t.getDate()}.${t.getMonth() + 1}.${t.getFullYear()} <span>kl.</span> ${hm}`; };
  const td = KATRIA.days && KATRIA.days[today];
  const failed = KATRIA.lastError && (!KATRIA.lastOk || KATRIA.lastRun > KATRIA.lastOk);
  // Kort: «🕐 Kassen (Katria) hentes hver time · sist i dag kl. 07:26 · i dag så langt 12 345 kr»; null kr vises ikke (før åpning)
  const txt = `🕐 <span>Omsetning fra kassen (Katria) hentes hver time</span>${KATRIA.lastOk ? ` · <span>sist hentet</span> ${at(KATRIA.lastOk)}${td && td.net ? ` · <span>i dag så langt</span> ${kr(td.net)}` : ''}` : ''}.${failed ? ` <span style="color:var(--red)"><span>Siste henting feilet:</span> ${esc(KATRIA.lastError)}</span>` : ''}`;
  return inline ? `<span>${txt}</span>` : `<div class="small muted">${txt}</div>`;
}
/** Perioden og tidspunktet nøkkeltallene gjelder for (vises under overskriften) */
/** started: første måned med omsetning («ÅÅÅÅ-MM») når stedet åpnet i løpet av fjoråret */
function kfPeriodHtml(started, admin){
  const D = KF_HOME && KF_HOME.data; if (!D || !D.periods || D.periods.length < 2) return '';
  const P = D.periods; const f = s => { const [y, m, dd] = String(s).split('-'); return `${+dd}.${+m}.${y}`; };
  let at = '';
  if (D.fetchedAt){ const t = new Date(D.fetchedAt); at = ` (<span>hentet fra Tripletex</span> ${t.getDate()}.${t.getMonth() + 1}.${t.getFullYear()} <span>kl.</span> ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')})`; }
  const mon = started ? new Date(Date.UTC(+started.slice(0, 4), +started.slice(5) - 1, 1)).toLocaleDateString((document.documentElement.getAttribute('lang') || 'nb').replace(/^nb$/, 'nb-NO'), {month: 'long', year: 'numeric', timeZone: 'UTC'}) : '';
  const warn = started && started.slice(0, 4) === String(P[0].label) ? ` <span style="color:var(--ink);font-weight:600">⚠ <span>Tallene for</span> ${esc(P[0].label)} <span>er ikke komplette – stedet åpnet i</span> <span translate="no">${esc(mon)}</span><span>, så vurderingene for</span> ${esc(P[0].label)} <span>bygger på et kort driftsår.</span></span>` : '';
  const edit = admin ? ` <a href="#" data-kfopened>${started ? 'Endre åpningsmåned' : 'Åpnet nylig? Legg inn åpningsmåned'}</a>` : '';
  return `<div class="small muted plfj" style="margin-top:0"><b><span>Periode:</span> ${f(P[1].from)}–${f(P[1].to)}</b>${at}. <span>Lønnsomhet regnes av resultatet i perioden, likviditet og soliditet av balansen per</span> ${f(P[1].to)}<span>;</span> «${esc(P[0].label)}» <span>er hele året, med balansen per</span> ${f(P[0].to)}.${warn}${edit}</div>`;
}
/** Bor ned i et nøkkeltall: formel, tallene bak (fra Tripletex) for begge perioder, hva det betyr og vurderingsskala */
const KF_DEF = {
  likviditetsgrad1: {t: 'Likviditetsgrad 1', f: 'Omløpsmidler ÷ kortsiktig gjeld', why: 'Viser om bedriften kan betale regningene som forfaller det neste året med pengene og verdiene den har bundet i varelager, fordringer og bank. Under 1 betyr at kortsiktig gjeld er større enn omløpsmidlene.', steps: [0.5, 1, 1.5, 2], unit: 'x',
    parts: (D, i) => [['Omløpsmidler (varelager, fordringer, bank)', D.balance[i].omlop], ['Kortsiktig gjeld', D.balance[i].kortsiktig]], go: 'balanse'},
  totalrentabilitet: {t: 'Totalrentabilitet (lønnsomhet)', f: '(Driftsresultat + finansinntekter) ÷ gjennomsnittlig totalkapital', why: 'Viser hvor mye hele kapitalen i bedriften (eiendelene) gir i avkastning, uavhengig av hvordan den er finansiert.', steps: [1, 6, 10, 15], unit: '%',
    parts: (D, i) => [['Driftsresultat (EBIT)', D.pl[i].ebit], ['Finansinntekter', D.pl[i].finansinntekt], ['Totalkapital ved start', D.balanceStart && D.balanceStart[i] ? D.balanceStart[i].eiendeler : null], ['Totalkapital ved slutt', D.balance[i].eiendeler]], go: 'pl'},
  driftsmargin: {t: 'Resultat av driften i %', f: 'Driftsresultat (EBIT) ÷ driftsinntekter', why: 'Hvor mange kroner av hver hundrelapp i inntekt som blir igjen etter alle driftskostnader og avskrivninger.', unit: '%',
    parts: (D, i) => [['Driftsresultat (EBIT)', D.pl[i].ebit], ['Driftsinntekter', D.pl[i].driftsinntekter]], go: 'pl'},
  ekRentabilitet: {t: 'Egenkapitalens rentabilitet før skatt', f: 'Resultat før skatt ÷ gjennomsnittlig egenkapital', why: 'Avkastningen eierne får på pengene de har i bedriften. Blir misvisende høy eller lav når egenkapitalen er liten eller negativ.', unit: '%',
    parts: (D, i) => [['Resultat før skatt', D.pl[i].resultatForSkatt], ['Egenkapital ved start', D.balanceStart && D.balanceStart[i] ? D.balanceStart[i].egenkapital : null], ['Egenkapital ved slutt', D.balance[i].egenkapital]], go: 'pl'},
  egenkapitalandel: {t: 'Egenkapitalandel (soliditet)', f: 'Egenkapital ÷ totalkapital', why: 'Hvor stor del av eiendelene som er finansiert med eiernes penger. Jo høyere, desto bedre tåler bedriften tap.', steps: [3, 10, 18, 40], unit: '%',
    parts: (D, i) => [['Egenkapital (inkl. resultat som ikke er overført)', D.balance[i].egenkapital], ['Totalkapital (sum eiendeler)', D.balance[i].eiendeler]], go: 'balanse'},
  gjeldsgrad: {t: 'Gjeldsgrad', f: 'Gjeld ÷ egenkapital', why: 'Hvor mange kroner gjeld bedriften har per krone egenkapital. Høy gjeldsgrad gir høy risiko.', unit: 'x',
    parts: (D, i) => [['Sum gjeld', D.balance[i].gjeld], ['Egenkapital', D.balance[i].egenkapital]], go: 'balanse'},
  ebitda: {t: 'EBITDA', f: 'Driftsinntekter − driftskostnader (før av- og nedskrivninger)', why: 'Resultatet fra den daglige driften før avskrivninger, finansposter og skatt.', unit: 'k',
    parts: (D, i) => [['Driftsinntekter', D.pl[i].driftsinntekter], ['EBITDA', D.pl[i].ebitda], ['Driftsresultat (EBIT)', D.pl[i].ebit]], go: 'pl'},
  driftsinntekter: {t: 'Driftsinntekter', f: 'Salgsinntekter + andre driftsinntekter', why: 'Alle inntekter fra driften, uten merverdiavgift.', unit: 'k',
    parts: (D, i) => [['Salgsinntekter', D.pl[i].salg], ['Andre driftsinntekter', D.pl[i].driftsinntekter - D.pl[i].salg]], go: 'pl'},
  resultatForSkatt: {t: 'Resultat før skatt', f: 'Driftsresultat + finansinntekter − finanskostnader', why: 'Det bedriften har tjent (eller tapt) før skatt.', unit: 'k',
    parts: (D, i) => [['Driftsresultat (EBIT)', D.pl[i].ebit], ['Finansinntekter', D.pl[i].finansinntekt], ['Finanskostnader', D.pl[i].finanskostnad]], go: 'pl'},
};
function kfDrill(key){
  const D = KF_HOME && KF_HOME.data; const X = KF_DEF[key]; if (!D || !X) return;
  const P = D.periods; const V = D.values[key];
  const fv = v => v == null ? '–' : X.unit === '%' ? `${nf1.format(v)} %` : X.unit === 'x' ? nf1.format(v) : kr(v);
  const labels = ['Ikke tilfredsstillende', 'Svak', 'Tilfredsstillende', 'God', 'Meget god'];
  const scale = X.steps ? `<div class="grid" style="gap:4px"><b>Vurdering</b>${labels.map((l, i) => `<div class="row between small"><span>${l}</span><span class="muted">${i === 0 ? `under ${nf1.format(X.steps[0])}` : i === 4 ? `${nf1.format(X.steps[3])} eller mer` : `${nf1.format(X.steps[i - 1])} – ${nf1.format(X.steps[i])}`}${X.unit === '%' ? ' %' : ''}</span></div>`).join('')}<div class="small muted">Vanlige tommelfingerregler for norske foretak.</div></div>` : '';
  const parts = [0, 1].map(i => X.parts(D, i));
  const html = `<div class="row between"><h3>${X.t}</h3><button class="btn sm" data-close aria-label="Lukk">✕</button></div>
    <div class="grid g2" style="gap:8px">${P.map((p, i) => `<div class="tile"><span class="lbl">${esc(p.label)}</span><span class="big">${fv(V[i])}</span>${D.ratings[{likviditetsgrad1: 'likviditet', totalrentabilitet: 'lonnsomhet', egenkapitalandel: 'soliditet'}[key]] ? `<span class="small">${esc(D.ratings[{likviditetsgrad1: 'likviditet', totalrentabilitet: 'lonnsomhet', egenkapitalandel: 'soliditet'}[key]][i] || '')}</span>` : ''}</div>`).join('')}</div>
    <div><b>Slik regnes det ut</b><div class="small">${X.f}</div></div>
    <table class="kf-tab"><thead><tr><th>Tallene bak${D.sources && D.sources[0] === 'brreg' ? ' (' + esc(P[0].label) + ': årsregnskapet, ' + esc(P[1].label) + ': Tripletex)' : ' (fra Tripletex)'}</th>${P.map(p => `<th class="n">${esc(p.label)}</th>`).join('')}</tr></thead><tbody>${parts[0].map((r, j) => `<tr><td>${r[0]}</td>${[0, 1].map(i => `<td class="n">${parts[i][j][1] == null ? '–' : kr(parts[i][j][1])}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <div><b>Hva det betyr</b><div class="small">${X.why}</div></div>
    ${scale}
    <div class="small muted">${esc(P[0].label)}: ${fmtD(P[0].from)}–${fmtD(P[0].to)} · ${esc(P[1].label)}: ${fmtD(P[1].from)}–${fmtD(P[1].to)} (ikke omregnet til helt år).</div>
    ${MODE_API && BOOT && BOOT.pl ? `<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="kfGo">${X.go === 'balanse' ? 'Åpne balansen' : 'Åpne resultatregnskapet'}</button></div>` : ''}`;
  drawer(`<div class="grid" style="gap:14px">${html}</div>`, d => { const g = d.querySelector('#kfGo'); if (g) g.onclick = () => { closeLayer(); if (window.PLS) window.PLS.mode = X.go === 'balanse' ? 'balanse' : null; go('pl'); }; });
}
/** Klikk og tastatur på nøkkeltallene (Oversikt og P/L) */
function bindKf(root){
  (root || document).querySelectorAll('[data-kf]').forEach(el => { el.onclick = () => kfDrill(el.dataset.kf); el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); kfDrill(el.dataset.kf); } }; });
  const dm = (root || document).querySelector('.kf-more'); if (dm) dm.ontoggle = () => { UI.kfOpen = dm.open; const sm = dm.querySelector('summary'); if (sm) sm.textContent = dm.open ? 'Skjul nøkkeltallstabellen' : 'Vis alle nøkkeltall'; };
  const r = (root || document).querySelector('#kfRef'); if (r) r.onclick = e => { e.stopPropagation(); KF_HOME = null; loadKfHome(true); render(); };
}
/* Kassen (Katria): i går og i dag, hentet hver time via innloggingen i hvelvet */
let KATRIA = null, KATRIA_SYNCING = false;
/** «Hent nå» på kassekortet (administrator): henter omsetningen fra Katria med en gang. Kortet vises både på Oversikt og Økonomi, derfor ett felles klikk-lytter. */
document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('[data-katria-sync]'); if (!b || KATRIA_SYNCING) return;
  KATRIA_SYNCING = true; b.disabled = true; b.innerHTML = '<span class="spin"></span> Henter …';
  try { const r = await api('POST', '/api/katria', {}); KATRIA = r.doc; toast(`Hentet fra Katria: ${r.days.map(d => `${fmtD(d.date)} ${kr(d.net)}`).join(' · ')}`); }
  catch(err){ toast(err.message || 'Hentingen fra Katria feilet.'); try { KATRIA = await api('GET', '/api/katria'); } catch(_){} }
  KATRIA_SYNCING = false; render();
});
let KATRIA_POLL = 0;
async function loadKatria(quiet){ if (!quiet) KATRIA = {loading: true}; try { KATRIA = await api('GET', '/api/katria'); } catch(e){ if (!quiet) KATRIA = {err: e.message}; } if (view === 'oversikt' || view === 'pl') render(); else headerLamps();
  // Serveren henter i bakgrunnen når tallene er gamle: spør igjen om 45 sek (inntil 4 ganger) til hentingen er ferdig
  clearTimeout(KATRIA_POLL); if (KATRIA && KATRIA.syncing){ const n = (loadKatria.n = (loadKatria.n || 0) + 1); if (n <= 4) KATRIA_POLL = setTimeout(() => loadKatria(true), 45000); } else loadKatria.n = 0; }
function katriaCardHtml(){
  if (!KATRIA) loadKatria();
  if (!KATRIA || KATRIA.loading || KATRIA.err) return '';
  const days = Object.keys(KATRIA.days || {}).sort();
  if (!days.length && !KATRIA.lastError) return '';
  const today = C.today; const yd = addDays(today, -1);
  const show = days.filter(d => d <= today).slice(-2);
  const tile = d => { const x = KATRIA.days[d]; const ly = x.netLastYear ? Math.round((x.net / x.netLastYear - 1) * 1000) / 10 : null;
    // Hentet før dagen var over (f.eks. sist hentet i går kveld): tallet kan være for lavt
    const early = d < today && x.fetchedAt && new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Oslo'}).format(new Date(x.fetchedAt)) <= d;
    const help = qh(`<span>Netto salg (eks. mva og rabatter) for</span> ${fmtD(d)}${pd(d).getFullYear()}${d === today ? ' <span>så langt i dag</span>' : ''}: ${kr(x.net)}.${x.guests ? `<br><span>Per gjest:</span> ${kr(x.net)} / ${nf0.format(x.guests)} = ${kr(x.net / x.guests)}` : ''}${ly != null ? `<br><span>Mot samme dag i fjor:</span> ${kr(x.netLastYear)}` : ''}`, `<span>Kassen (Katria), hentet</span> ${x.fetchedAt ? new Date(x.fetchedAt).toLocaleTimeString('nb-NO', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo'}) : ''}`);
    return `<div class="tile ${early ? 'amber' : ''}"><span class="lbl">${d === today ? 'I dag så langt' : d === yd ? 'I går' : fmtD(d)}</span>${help}${early ? `<span class="small" style="color:var(--amber)"><span>Ikke komplett – hentet kl.</span> ${new Date(x.fetchedAt).toLocaleTimeString('nb-NO', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo'})}</span>` : ''}<span class="big">${kr(x.net)}</span><span class="small muted">${x.guests != null ? `${nf0.format(x.guests)} gjester` : ''}${x.tickets != null ? ` · ${nf0.format(x.tickets)} kvitteringer` : ''}</span><span class="small">${x.guests ? `<span>${kr(x.net / x.guests)} per gjest</span>` : ''}${ly != null ? ` · <span class="${ly >= 0 ? 'pos' : 'neg'}">${ly > 0 ? '+' : ''}${nf1.format(ly)} %</span> <span class="muted">mot i fjor</span>` : ''}</span></div>`; };
  return `<div class="card grid home-card" style="gap:12px"><div class="row between"><div><h3>Omsetning</h3><div class="small muted">i dag og i går, fra kassen (Katria)</div></div><div class="row" style="gap:8px"><span class="small muted">${KATRIA.lastOk ? `hentet ${new Date(KATRIA.lastOk).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}` : ''}</span>${PERMS.admin ? `<button class="btn sm" data-katria-sync title="Hent omsetningen fra kassasystemet nå" ${KATRIA_SYNCING ? 'disabled' : ''}>${KATRIA_SYNCING ? '<span class="spin"></span> Henter …' : '<span aria-hidden="true">↻</span> <span>Hent nå</span>'}</button>` : ''}</div></div>
    ${KATRIA.lastError ? `<div class="note warn small"><div><b>Siste henting feilet:</b> ${esc(KATRIA.lastError)}</div></div>` : ''}
    ${show.length ? `<div class="grid g2 home-tiles">${show.reverse().map(tile).join('')}</div>` : ''}
    <div class="small muted">${KATRIA.syncing && !KATRIA_SYNCING ? '<span class="spin"></span> <span>Henter ferske tall fra kassen …</span> ' : ''}<span>Netto salg (eks. mva og rabatter) fra kassasystemet. Hentes automatisk hver time og når appen åpnes.</span></div></div>`;
}
/* ================= VARE OG LAGER (nøkkeltall) =================
 * Varekost %, lagerverdi (med omløp og siste telling) og avskrivning % for valgt måned/kvartal/år.
 * Hovedsammenligningen er mot samme periode i fjor (bransjen er sesongbasert); forrige periode vises som en mindre linje.
 * Mangler fjorårstall (f.eks. nyåpnet sted), brukes forrige periode som hovedsammenligning.
 * Vises på Oversikt og på Økonomi for administrator og dem med P/L-tilgang (bygger på omsetningstall). */
const VL_TARGET_VAREKOST = 30; // mål for varekost i % av omsetning (vanlig tommelfingerregel for norske serveringssteder)
const VL_PER = [['m', 'Måned'], ['q', 'Kvartal'], ['y', 'År']];
(function(){ try { const s = JSON.parse(localStorage.getItem('restoq-vl') || '{}'); UI.vlPer = s.per || 'm'; UI.vlCmp = s.cmp || 'yoy'; } catch(e){ UI.vlPer = 'm'; UI.vlCmp = 'yoy'; } UI.vlOff = 0; })();
const vlSave = () => { try { localStorage.setItem('restoq-vl', JSON.stringify({per: UI.vlPer, cmp: UI.vlCmp})); } catch(e){} };
const vlIso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const vlLastDay = (y, m) => new Date(y, m, 0).getDate();
/** Periode nr. off (0 = nåværende) av typen per: {from, to (hele perioden), y, m (første måned), n (antall måneder)} */
function vlPeriod(per, off, today){
  const y0 = +today.slice(0, 4), m0 = +today.slice(5, 7);
  const n = per === 'y' ? 12 : per === 'q' ? 3 : 1;
  let idx = per === 'y' ? y0 * 12 : y0 * 12 + (per === 'q' ? Math.floor((m0 - 1) / 3) * 3 : m0 - 1);
  idx += off * n;
  const y = Math.floor(idx / 12), m = idx % 12 + 1;
  const ey = Math.floor((idx + n - 1) / 12), em = (idx + n - 1) % 12 + 1;
  return {from: vlIso(y, m, 1), to: vlIso(ey, em, vlLastDay(ey, em)), y, m, n, per};
}
function vlLabel(P){
  const loc = CLOCK_LOC[UI_LANG()] || 'nb-NO';
  if (P.per === 'y') return String(P.y);
  if (P.per === 'q'){ const q = Math.floor((P.m - 1) / 3) + 1; return UI_LANG() === 'nb' ? `${q}. kv. ${P.y}` : `Q${q} ${P.y}`; }
  return cap(new Intl.DateTimeFormat(loc, {month: 'long', year: 'numeric'}).format(new Date(P.y, P.m - 1, 1)));
}
/** Flytter en dato et antall måneder (dag kappes til siste dag i måneden) */
function vlShiftMonths(s, k){ const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10); const idx = y * 12 + m - 1 + k; const ny = Math.floor(idx / 12), nm = idx % 12 + 1; return vlIso(ny, nm, Math.min(d, vlLastDay(ny, nm))); }
/** Omsetning (eks. mva) i perioden: per dag fra kassen (Katria) eller Planday, ellers hele måneder fra innleste resultatregnskap */
function vlRevenue(from, to){
  const kd = (KATRIA && KATRIA.days) || {}, pdd = (S.planday && S.planday.days) || {};
  let sum = 0, have = 0, days = 0; const srcs = new Set();
  for (let d = from; d <= to; d = addDays(d, 1)){
    days++;
    const k = kd[d], p = pdd[d];
    if (k && k.net != null){ sum += k.net; have++; srcs.add('kassen'); }
    else if (p && p.actual != null){ sum += p.actual; have++; srcs.add('Planday'); }
  }
  const cov = days ? have / days : 0;
  // Resultatregnskap: bare når perioden består av hele måneder og alle finnes
  const M = PL_HOME && PL_HOME.items ? plMonths(PL_HOME.items) : {};
  if (cov < 0.9 && from.slice(8) === '01' && to === vlIso(+to.slice(0, 4), +to.slice(5, 7), vlLastDay(+to.slice(0, 4), +to.slice(5, 7)))){
    let s = 0, ok = true; for (let d = from.slice(0, 7); d <= to.slice(0, 7); d = vlShiftMonths(d + '-01', 1).slice(0, 7)){ if (!M[d] || M[d].salg == null){ ok = false; break; } s += M[d].salg; }
    if (ok) return {v: s, src: 'regnskapet', partial: false};
  }
  if (!have) return null;
  return {v: sum, src: [...srcs].join(' og '), partial: cov < 0.9};
}
/** Varekjøp (eks. mva) i perioden: godkjente leverandørfakturaer; uten fakturaer i Restoq brukes mottatte bestillinger */
function vlPurchases(from, to){
  if (S.invoices.length){
    const first = S.invoices.map(i => i.invoiceDate).filter(Boolean).sort()[0];
    if (!first || to < first) return null;
    const v = S.invoices.filter(i => i.status !== 'avvist' && i.invoiceDate && i.invoiceDate >= from && i.invoiceDate <= to).reduce((t, i) => t + (i.amountExVat ?? i.amount ?? 0), 0);
    return {v, src: 'leverandørfakturaer', partial: daysBetween(from, first) > 7};
  }
  const rcv = S.orders.filter(o => o.status === 'mottatt' && o.deliveryDate);
  const first = rcv.map(o => o.deliveryDate).sort()[0];
  if (!first || to < first) return null;
  const v = rcv.filter(o => o.deliveryDate >= from && o.deliveryDate <= to).reduce((s, o) => s + o.lines.reduce((a, l) => a + (l.recv != null ? l.recv : l.qty) * (l.price ?? vlPrice(l.id) ?? 0), 0), 0);
  return {v, src: 'mottatte bestillinger', partial: daysBetween(from, first) > 7};
}
/** Innpris for en vare (fra varelista) */
function vlPrice(id){ const r = C && C.items ? C.items.find(x => x.id === id) : null; return r ? r.price || 0 : 0; }
/** Verdien av en fullført varetelling */
function vlCountValue(c){
  if (c.signed && c.signed.actualValue != null) return c.signed.actualValue;
  return Object.entries(c.lines || {}).reduce((s, [id, l]) => s + (l && l.q != null && l.q !== '' ? Number(l.q) * (l.p ?? vlPrice(id) ?? 0) : 0), 0);
}
/** Lagerverdi på en dato: telling innenfor ±7 dager, eller beregnet verdi nå når datoen er i dag */
function vlStockAt(d){
  if (d >= C.today && C.cur) return {v: C.items.reduce((s, r) => s + r.value, 0), date: C.today, calc: true};
  const done = S.counts.filter(c => c.status === 'fullført' && c.date && Math.abs(daysBetween(c.date, d)) <= 7).sort((a, b) => Math.abs(daysBetween(a.date, d)) - Math.abs(daysBetween(b.date, d)));
  return done[0] ? {v: vlCountValue(done[0]), date: done[0].date} : null;
}
/** Kassert (ikke uttak) i perioden */
function vlWaste(from, to){ return S.waste.filter(w => w.date >= from && w.date <= to && reasonInfo(w.reason).t === 'kassert').reduce((s, w) => s + (w.value || 0), 0); }
/** Alle tallene for ett tidsrom */
function vlFigures(from, to, cmp){
  const rev = vlRevenue(from, to), buy = vlPurchases(from, to);
  // Sammenligningsperioder med ufullstendige tall (før dataene startet) brukes ikke – de ville gitt misvisende endringer
  if (cmp && ((buy && buy.partial) || (rev && rev.partial))) return {rev: null, buy: null, vk: null, sv: null};
  const s0 = vlStockAt(addDays(from, -1)), s1 = vlStockAt(to);
  const adj = buy && s0 && s1 ? s0.v - s1.v : null;
  const cogs = buy ? buy.v + (adj || 0) : null;
  // Avskrivninger registreres først etter at stedet begynte å telle i Restoq: tidligere perioder sammenlignes ikke
  const fc = firstCountDate(); const wasteOk = !cmp || (fc && from >= addDays(fc, -7));
  return {rev, buy, adjusted: adj != null, cogs, vk: rev && rev.v > 0 && cogs != null ? cogs / rev.v * 100 : null,
    waste: vlWaste(from, to), sv: wasteOk && buy && buy.v > 0 ? vlWaste(from, to) / buy.v * 100 : null};
}
function vlCard(opts){
  if (!KATRIA && MODE_API) loadKatria();
  if (!PL_HOME && MODE_API && BOOT && BOOT.pl) loadPlHome();
  const today = C.today;
  const P = vlPeriod(UI.vlPer, UI.vlOff, today);
  if (P.from > today){ UI.vlOff = 0; return vlCard(opts); }
  const to = P.to < today ? P.to : today; const partial = to < P.to;
  const len = daysBetween(P.from, to);
  // Sammenligning: samme datoer i fjor, og forrige periode med like mange dager (så «hittil» sammenlignes med «hittil»)
  const yFrom = vlShiftMonths(P.from, -12), yTo = vlShiftMonths(to, -12);
  const pFrom = vlShiftMonths(P.from, -P.n), pTo = (() => { const e = addDays(pFrom, len); const pEnd = addDays(P.from, -1); return e < pEnd ? e : pEnd; })();
  const A = vlFigures(P.from, to), Y = vlFigures(yFrom, yTo, true), Pp = vlFigures(pFrom, pTo, true);
  const yLbl = vlLabel({...P, y: P.y - 1}), pLbl = vlLabel(vlPeriod(UI.vlPer, UI.vlOff - 1, today));
  const same = partial ? ' <span>(samme dager)</span>' : '';
  const pp = (a, b) => a == null || b == null ? null : a - b;
  // Hovedendring (stor, fargekodet) og sekundær (liten). Mangler hovedsammenligningen, flyttes den andre opp.
  const chg = (a, y, p, unit, lowerIsGood) => {
    const fmt = (d, lbl) => { if (d == null) return null; const good = lowerIsGood ? d <= 0 : d >= 0; const s = unit === 'pp' ? `${d > 0 ? '+' : ''}${nf1.format(d)} pp` : `${d > 0 ? '+' : ''}${nf1.format(d)} %`; return {s, good, lbl}; };
    const dY = unit === 'pp' ? pp(a, y) : a != null && y ? (a / y - 1) * 100 : null;
    const dP = unit === 'pp' ? pp(a, p) : a != null && p ? (a / p - 1) * 100 : null;
    const yo = fmt(dY, yLbl), mo = fmt(dP, pLbl);
    let main = UI.vlCmp === 'yoy' ? yo : mo, sec = UI.vlCmp === 'yoy' ? mo : yo, note = '';
    if (!main && sec){ note = UI.vlCmp === 'yoy' ? '<span>Ingen fjorårstall</span> – ' : '<span>Ingen tall for forrige periode</span> – '; main = sec; sec = null; }
    if (!main) return `<span class="small muted">${a == null ? '' : 'Ingen tall å sammenligne med'}</span>`;
    return `<span class="vl-chg ${main.good ? 'pos' : 'neg'}">${note ? `<span class="muted vl-fb">${note}</span>` : ''}${main.s} <span>vs.</span> <span class="notranslate">${esc(main.lbl)}</span>${same}</span>${sec ? `<span class="small muted">${sec.s} <span>vs.</span> <span class="notranslate">${esc(sec.lbl)}</span>${same}</span>` : ''}`;
  };
  // Varekost % (er fakturaer ikke godkjent, mangler varekjøp og tallet er trolig for lavt)
  const pend = MODE_API ? nInv() : 0;
  let vkTile;
  if (A.vk != null){
    const over = A.vk > VL_TARGET_VAREKOST;
    vkTile = `<div class="tile vl-tile ${over ? 'red vl-alert' : pend ? 'amber' : 'green'}"><span class="lbl">Varekost % ${insStar('vk')}</span>${qh(`${A.adjusted ? `<span>Varekjøp</span> ${kr(A.buy.v)} ${A.cogs >= A.buy.v ? '+' : '−'} <span>endring i varelageret</span> ${kr(Math.abs(A.cogs - A.buy.v))} = ${kr(A.cogs)}<br>` : ''}${kr(A.cogs)} / ${kr(A.rev.v)} = ${nf1.format(A.vk)} %`, `<span>Varekjøp:</span> ${esc(A.buy.src)}. <span>Omsetning:</span> ${esc(A.rev.src)}`, `<span>Bare godkjente fakturaer er med. Mål:</span> ≤ ${VL_TARGET_VAREKOST} %.`)}<span class="big">${nf1.format(A.vk)} %</span>
      ${!over && pend ? `<span class="small vl-low">${'<span>Trolig for lavt</span>'} – ${pend} <span>${pend === 1 ? 'faktura er' : 'fakturaer er'} ikke godkjent</span></span>` : `<span class="small ${over ? 'neg' : 'pos'}">${over ? '<span>Over målet</span>' : '<span>Innenfor målet</span>'} (≤ ${VL_TARGET_VAREKOST} %)</span>`}
      <span class="vl-bar" role="img" aria-label="${nf1.format(A.vk)} % mot målet ${VL_TARGET_VAREKOST} %"><i class="${over ? 'over' : !over && pend ? 'low' : ''}" style="width:${Math.min(100, A.vk / (VL_TARGET_VAREKOST * 4 / 3) * 100).toFixed(1)}%"></i><b style="left:75%"></b><em style="left:75%"><span>mål</span> ${VL_TARGET_VAREKOST} %</em></span>${chg(A.vk, Y.vk, Pp.vk, 'pp', true)}
      <span class="small muted">${kr(A.cogs)} <span>av</span> ${kr(A.rev.v)}${A.rev.partial ? ' <span>(omsetning mangler for noen dager)</span>' : ''}${A.buy.partial ? ' <span>(fakturaer mangler for starten av perioden)</span>' : ''}</span></div>`;
  } else {
    vkTile = `<div class="tile vl-tile"><span class="lbl">Varekost % ${insStar('vk')}</span><span class="big">–</span><span class="small muted">${!A.buy ? '<span>Registrer leverandørfakturaer for å se varekostnaden.</span>' : `<span>Varekjøp</span> ${kr(A.buy.v)}. <span>Koble til kassen, Planday eller les inn resultatregnskap for å regne ut andelen av omsetningen.</span>`}</span></div>`;
  }
  // Lagerverdi nå, omløp og siste telling
  const stock = C.cur ? C.items.reduce((s, r) => s + r.value, 0) : null;
  const last4 = vlPurchases(addDays(today, -27), today); const perWeek = last4 && last4.v > 0 ? last4.v / 4 : null;
  const turn = stock != null && perWeek ? stock / perWeek : null;
  const age = C.cur ? daysBetween(C.cur.date, today) : null;
  const ageCls = age == null ? 'neg' : age > 35 ? 'neg' : age > 21 ? 'warn' : 'muted';
  const yStock = vlStockAt(vlShiftMonths(today, -12));
  const lvTile = `<button class="tile vl-tile ${age == null || age > 35 ? 'amber' : 'blue'}" data-go="telling"><span class="lbl">Lagerverdi nå ${insStar('lv')}</span>${stock != null ? qh(`<span>Antall × pris for alle varer etter siste telling:</span> ${kr(stock)}${turn != null ? `<br><span>Omløp:</span> ${kr(stock)} / ${kr(perWeek)} <span>per uke</span> = ${nf1.format(turn)} <span>uker</span>` : ''}`, '<span>Varetellingen i Restoq; varekjøp fra leverandørfakturaene</span>') : ''}<span class="big">${stock != null ? kr(stock) : '–'}</span>
    ${turn != null ? `<span class="small"><b>${nf1.format(turn)}</b> <span>ukers omløp</span> <span class="muted">(<span>varekjøp siste 4 uker</span>)</span></span>` : '<span class="small muted">Omløp vises når det finnes varekjøp de siste 4 ukene.</span>'}
    <span class="small vl-age ${ageCls}">${age == null ? '<span>Ingen varetelling ennå</span>' : `<span>Talt</span> ${age === 0 ? '<span>i dag</span>' : `${age} <span>${age === 1 ? 'dag' : 'dager'} siden</span>`}${age > 35 ? ' – <span>tell på nytt</span>' : ''}`}</span>
    ${stock != null && yStock ? `<span class="small muted"><span>Samme tid i fjor:</span> ${kr(yStock.v)}</span>` : ''}</button>`;
  // Avskrivning % (kassert, ikke personalmat/representasjon) av varekjøp
  const svTile = `<button class="tile vl-tile" data-go="svinn"><span class="lbl">Avskrivning % ${insStar('sv')}</span>${A.sv != null ? qh(`${kr(A.waste)} / ${kr(A.buy.v)} = ${nf1.format(A.sv)} %`, '<span>Avskrivninger registrert i Restoq; varekjøp fra leverandørfakturaene</span>', '<span>Personalmat og representasjon er ikke med.</span>') : ''}<span class="big">${A.sv != null ? nf1.format(A.sv) + ' %' : '–'}</span>
    ${A.sv != null ? chg(A.sv, Y.sv, Pp.sv, 'pp', true) : ''}<span class="small muted">${A.sv != null ? `${kr(A.waste)} <span>kassert av</span> ${kr(A.buy.v)} <span>i varekjøp</span>` : '<span>Krever varekjøp i perioden.</span>'}</span></button>`;
  const src = [A.rev && `<span>Omsetning fra</span> ${esc(A.rev.src)}`, A.buy && `<span>${A.rev ? 'varekjøp fra' : 'Varekjøp fra'}</span> ${esc(A.buy.src)}`].filter(Boolean).join(', ');
  const per = `${vlLabel(P)}${partial ? ` <span class="muted">(${fmtD(P.from)}–${fmtD(to)})</span>` : ''}`;
  return `<div class="${opts && opts.embed ? 'grid vl vl-embed' : 'card grid home-card home-wide vl'}" style="gap:12px"${opts && opts.tour ? ' data-pltour="varelager"' : ''}>
    ${opts && opts.embed ? '' : '<div class="row between vl-head"><h3>Vare og lager</h3></div>'}
    <div class="row between vl-ctrl">
      <div class="row vl-nav"><button class="btn sm" data-vl-off="-1" aria-label="Forrige periode">‹</button><b class="notranslate">${per}</b><button class="btn sm" data-vl-off="1" aria-label="Neste periode" ${UI.vlOff >= 0 ? 'disabled' : ''}>›</button></div>
      <div class="row vl-tg"><div class="segsm">${[['yoy', 'vs. fjoråret'], ['mom', 'vs. forrige periode']].map(([k, l]) => `<button class="btn sm ${UI.vlCmp === k ? 'on' : ''}" data-vl-cmp="${k}">${l}</button>`).join('')}</div>
      <div class="segsm">${VL_PER.map(([k, l]) => `<button class="btn sm ${UI.vlPer === k ? 'on' : ''}" data-vl-per="${k}">${l}</button>`).join('')}</div></div>
    </div>
    <div class="grid g3 home-tiles">${vkTile}${lvTile}${svTile}</div>
    <div class="small muted">${src ? src + '. ' : ''}${A.cogs != null ? (A.adjusted ? '<span>Varekostnaden er korrigert for endring i varelageret (tellinger ved start og slutt av perioden).</span> ' : '<span>Varekostnaden er varekjøp i perioden, ikke korrigert for lagerendring (krever varetelling ved start og slutt av perioden).</span> ') : ''}<span>Avskrivning regnes av kassert vare; personalmat og representasjon (uttak) og R&amp;D (menytesting) holdes utenfor. Alle beløp eks. mva.</span></div>
  </div>`;
}
// Knappene i kortet (delegert, så de virker både på Oversikt og Økonomi)
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-vl-off],[data-vl-cmp],[data-vl-per]'); if (!b) return;
  if (b.dataset.vlOff) UI.vlOff = Math.min(0, UI.vlOff + Number(b.dataset.vlOff));
  if (b.dataset.vlCmp){ UI.vlCmp = b.dataset.vlCmp; vlSave(); }
  if (b.dataset.vlPer){ UI.vlPer = b.dataset.vlPer; UI.vlOff = 0; vlSave(); }
  render();
});
/* ================= RESTOQ-INNSIKT =================
 * Restoq finner avvikene selv med faste regler (insightSignals). Claude forklarer dem og foreslår tiltak når lederen
 * trykker «Forklar med AI» (/api/insights). Analysene inneholder omsetningstall og hentes derfor bare for administrator
 * og dem med P/L-tilgang, aldri via /api/data. Vises øverst på Oversikt og på Økonomi. */
let INS = null, INS_BUSY = false, INS_SIG = [];
const insAllowed = () => MODE_API && !PL_ONLY && !NO_RESTOQ && (PERMS.admin || PERMS.pl);
async function loadInsights(){ INS = {...(INS || {}), loading: true}; try { INS = await api('GET', '/api/insights'); } catch(e){ INS = {err: e.message || 'Kunne ikke hente innsikten.'}; } if (view === 'oversikt' || view === 'pl') render(); }
const INS_SEV = {kritisk: ['Kritisk', 'red'], advarsel: ['Advarsel', 'amber'], trend: ['Trend', 'green']};
const INS_ORDER = {kritisk: 0, advarsel: 1, trend: 2};
const INS_LINK = {bestill: 'Åpne Bestill', varer: 'Åpne Varer', svinn: 'Åpne Avskrivning', telling: 'Gå til varetelling', leverandorer: 'Åpne Leverandører', faktura: 'Åpne Varekontroll', revisjon: 'Åpne revisjonen', staff: 'Åpne Personal', pl: 'Åpne Økonomi', oppsett: 'Åpne Innstillinger'};
const insPp = d => `${d > 0 ? '+' : ''}${nf1.format(Math.round(d * 10) / 10)} pp`;
/** Månedsetikett for en dato («ÅÅÅÅ-MM-DD») */
const insMonthLbl = s => vlLabel({per: 'm', y: +s.slice(0, 4), m: +s.slice(5, 7)});
/** Avvikene akkurat nå. Hvert avvik har en stabil nøkkel (type + periode), så forklaringen kan kobles til det. */
function insightSignals(){
  if (!C || !C.items) return [];
  const today = C.today, out = [];
  // Inneværende måned fra og med den 10.; før det forrige hele måned (for få dager gir tilfeldige utslag)
  const P = +today.slice(8) >= 10 ? vlPeriod('m', 0, today) : vlPeriod('m', -1, today);
  const to = P.to < today ? P.to : today, partial = to < P.to, len = daysBetween(P.from, to);
  const yF = vlShiftMonths(P.from, -12), yT = vlShiftMonths(to, -12);
  const pF = vlShiftMonths(P.from, -1), pEnd = addDays(P.from, -1), pT = addDays(pF, len) < pEnd ? addDays(pF, len) : pEnd;
  const A = vlFigures(P.from, to), Y = vlFigures(yF, yT, true), Pp = vlFigures(pF, pT, true);
  const per = vlLabel(P) + (partial ? ` (${fmtD(P.from)}–${fmtD(to)})` : ''), mk = P.from.slice(0, 7);
  const cmpOf = (a, y, p) => a == null ? null : y != null ? {d: a - y, lbl: insMonthLbl(yF)} : p != null ? {d: a - p, lbl: insMonthLbl(pF)} : null;
  const period = {from: P.from, to, label: per, comparedTo: Y.rev ? `${yF}–${yT}` : `${pF}–${pT}`};
  // 1. Varekost over målet eller klart opp
  if (A.vk != null){
    const c = cmpOf(A.vk, Y.vk, Pp.vk);
    const sev = A.vk > VL_TARGET_VAREKOST + 5 ? 'kritisk' : A.vk > VL_TARGET_VAREKOST ? 'advarsel' : c && c.d >= 3 ? 'trend' : null;
    if (sev) out.push({key: `vk:${mk}`, sev, metric: 'vk', go: 'varer',
      title: sev === 'trend' ? `Varekost opp ${insPp(c.d)} til ${nf1.format(A.vk)} % (${vlLabel(P)})` : `Varekost ${nf1.format(A.vk)} % i ${vlLabel(P).toLowerCase()} – over målet på ${VL_TARGET_VAREKOST} %`,
      detail: `${per}: ${kr(A.cogs)} i varekostnad av ${kr(A.rev.v)} i omsetning${c ? `, ${insPp(c.d)} mot ${c.lbl}` : ''}.`,
      facts: {period, costOfGoodsPct: Math.round(A.vk * 10) / 10, targetPct: VL_TARGET_VAREKOST, costOfGoods: Math.round(A.cogs), revenue: Math.round(A.rev.v), revenueSource: A.rev.src, adjustedForStockChange: A.adjusted,
        comparison: c ? {label: c.lbl, changePp: Math.round(c.d * 10) / 10} : null, purchasesBySupplier: insBySupplier(P.from, to), purchasesBySupplierBefore: insBySupplier(Y.rev ? yF : pF, Y.rev ? yT : pT)}});
  }
  // 2. Avskrivning høy eller stigende
  if (A.sv != null){
    const c = cmpOf(A.sv, Y.sv, Pp.sv);
    const sev = A.sv >= 3 ? 'advarsel' : c && c.d >= 1 ? 'trend' : null;
    if (sev) out.push({key: `sv:${mk}`, sev, metric: 'sv', go: 'svinn',
      title: `Avskrivning ${nf1.format(A.sv)} % av varekjøpet i ${vlLabel(P).toLowerCase()}${c ? ` (${insPp(c.d)})` : ''}`,
      detail: `${per}: ${kr(A.waste)} kassert av ${kr(A.buy.v)} i varekjøp${c ? `, ${insPp(c.d)} mot ${c.lbl}` : ''}.`,
      facts: {period, writeOffPct: Math.round(A.sv * 10) / 10, discarded: Math.round(A.waste), purchases: Math.round(A.buy.v), comparison: c ? {label: c.lbl, changePp: Math.round(c.d * 10) / 10} : null, ...insWasteDetail(P.from, to)}});
  }
  if (C.cur){
    // 3. Overlager: varer som holder langt lenger enn bestillingssyklusen
    const sup = SET().suppliers || {};
    const ov = C.items.filter(r => r.active && r.cover != null && r.cover > Math.max(28, 2 * (r.horizon || 0)) && r.value >= 300).sort((a, b) => b.value - a.value);
    const ovSum = ov.reduce((s, r) => s + r.value, 0);
    if (ovSum >= 1500) out.push({key: `ovl:${mk}`, sev: ovSum >= 10000 ? 'advarsel' : 'trend', metric: 'lv', go: 'varer',
      title: `${kr(ovSum)} bundet i overlager (${ov.length} ${ov.length === 1 ? 'vare' : 'varer'})`,
      detail: ov.slice(0, 3).map(r => `${r.name} ${coverDays(r)}`).join(', ') + '.',
      facts: {stockValueNow: Math.round(C.items.reduce((s, r) => s + r.value, 0)), overstockValue: Math.round(ovSum),
        items: ov.slice(0, 15).map(r => ({item: r.name, supplier: sup[r.sup]?.name || r.sup, value: Math.round(r.value), daysOfCover: Math.round(r.cover), orderCycleDays: Math.round(r.horizon || 0), usagePerWeek: Math.round(r.usageWeek * 100) / 100, unit: r.unit, openOrders: r.open || 0, shelfLifeDays: r.shelf || null}))}});
    // 4. Svinnrisiko: varer som går ut før de brukes opp
    const wr = C.items.filter(r => r.wasteRisk).map(r => ({r, v: r.stockNow * (r.price || 0)})).sort((a, b) => a.r.daysToExp - b.r.daysToExp);
    const wrSum = wr.reduce((s, x) => s + x.v, 0);
    if (wr.length && wrSum >= 200) out.push({key: `svr:${today}`, sev: wrSum >= 3000 ? 'advarsel' : 'trend', metric: 'sv', go: 'dispo',
      title: `${wr.length} ${wr.length === 1 ? 'vare går' : 'varer går'} ut før ${wr.length === 1 ? 'den brukes' : 'de brukes'} opp`,
      detail: `${kr(wrSum)} i risiko: ` + wr.slice(0, 3).map(x => `${x.r.name} (${fmtD(x.r.expiry)})`).join(', ') + '.',
      facts: {valueAtRisk: Math.round(wrSum), items: wr.slice(0, 12).map(x => ({item: x.r.name, expires: x.r.expiry, daysToExpiry: x.r.daysToExp, stock: Math.round(x.r.stockNow * 100) / 100, unit: x.r.unit, usagePerWeek: Math.round(x.r.usageWeek * 100) / 100, value: Math.round(x.v)}))}});
    // 5. Gammel telling
    const age = daysBetween(C.cur.date, today);
    if (age > 35) out.push({key: `tell:${C.cur.date}`, sev: 'advarsel', metric: 'lv', go: 'telling',
      title: `Siste varetelling er ${age} dager gammel`, detail: `Beholdning, lagerverdi og bestillingsforslag bygger på tellingen ${fmtD(C.cur.date)} pluss beregnet forbruk.`,
      facts: {lastCount: C.cur.date, daysSince: age, stockValueNow: Math.round(C.items.reduce((s, r) => s + r.value, 0))}});
  } else if (C.items.length){
    out.push({key: 'tell:ingen', sev: 'advarsel', metric: 'lv', go: 'telling', title: 'Ingen varetelling ennå', detail: 'Uten telling vet ikke Restoq hva som står på lager. Lagerverdi, svinnrisiko og bestillingsforslag krever en første telling.', facts: {items: C.items.length}});
  }
  // 6. Prisøkninger de siste 60 dagene
  const since = addDays(today, -60), rises = [];
  C.items.filter(r => r.active).forEach(r => {
    const h = (r.priceHist || []).filter(x => x.p > 0);
    for (let i = h.length - 1; i > 0; i--){
      if (!h[i].d || h[i].d < since) break;
      const p0 = h[i - 1].p, p1 = h[i].p;
      if (p1 >= p0 * 1.08){ const m = (p1 - p0) * (r.usageWeek || 0) * 4.33; if (m >= 200) rises.push({r, p0, p1, d: h[i].d, m}); break; }
    }
  });
  if (rises.length){
    rises.sort((a, b) => b.m - a.m); const tot = rises.reduce((s, x) => s + x.m, 0);
    out.push({key: `pris:${mk}`, sev: tot >= 1000 ? 'advarsel' : 'trend', metric: 'vk', go: 'leverandorer',
      title: `Prisøkning på ${rises.length} ${rises.length === 1 ? 'vare' : 'varer'} – ca. ${kr(tot)} per måned`,
      detail: rises.slice(0, 3).map(x => `${x.r.name} +${nf0.format(Math.round((x.p1 / x.p0 - 1) * 100))} %`).join(', ') + '.',
      facts: {extraCostPerMonth: Math.round(tot), items: rises.slice(0, 12).map(x => ({item: x.r.name, supplier: (SET().suppliers || {})[x.r.sup]?.name || x.r.sup, oldPrice: x.p0, newPrice: x.p1, date: x.d, usagePerWeek: Math.round((x.r.usageWeek || 0) * 100) / 100, unit: x.r.unit, extraPerMonth: Math.round(x.m)}))}});
  }
  return out.sort((a, b) => INS_ORDER[a.sev] - INS_ORDER[b.sev]);
}
const coverDays = r => `(${nf0.format(Math.round(r.cover))} d)`;
/** Varekjøp per leverandør i perioden (fra fakturaene) */
function insBySupplier(from, to){
  const set = SET(), by = {};
  S.invoices.filter(i => i.status !== 'avvist' && i.invoiceDate >= from && i.invoiceDate <= to).forEach(i => { const n = set.suppliers[i.supplier]?.name || i.supplier; by[n] = (by[n] || 0) + (i.amountExVat ?? i.amount ?? 0); });
  return Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([supplier, v]) => ({supplier, amount: Math.round(v)}));
}
/** Avskrivninger i perioden: årsaker og varer */
function insWasteDetail(from, to){
  const w = S.waste.filter(x => x.date >= from && x.date <= to && reasonInfo(x.reason).t === 'kassert');
  const byR = {}, byI = {};
  w.forEach(x => { const k = reasonOf(x.reason); byR[k] = (byR[k] || 0) + (x.value || 0); const n = C.items.find(r => r.id === x.itemId)?.name || x.itemId; byI[n] = (byI[n] || 0) + (x.value || 0); });
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({name: k, value: Math.round(v)}));
  return {byReason: top(byR), topItems: top(byI)};
}
/** Sammendrag som sendes til Claude: avvikene og litt sammenheng (omsetning per uke, vær). Ingen personopplysninger. */
function insightDataset(sig){
  const today = C.today, kd = (KATRIA && KATRIA.days) || {}, pdd = (S.planday && S.planday.days) || {}, wd = (S.weather && S.weather.days) || {};
  const weeks = [];
  for (let w = 7; w >= 0; w--){ const f = addDays(isoMon(today), -7 * w); let v = 0, n = 0, rain = 0, rn = 0; for (let i = 0; i < 7; i++){ const d = addDays(f, i); if (d > today) break; const x = kd[d] && kd[d].net != null ? kd[d].net : pdd[d] && pdd[d].actual != null ? pdd[d].actual : null; if (x != null){ v += x; n++; } if (wd[d] && wd[d].rain != null){ rain += wd[d].rain; rn++; } } if (n) weeks.push({weekStart: f, revenue: Math.round(v), days: n, rainMm: rn ? Math.round(rain * 10) / 10 : null}); }
  return {today, signals: sig.map(s => ({key: s.key, severity: s.sev, title: s.title, detail: s.detail, facts: s.facts})), context: {revenueByWeek: weeks, suppliers: Object.values(SET().suppliers || {}).filter(s => !s.placeholder).map(s => s.name), weatherLogged: !!Object.keys(wd).length}};
}
async function runInsights(){
  if (INS_BUSY) return;
  const sig = insightSignals(); if (!sig.length){ toast('Ingen avvik å forklare akkurat nå.'); return; }
  INS_BUSY = true; render(); toast('Claude ser på avvikene – det tar vanligvis under ett minutt …');
  try { const r = await api('POST', '/api/insights', {data: insightDataset(sig.slice(0, 12))}); INS = {...(INS || {}), latest: r.latest, err: null}; UI.insOpen = UI.insOpen || sig[0].key; toast('Forklaringen er klar.'); }
  catch(e){ if (e.status !== 402) toast(e.message || 'Analysen feilet.'); }
  finally { INS_BUSY = false; render(); }
}
async function insVote(key, vote){
  const L = INS && INS.latest; if (!L) return;
  const cur = (L.feedback || {})[key]; const v = cur && cur.vote === vote ? 0 : vote;
  try { await api('POST', '/api/insights', {feedback: {id: L.id, key, vote: v}}); L.feedback = {...(L.feedback || {})}; if (v) L.feedback[key] = {vote: v}; else delete L.feedback[key]; render(); if (v) toast('Takk for tilbakemeldingen.'); }
  catch(e){ toast(e.message || 'Kunne ikke lagre.'); }
}
/** Stjerne på nøkkeltallskortene når det finnes en innsikt for tallet */
function insStar(metric){
  const s = INS_SIG.find(x => x.metric === metric); if (!s) return '';
  return `<span class="ins-star ${INS_SEV[s.sev][1]}" role="button" tabindex="0" data-ins-open="${esc(s.key)}" title="Restoq-innsikt: ${esc(s.title)}" aria-label="Vis innsikt">★</span>`;
}
function insightsCardHtml(opts){
  if (!insAllowed()) { INS_SIG = []; return ''; }
  if (!INS) loadInsights();
  const sig = INS_SIG = insightSignals();
  const L = INS && INS.latest, R = (L && L.result) || null, byKey = Object.fromEntries(((R && R.insights) || []).map(x => [x.key, x]));
  const ai = INS ? INS.ai !== false : true;
  const nNew = sig.filter(s => !byKey[s.key]).length;
  const at = L ? new Date(L.at) : null;
  const atTxt = at ? `<span>analysert</span> ${at.getDate()}.${at.getMonth() + 1}. <span>kl.</span> ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  const cnt = k => sig.filter(s => s.sev === k).length;
  const badges = ['kritisk', 'advarsel'].filter(k => cnt(k)).map(k => `<span class="ins-badge ${INS_SEV[k][1]}">${cnt(k)} ${k === 'kritisk' ? (cnt(k) === 1 ? 'kritisk' : 'kritiske') : (cnt(k) === 1 ? 'advarsel' : 'advarsler')}</span>`).join('');
  const btn = ai ? `<button class="btn sm ${nNew ? 'primary' : ''}" data-ins-run ${INS_BUSY || !sig.length ? 'disabled' : ''}>${INS_BUSY ? '<span class="spin"></span> <span>Analyserer …</span>' : !L || nNew === sig.length ? '★ <span>Forklar med AI</span>' : nNew ? '★ <span>Forklar nye avvik</span>' : '<span>Oppdater forklaringen</span>'}</button>` : '';
  let h = `<div class="card grid ins home-wide" style="gap:12px"${opts && opts.tour ? ' data-pltour="innsikt"' : ''}>
    <div class="row between ins-head"><div class="row" style="gap:10px;align-items:center"><span class="ins-logo" aria-hidden="true">★</span><div><h3>Restoq-innsikt</h3><div class="small muted">${sig.length ? `${sig.length} <span>${sig.length === 1 ? 'avvik krever oppmerksomhet' : 'avvik krever oppmerksomhet'}</span>` : '<span>Ingen avvik akkurat nå</span>'}${atTxt ? ` · ${atTxt}` : ''}</div></div></div>
    <div class="row" style="gap:6px;align-items:center">${badges}${btn}</div></div>`;
  if (!sig.length){ h += `<div class="small muted">Restoq sjekker varekost, avskrivning, overlager, svinnrisiko, prisøkninger og varetelling hver gang du åpner siden. 👍</div></div>`; return h; }
  if (INS && INS.err) h += `<div class="note warn small"><div>${esc(INS.err)}</div></div>`;
  if (!ai) h += `<div class="note warn small"><div>AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render). Avvikene vises, men uten forklaring og tiltak.</div></div>`;
  const show = UI.insAll ? sig : sig.slice(0, 3);
  h += `<div class="grid g3 ins-grid">${show.map(s => { const x = byKey[s.key]; const [lbl, col] = INS_SEV[s.sev];
    return `<div class="ins-sig ${col} ${UI.insOpen === s.key ? 'on' : ''}"><div class="ins-sev ${col}">● <span>${lbl}</span></div><div class="ins-title">${esc(s.title)}</div><div class="small muted ins-det">${esc(x ? x.headline : s.detail)}</div>
      <div class="row between ins-foot"><span class="small muted">${x ? `${x.actions.length} <span>${x.actions.length === 1 ? 'tiltak foreslått' : 'tiltak foreslått'}</span>` : '<span>Ikke forklart ennå</span>'}</span><button class="btn sm link" data-ins-open="${esc(s.key)}">${UI.insOpen === s.key ? 'Skjul' : 'Vis'} →</button></div></div>`; }).join('')}</div>`;
  if (sig.length > 3) h += `<div><button class="btn sm" data-ins-all>${UI.insAll ? 'Vis færre' : `Se alle (${sig.length})`}</button></div>`;
  const o = sig.find(s => s.key === UI.insOpen);
  if (o){
    const x = byKey[o.key]; const [lbl, col] = INS_SEV[o.sev]; const fb = L && L.feedback && L.feedback[o.key];
    const lk = {'mest sannsynlig': 'Mest sannsynlig', 'mulig': 'Mulig', 'mindre sannsynlig': 'Mindre sannsynlig'};
    const conf = {'høy': 'høy', 'middels': 'middels', 'lav': 'lav'};
    h += `<div class="ins-panel ${col}"><div class="ins-sev ${col}">● <span>${lbl}</span></div><h3 class="ins-ptitle">${esc(o.title)}</h3><div class="small">${esc(x ? x.headline : o.detail)}</div>`;
    if (x){
      h += `<div class="ins-sec"><div class="ins-sech">Mulige årsaker</div>${x.causes.map(c => `<div class="ins-cause"><span class="ins-lk ${c.likelihood === 'mest sannsynlig' ? 'hi' : c.likelihood === 'mulig' ? 'mid' : 'lo'}">${lk[c.likelihood] || esc(c.likelihood)}</span><div><div>${esc(c.text)}</div><div class="small muted">${esc(c.evidence)}</div></div></div>`).join('')}</div>
        <div class="ins-sec"><div class="ins-sech">Foreslåtte tiltak</div>${x.actions.map((a, i) => `<div class="ins-act"><span class="ins-num">${i + 1}</span><div class="ins-actb"><b>${esc(a.title)}</b><div class="small muted">${esc(a.detail)}</div>
          <div class="small ins-meta">${a.savingMonthly ? `<span class="pos"><span>Mulig effekt:</span> ~${kr(a.savingMonthly)}<span>/mnd</span></span>` : ''}${a.needsInvestigation ? '<span class="ins-tag">Krever undersøkelse</span>' : ''}<span class="muted"><span>Sikkerhet:</span> <span>${conf[a.confidence] || esc(a.confidence)}</span></span></div></div>
          ${INS_LINK[a.link] && allowedView(a.link) ? `<button class="btn sm" data-go="${esc(a.link)}">${INS_LINK[a.link]} →</button>` : ''}</div>`).join('')}</div>
        <div class="row between ins-pfoot"><span class="small muted">Bygger på deres egne tall i Restoq. Årsaker og tiltak er laget av Claude og kan ta feil – sjekk før dere endrer noe.</span>
          <span class="row" style="gap:6px;align-items:center"><span class="small muted">Var dette nyttig?</span><button class="btn sm ${fb && fb.vote === 1 ? 'on' : ''}" data-ins-vote="1" data-ins-key="${esc(o.key)}" aria-label="Nyttig">👍</button><button class="btn sm ${fb && fb.vote === -1 ? 'on' : ''}" data-ins-vote="-1" data-ins-key="${esc(o.key)}" aria-label="Ikke nyttig">👎</button></span></div>`;
    } else {
      h += `<div class="small muted ins-sec">${ai ? 'Trykk «Forklar med AI», så foreslår Claude mulige årsaker og konkrete tiltak ut fra tallene deres.' : 'Forklaring og tiltak krever AI-hjelp.'}</div>`;
      if (o.go && allowedView(o.go)) h += `<div><button class="btn sm" data-go="${esc(o.go)}">Se tallene →</button></div>`;
    }
    h += `</div>`;
  }
  return h + `</div>`;
}
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-ins-run],[data-ins-open],[data-ins-all],[data-ins-vote]'); if (!t) return;
  e.preventDefault();
  if (t.hasAttribute('data-ins-run')){ if (!t.disabled) runInsights(); return; }
  if (t.dataset.insOpen){ UI.insOpen = UI.insOpen === t.dataset.insOpen ? null : t.dataset.insOpen; render(); setTimeout(() => { const p = document.querySelector('.ins-panel'); if (p && UI.insOpen) p.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }, 50); return; }
  if (t.hasAttribute('data-ins-all')){ UI.insAll = !UI.insAll; render(); return; }
  if (t.dataset.insVote) insVote(t.dataset.insKey, Number(t.dataset.insVote));
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('ins-star')){ e.preventDefault(); e.target.click(); } });
/* ================= VÆR OG OMSETNING PER UKE (Oversikt) =================
 * Værkortet: varsel for i dag og de neste dagene fra MET (Locationforecast, åpent API) og målt vær i går fra
 * Frost når FROST_CLIENT_ID er satt. Omsetningskortet: netto salg per dag denne uka mot forrige uke og samme
 * uke i fjor (samme ukedager, 364 dager tilbake), med været over søylene som forklaring. */
let WX = null;
async function loadWx(){ WX = {loading: true}; try { WX = await api('GET', '/api/weather'); } catch(e){ WX = {err: e.message || 'Kunne ikke hente været.'}; } if (view === 'oversikt' || view === 'pl') render(); }
/** MET-symbolkode («lightrainshowers_day») → emoji og norsk tekst */
function wxSym(code){
  if (!code) return null;
  const night = /_night$/.test(code), c = code.replace(/_(day|night|polartwilight)$/, '');
  const T = [
    [/thunder/, '⛈️', 'Torden'], [/sleet/, '🌨️', 'Sludd'], [/snowshowers/, '🌨️', 'Snøbyger'], [/snow/, '❄️', 'Snø'],
    [/^heavyrain(showers)?$/, '🌧️', 'Kraftig regn'], [/rainshowers/, '🌦️', 'Regnbyger'], [/^lightrain$/, '🌦️', 'Lett regn'], [/rain/, '🌧️', 'Regn'],
    [/fog/, '🌫️', 'Tåke'], [/^cloudy$/, '☁️', 'Skyet'], [/partlycloudy/, night ? '☁️' : '⛅', 'Delvis skyet'], [/fair/, night ? '🌙' : '🌤️', 'Lettskyet'], [/clearsky/, night ? '🌙' : '☀️', 'Klarvær']];
  const m = T.find(([re]) => re.test(c));
  return m ? {e: m[1], t: m[2]} : null;
}
const wxT = v => v == null ? '–' : `${nf0.format(Math.round(v) || 0)}°`;
const wxMm = v => v == null ? '' : `${nf1.format(v)} mm`;
/** Været for én dag: målt (Frost) for dager som er over, ellers varselet */
/** Symbol for et målt døgn: nedbør først (snø når det er kaldt), ellers skydekke (oktas) eller soltimer når stasjonen måler det */
function wxObsSym(o){
  if (!o) return null;
  const cold = (o.tmax ?? o.temp) != null && (o.tmax ?? o.temp) <= 0.5;
  if (o.rain != null && o.rain >= 10) return cold ? {e: '❄️', t: 'Mye snø'} : {e: '🌧️', t: 'Mye nedbør'};
  if (o.rain != null && o.rain >= 1) return cold ? {e: '🌨️', t: 'Snø'} : {e: '🌧️', t: 'Regn'};
  if (o.cloud != null) return o.cloud <= 2 ? {e: '☀️', t: 'Klart'} : o.cloud <= 5 ? {e: '⛅', t: 'Delvis skyet'} : o.cloud < 7.5 ? {e: '☁️', t: 'Skyet'} : {e: '☁️', t: 'Overskyet'};
  if (o.sun != null) return o.sun >= 4 ? {e: '☀️', t: 'Sol'} : o.sun >= 1 ? {e: '⛅', t: 'Litt sol'} : {e: '☁️', t: 'Ingen sol'};
  if (o.rain != null && o.rain >= 0.3) return {e: '🌦️', t: 'Litt nedbør'};
  return null;
}
/** Været for én dag: målt (Frost) for dager som er over, ellers varselet */
function wxDay(d){
  if (!WX || WX.loading || WX.err) return null;
  const f = (WX.forecast || []).find(x => x.date === d), o = (WX.observed || {})[d];
  if (d < C.today && o) return {obs: true, rain: o.rain, tmax: o.tmax ?? o.temp, tmin: o.tmin ?? null, sun: o.sun, cloud: o.cloud, snow: o.snow, wind: o.wind, sym: wxObsSym(o)};
  if (f) return {obs: false, rain: f.rain, tmax: f.tmax, tmin: f.tmin, wind: f.wind, sym: wxSym(f.symbol)};
  return null;
}
/** Kort tekst om været en dag (til verktøytips) */
const wxTip = w => w ? `${w.sym ? w.sym.t + ', ' : ''}${wxT(w.tmax)}${w.rain ? ', ' + wxMm(w.rain) : ''}${w.sun != null ? ', ' + nf1.format(w.sun) + ' t sol' : ''}${w.obs ? ' (målt)' : ' (varsel)'}` : '';
UI.wxTab = 'varsel'; UI.wxOff = -1;
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-wxtab],[data-wxwk]'); if (!t) return; e.preventDefault();
  if (t.dataset.wxtab) UI.wxTab = t.dataset.wxtab;
  else if (t.dataset.wxwk === 'now') UI.wxOff = -1;
  else UI.wxOff = Math.min(0, UI.wxOff + (+t.dataset.wxwk));
  render();
});
/** Historikk: én uke med målt vær (man–søn), med samme uke i fjor under */
function wxHistHtml(){
  const obs = WX.observed || {}, today = C.today;
  if (!WX.frost) return `<div class="muted small">Målt vær krever en klient-ID fra MET (FROST_CLIENT_ID i Render).</div>`;
  if (!Object.keys(obs).length) return `<div class="muted small">${WX.frostError ? esc(WX.frostError) : 'Henter målt vær …'}</div>`;
  const mon = addDays(isoMon(today), 7 * UI.wxOff), days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(mon, i));
  const cell = (d, ly) => {
    const o = obs[d], sym = wxObsSym(o);
    if (!o || d >= today) return `<div class="wx-day ${ly ? 'ly' : ''} empty"><span class="wx-lbl">${cap(WD[pd(d).getDay()])}</span><span class="wx-dt notranslate">${fmtD(d)}</span><span class="wx-sym muted">–</span><span class="small muted">${d >= today ? 'ikke målt ennå' : 'mangler'}</span></div>`;
    const t = o.tmax ?? o.temp;
    return `<div class="wx-day ${ly ? 'ly' : ''}" title="${esc(sym ? sym.t : '')}"><span class="wx-lbl">${cap(WD[pd(d).getDay()])}</span><span class="wx-dt notranslate">${fmtD(d)}${ly ? pd(d).getFullYear() : ''}</span>${mdHtml(d, 'wx-md')}<span class="wx-sym" aria-hidden="true">${sym ? sym.e : '·'}</span><span class="wx-t"><b>${wxT(t)}</b>${o.tmin != null ? ` <span class="muted">${wxT(o.tmin)}</span>` : ''}</span><span class="wx-mm ${o.rain >= 5 ? 'wet' : ''}">${o.rain != null ? (o.rain ? wxMm(o.rain) : '<span class="muted">0 mm</span>') : ''}</span>${o.sun != null ? `<span class="small muted">☀ ${nf1.format(o.sun)} t</span>` : ''}${o.snow != null && o.snow > 0 ? `<span class="small muted">snø ${nf0.format(o.snow)} cm</span>` : ''}</div>`;
  };
  const sum = list => { const r = list.map(d => obs[d]).filter(o => o && o.rain != null); const t = list.map(d => obs[d]).filter(o => o && (o.tmax ?? o.temp) != null); return {rain: r.reduce((a, o) => a + o.rain, 0), rn: r.length, t: t.length ? t.reduce((a, o) => a + (o.tmax ?? o.temp), 0) / t.length : null}; };
  const lyDays = days.map(d => addDays(d, -364));
  const a = sum(days.filter(d => d < today)), b = sum(lyDays);
  const line = (lbl, x) => x.rn ? `<span><b>${lbl}:</b> ${nf1.format(x.rain)} mm${x.t != null ? `, <span>snitt maks</span> ${nf1.format(x.t)}°` : ''}</span>` : '';
  const oldest = WX.histFrom || Object.keys(obs).sort()[0];
  const canBack = oldest && addDays(mon, -7) >= addDays(oldest, -6);
  return `<div class="row between" style="gap:8px;flex-wrap:wrap"><span class="small"><b><span>Uke</span> ${isoWeek(pd(mon))}</b> <span class="muted notranslate">${fmtD(mon)}–${fmtD(addDays(mon, 6))}${pd(mon).getFullYear()}</span></span>
    <div class="row" style="gap:4px"><button class="btn sm" data-wxwk="-1" aria-label="Forrige uke" ${canBack ? '' : 'disabled'}>‹</button><button class="btn sm" data-wxwk="1" aria-label="Neste uke" ${UI.wxOff >= 0 ? 'disabled' : ''}>›</button>${UI.wxOff !== -1 ? '<button class="btn sm" data-wxwk="now">Forrige uke</button>' : ''}</div></div>
    <div class="wx-row">${days.map(d => cell(d, false)).join('')}</div>
    <div class="small muted"><span>Samme uke i fjor</span> (<span>uke</span> ${isoWeek(pd(lyDays[0]))} ${pd(lyDays[0]).getFullYear()})</div>
    <div class="wx-row">${lyDays.map(d => cell(d, true)).join('')}</div>
    <div class="small">${[line('Denne uka', a), line('I fjor', b)].filter(Boolean).join(' · ')}</div>`;
}
/** Kort værstripe ved klokka øverst på Oversikt: symbol og makstemperatur for i dag og de neste seks dagene (som yr) */
/** «?» på nøkkeltallene: en kort forklaring (beregning med tallene og kilde) i egen boks når pekeren er over.
 *  Hold det til det man må vite. calc og src er HTML vi lager selv (tall og navn er escapet). */
function qh(calc, src, note){
  const h = `<div class="qhp-s"><b>Beregning</b><div>${calc}</div></div>${src ? `<div class="qhp-s"><b>Kilde</b><div>${src}</div></div>` : ''}${note ? `<div class="qhp-s small muted">${note}</div>` : ''}`;
  return `<span class="qh" tabindex="0" role="button" aria-label="Forklaring" data-qh="${esc(h)}">?</span>`;
}
/** «?» på boksene i Dispo: hva boksen viser og hvordan tallet regnes ut (samme boks som på nøkkeltallene). Tekst i <span> blir oversatt. */
function qi(what, how, inline){
  const h = `<div class="qhp-s"><b>Hva viser dette?</b><div><span>${what}</span></div></div>${how ? `<div class="qhp-s"><b>Slik regnes det</b><div><span>${how}</span></div></div>` : ''}`;
  return `<span class="qh${inline ? ' qh-in' : ''}" tabindex="0" role="button" aria-label="Forklaring" data-qh="${esc(h)}">?</span>`;
}
/** Værdetaljer i en egen boks når pekeren er over et værikon (data-wxd="YYYY-MM-DD") på Oversikt */
function wxPopHtml(d){
  const w = wxDay(d); if (!w) return '';
  const md = merkedag(d), row = (l, v) => v == null || v === '' ? '' : `<div class="wxp-r"><span>${l}</span><b>${v}</b></div>`;
  const cl = w.cloud != null ? (w.cloud <= 2 ? 'Klart' : w.cloud <= 5 ? 'Delvis skyet' : 'Skyet') + ` (${nf0.format(w.cloud)}/8)` : null;
  const src = w.obs ? `<span>Målt ved</span> <span class="notranslate">${esc((WX && WX.station && WX.station.name) || 'nærmeste målestasjon')}</span>${WX && WX.sky && (w.cloud != null || w.sun != null) ? ` · <span>skydekke og sol:</span> <span class="notranslate">${esc(WX.sky.name)}</span>` : ''}` : '<span>Varsel fra MET (yr)</span>';
  return `<div class="wxp-h"><span class="wxp-e" aria-hidden="true">${w.sym ? w.sym.e : ''}</span><div><b>${cap(WDL[pd(d).getDay()])} ${fmtD(d)}${pd(d).getFullYear()}</b><div class="small muted">${w.sym ? esc(w.sym.t) : ''}</div></div></div>
    ${row('Temperatur', w.tmin != null ? `${wxT(w.tmin)} til ${wxT(w.tmax)}` : wxT(w.tmax))}${row('Nedbør', w.rain != null ? wxMm(w.rain) : null)}${row('Snø', w.snow ? nf0.format(w.snow) + ' cm' : null)}${row('Vind', w.wind != null ? nf1.format(w.wind) + ' m/s' : null)}${row('Sol', w.sun != null ? nf1.format(w.sun) + ' t' : null)}${row('Skydekke', cl)}
    ${md.length ? `<div class="wxp-md">${md.map(m => esc(m.name)).join(', ')}</div>` : ''}<div class="small muted">${src}</div>`;
}
(() => {
  let pop = null, cur = null;
  const hide = () => { if (pop) pop.hidden = true; cur = null; };
  const show = el => {
    const h = el.dataset.qh != null ? el.dataset.qh : wxPopHtml(el.dataset.wxd); if (!h) return hide();
    if (!pop){ pop = document.createElement('div'); pop.setAttribute('role', 'tooltip'); document.body.appendChild(pop); }
    cur = el; pop.className = el.dataset.qh != null ? 'wx-pop qh-pop' : 'wx-pop'; pop.innerHTML = h; pop.hidden = false;
    const r = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = r.left + r.width / 2 - pw / 2, y = r.bottom + 8;
    x = Math.max(8, Math.min(x, window.innerWidth - pw - 8));
    if (y + ph > window.innerHeight - 8) y = Math.max(8, r.top - ph - 8);
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
  };
  document.addEventListener('mouseover', e => { const el = e.target.closest && e.target.closest('[data-wxd],[data-qh]'); if (el && el !== cur) show(el); else if (!el && cur) hide(); });
  document.addEventListener('focusin', e => { const el = e.target.closest && e.target.closest('[data-wxd],[data-qh]'); if (el) show(el); });
  document.addEventListener('focusout', hide);
  window.addEventListener('scroll', hide, {passive: true});
})();
function wxStripHtml(){
  if (!WX) loadWx();
  if (!WX || WX.loading || WX.err) return '';
  const fc = (WX.forecast || []).filter(x => x.date >= C.today).slice(0, 7);
  if (!fc.length) return '';
  return `<div class="wx-strip" aria-label="Værvarsel fra MET (yr)">${fc.map(f => { const s = wxSym(f.symbol), wet = f.rain >= 0.5;
    return `<span class="wxs-d ${f.date === C.today ? 'today' : ''}" data-wxd="${f.date}" tabindex="0" aria-label="${esc(`${cap(WDL[pd(f.date).getDay()])} ${fmtD(f.date)}: ${s ? s.t + ', ' : ''}${wxT(f.tmax)}${f.rain ? ', ' + wxMm(f.rain) : ''}`)}"><span class="wxs-t ${wet ? 'wet' : ''}"><span aria-hidden="true">${s ? s.e : ''}</span>${wxT(f.tmax)}</span><span class="wxs-w">${WD[pd(f.date).getDay()].toUpperCase()}</span></span>`; }).join('')}</div>`;
}
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('[data-wxjump]'); if (!a) return; e.preventDefault(); UI.wxTab = 'varsel'; const c = document.querySelector('[data-pltour="vaer"]'); if (c) c.scrollIntoView({behavior: 'smooth', block: 'center'}); });
function weatherCardHtml(){
  if (!WX) loadWx();
  if (!WX || WX.loading) return `<div class="card grid home-card" style="gap:10px"><h3>Vær</h3><div class="muted small">Henter værvarselet …</div></div>`;
  if (WX.err) return '';
  const today = C.today, yd = addDays(today, -1);
  const fc = (WX.forecast || []).filter(x => x.date >= today).slice(0, 7);
  if (!fc.length && WX.forecastError) return `<div class="card grid home-card" style="gap:10px"><h3>Vær</h3><div class="note warn small"><div>${esc(WX.forecastError)}</div></div></div>`;
  if (!fc.length) return '';
  const o = (WX.observed || {})[yd];
  const col = (lbl, sub, w, cls) => `<div class="wx-day ${cls || ''}" title="${esc(w.sym ? w.sym.t : '')}"><span class="wx-lbl">${lbl}</span><span class="wx-dt notranslate">${sub}</span>${w.d ? mdHtml(w.d, 'wx-md') : ''}<span class="wx-sym" aria-hidden="true">${w.sym ? w.sym.e : '·'}</span><span class="wx-t"><b>${wxT(w.tmax)}</b>${w.tmin != null ? ` <span class="muted">${wxT(w.tmin)}</span>` : ''}</span><span class="wx-mm ${w.rain >= 5 ? 'wet' : ''}">${w.rain ? wxMm(w.rain) : '<span class="muted">0 mm</span>'}</span></div>`;
  let cols = '';
  if (o) cols += col('I går', fmtD(yd), {d: yd, rain: o.rain, tmax: o.tmax ?? o.temp, tmin: o.tmin ?? null, sym: wxObsSym(o) || {e: '🌡️', t: 'Målt'}}, 'past');
  fc.forEach(f => cols += col(f.date === today ? 'I dag' : cap(WD[pd(f.date).getDay()]), fmtD(f.date), {d: f.date, rain: f.rain, tmax: f.tmax, tmin: f.tmin, sym: wxSym(f.symbol)}, f.date === today ? 'today' : ''));
  // Kort varsel om det som kan påvirke omsetningen: mye nedbør eller kulde i helga og de neste dagene
  const flags = [];
  fc.slice(0, 4).forEach(f => { const n = f.date === today ? 'i dag' : WDL[pd(f.date).getDay()]; if (f.rain >= 5) flags.push(`<span>${nf1.format(f.rain)} mm nedbør ${n}</span>`); else if (f.tmax != null && f.tmax <= -8) flags.push(`<span>Kaldt ${n} (${wxT(f.tmax)})</span>`); if (f.wind != null && f.wind >= 14) flags.push(`<span>Sterk vind ${n} (${nf0.format(f.wind)} m/s)</span>`); });
  const src = `<span>Data fra Meteorologisk institutt (MET Norge, CC BY 4.0) – samme kilde som yr.no.</span> <span>Varsel for</span> <span class="notranslate">${esc(WX.place || '')}</span>.${WX.station ? ` <span>Målt vær fra målestasjonen</span> <span class="notranslate">${esc(WX.station.name)}${WX.station.distanceKm != null ? ` (${nf1.format(WX.station.distanceKm)} km)` : ''}</span>.` : ''}${!WX.frost && PERMS.admin ? ' <span>Målt vær bakover logges når FROST_CLIENT_ID er lagt inn i Render.</span>' : ''}`;
  const tabs = `<div class="segsm">${[['varsel', 'Varsel'], ['historikk', 'Historikk']].map(([k, l]) => `<button class="btn sm ${UI.wxTab === k ? 'on' : ''}" data-wxtab="${k}">${l}</button>`).join('')}</div>`;
  const body = UI.wxTab === 'historikk' ? wxHistHtml() : `<div class="wx-row">${cols}</div>${flags.length ? `<div class="small" style="color:var(--amber)">${flags.join(' · ')}</div>` : ''}`;
  return `<div class="card grid home-card home-wide" style="gap:12px" data-pltour="vaer"><div class="row between" style="flex-wrap:wrap;gap:8px"><div class="row" style="gap:12px"><h3>Vær</h3>${tabs}</div>${UI.wxTab === 'varsel' && WX.forecastUpdated ? `<span class="small muted">oppdatert ${new Date(WX.forecastUpdated).toLocaleString('nb-NO', {timeStyle: 'short', dateStyle: 'short', timeZone: 'Europe/Oslo'})}</span>` : ''}</div>
    ${body}
    <div class="small muted">${src}</div></div>`;
}
/** Netto omsetning for én dag: kassen (Katria), ellers faktisk omsetning i Planday */
function dayRev(d){
  const k = KATRIA && KATRIA.days ? KATRIA.days[d] : null, p = S.planday && S.planday.days ? S.planday.days[d] : null;
  if (k && k.net != null) return {v: k.net, src: 'kassen'};
  if (p && p.actual != null) return {v: p.actual, src: 'Planday'};
  return null;
}
/** Samme dag i fjor: samme ukedag 52 uker tilbake (364 dager). Mangler den, brukes Katrias egen fjorårssammenligning for dagen. */
function dayRevLy(d){
  const r = dayRev(addDays(d, -364)); if (r) return r;
  const k = KATRIA && KATRIA.days ? KATRIA.days[d] : null;
  return k && k.netLastYear != null ? {v: k.netLastYear, src: 'Katria (i fjor)'} : null;
}
/* ================= PERIODE, OMSETNING, TIMER, DAGSNOTATER OG BENCHMARK (Oversikt og Økonomi) =================
 * Én periodevelger (uke, måned, kvartal, år eller egen periode) styrer omsetningsgrafen og grafen med timer og
 * kroner per time. Sammenligning mot samme periode i fjor (samme ukedager, 52 uker tilbake; måned, kvartal og år
 * mot samme kalenderperiode) eller mot forrige periode. Oppsettet er inspirert av Apera. */
const MON_S = ['jan', 'feb', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'des'];
const MON_L = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
(function(){ let p = null; try { p = JSON.parse(localStorage.getItem('restoq-per') || 'null'); } catch(e){}
  UI.per = Object.assign({mode: 'uke', off: 0, cmp: 'yoy', from: null, to: null}, p && typeof p === 'object' ? {mode: p.mode, cmp: p.cmp, from: p.from, to: p.to} : {}); })();
const perSave = () => { try { localStorage.setItem('restoq-per', JSON.stringify({mode: UI.per.mode, cmp: UI.per.cmp, from: UI.per.from, to: UI.per.to})); } catch(e){} };
const ymd = (y, m, d) => iso(new Date(y, m, d));
const lastOfMonth = (y, m) => ymd(y, m + 1, 0);
/** Samme dato i fjor (29. februar → 28. februar) */
const minusYear = d => { const t = pd(d); const y = t.getFullYear() - 1, m = t.getMonth(); return ymd(y, m, Math.min(t.getDate(), new Date(y, m + 1, 0).getDate())); };
/** Valgt periode: {from, to, mode, label, sub} */
function perRange(mode, off){
  mode = mode || UI.per.mode; off = off == null ? UI.per.off : off;
  const t = pd(C.today), y = t.getFullYear(), m = t.getMonth();
  if (mode === 'uke'){ const f = addDays(isoMon(C.today), 7 * off); return {mode, from: f, to: addDays(f, 6), label: `Uke ${isoWeek(pd(f))}`, sub: `${fmtD(f)}–${fmtD(addDays(f, 6))}${pd(f).getFullYear()}`}; }
  if (mode === 'mnd'){ const d = new Date(y, m + off, 1), f = iso(d); return {mode, from: f, to: lastOfMonth(d.getFullYear(), d.getMonth()), label: cap(MON_L[d.getMonth()]), sub: String(d.getFullYear())}; }
  if (mode === 'kv'){ const q0 = Math.floor(m / 3) + off, yy = y + Math.floor(q0 / 4), q = ((q0 % 4) + 4) % 4; return {mode, from: ymd(yy, q * 3, 1), to: lastOfMonth(yy, q * 3 + 2), label: `${q + 1}. kvartal`, sub: String(yy)}; }
  if (mode === 'ar'){ const yy = y + off; return {mode, from: ymd(yy, 0, 1), to: ymd(yy, 11, 31), label: String(yy), sub: ''}; }
  // Egen periode: lengden beholdes når man blar
  const f0 = UI.per.from || addDays(C.today, -27), t0 = UI.per.to && UI.per.to >= f0 ? UI.per.to : C.today, len = daysBetween(f0, t0) + 1;
  const f = addDays(f0, len * off), to = addDays(t0, len * off);
  return {mode: 'egen', from: f, to, label: `${fmtD(f)}${pd(f).getFullYear()}–${fmtD(to)}${pd(to).getFullYear()}`, sub: `${len} dager`};
}
/** Sammenligningsperioden */
function cmpRange(r, cmp){
  cmp = cmp || UI.per.cmp;
  if (cmp === 'yoy'){
    // Uke og egen periode: samme ukedager 52 uker tilbake. Måned, kvartal og år: samme kalenderperiode i fjor.
    if (r.mode === 'uke' || r.mode === 'egen') return {from: addDays(r.from, -364), to: addDays(r.to, -364)};
    return {from: minusYear(r.from), to: r.mode === 'ar' ? minusYear(r.to) : lastOfMonth(pd(minusYear(r.to)).getFullYear(), pd(r.to).getMonth())};
  }
  if (r.mode === 'egen'){ const len = daysBetween(r.from, r.to) + 1; return {from: addDays(r.from, -len), to: addDays(r.to, -len)}; }
  const p = perRange(r.mode, UI.per.off - 1); return {from: p.from, to: p.to};
}
const cmpName = () => UI.per.cmp === 'yoy' ? 'i fjor' : ({uke: 'forrige uke', mnd: 'forrige måned', kv: 'forrige kvartal', ar: 'forrige år', egen: 'forrige periode'})[UI.per.mode];
/** Oppløsning: dager til og med 62 dager, uker til og med 200 dager, ellers måneder */
const granOf = (from, to) => { const n = daysBetween(from, to) + 1; return n <= 62 ? 'dag' : n <= 200 ? 'uke' : 'mnd'; };
function bucketsOf(from, to, g){
  const out = [];
  if (g === 'dag') for (let d = from; d <= to; d = addDays(d, 1)) out.push({from: d, to: d});
  else if (g === 'uke') for (let d = from; d <= to; d = addDays(d, 7)) out.push({from: d, to: addDays(d, 6) < to ? addDays(d, 6) : to});
  else { let d = from; while (d <= to){ const t = pd(d), e = lastOfMonth(t.getFullYear(), t.getMonth()); out.push({from: d, to: e < to ? e : to}); d = addDays(e, 1); } }
  return out;
}
const bLabel = (b, g) => g === 'dag' ? cap(WD[pd(b.from).getDay()]) : g === 'uke' ? `Uke ${isoWeek(pd(b.from))}` : cap(MON_S[pd(b.from).getMonth()]);
const bSub = (b, g) => g === 'dag' ? fmtD(b.from) : g === 'uke' ? fmtD(b.from) : String(pd(b.from).getFullYear());
/** Sum per bøtte: omsetning, gjester (kassen), timer (Planday), antall dager med tall */
function bucketVals(b, hrsDays, maxDays){
  let rev = 0, nRev = 0, guests = 0, nG = 0, min = 0, nH = 0, src = {};
  for (let d = b.from, i = 0; d <= b.to; d = addDays(d, 1), i++){
    if (d > C.today || (maxDays != null && i >= maxDays)) break;
    const r = dayRev(d); if (r){ rev += r.v; nRev++; src[r.src] = 1; }
    const k = KATRIA && KATRIA.days ? KATRIA.days[d] : null; if (k && k.guests != null && k.net != null){ guests += k.guests; nG++; }
    if (hrsDays && hrsDays[d] != null){ min += hrsDays[d]; nH++; }
  }
  return {rev: nRev ? rev : null, nRev, guests: nG ? guests : null, min: nH ? min : null, nH, src: Object.keys(src).join(', ')};
}
/* ----- timer per dag fra Planday (planlagte vakter, sum uten navn) ----- */
const HRS = {};
async function loadHrs(from, to){
  const k = from + ':' + to; if (HRS[k] && (HRS[k].loading || HRS[k].days || HRS[k].err)) return;
  HRS[k] = {loading: true};
  try { const r = await api('GET', `/api/planday/timer?fra=${from}&til=${to}`); HRS[k] = {days: r.days || {}, missing: r.missing}; }
  catch(e){ HRS[k] = {err: e.message || 'Kunne ikke hente timene.'}; }
  if (view === 'oversikt' || view === 'pl') render();
}
/** Timer for perioden og sammenligningen (ett oppslag som dekker begge); null til de er hentet */
function hrsFor(r, c){
  if (!(BOOT && BOOT.staffPlan) && !PERMS.admin && !PERMS.pl) return {off: true};
  const from = c.from < r.from ? c.from : r.from, lim = addDays(C.today, 42), to = r.to < lim ? r.to : lim; // planlagte vakter fram i tid også
  if (to < from) return {days: {}};
  const k = from + ':' + to; if (!HRS[k]) loadHrs(from, to);
  return HRS[k] || {loading: true};
}
/* ----- dagsnotater ----- */
let NOTES = null; const NOTE_TAGS = ['vær', 'fravær', 'vikar', 'selskap', 'arrangement', 'langhelg', 'kampanje', 'stengt', 'teknisk feil'];
async function loadNotes(){ NOTES = {loading: true, days: {}}; try { const r = await api('GET', '/api/notater'); NOTES = {days: r.days || {}}; } catch(e){ NOTES = {err: e.message, days: {}}; } if (view === 'oversikt' || view === 'pl') render(); }
const noteOf = d => NOTES && NOTES.days ? NOTES.days[d] : null;
async function saveNote(d, text, tags){
  try { const r = await api('PUT', '/api/notater', {date: d, text, tags}); if (!NOTES) NOTES = {days: {}}; if (r.note) NOTES.days[d] = r.note; else delete NOTES.days[d]; toast(r.note ? 'Notatet er lagret' : 'Notatet er slettet'); }
  catch(e){ toast(e.message || 'Kunne ikke lagre notatet', true); }
  render();
}
/* ----- klikk ----- */
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-oh],[data-ohpf],[data-per],[data-pernav],[data-percmp],[data-perjump],[data-noteday],[data-notetag],[data-notesave],[data-notedel],[data-noteclose],[data-benchny]');
  if (!b) return;
  if (b.matches('[data-oh]')){ e.preventDefault(); UI.oh = b.dataset.oh; try { localStorage.setItem('restoq.oh', UI.oh); } catch(_){} render(); }
  else if (b.matches('[data-ohpf]')){ e.preventDefault(); UI.ohPf = b.dataset.ohpf; try { localStorage.setItem('restoq.ohpf', UI.ohPf); } catch(_){} render(); }
  else if (b.matches('[data-per]')){ e.preventDefault(); UI.per.mode = b.dataset.per; UI.per.off = 0; if (UI.per.mode === 'egen' && !UI.per.from){ UI.per.from = addDays(C.today, -27); UI.per.to = C.today; } perSave(); render(); }
  else if (b.matches('[data-pernav]')){ e.preventDefault(); UI.per.off = +b.dataset.pernav === 0 ? 0 : UI.per.off + (+b.dataset.pernav); render(); }
  else if (b.matches('[data-perjump]')){ e.preventDefault(); UI.per.off = +b.dataset.perjump; render(); }
  else if (b.matches('[data-percmp]')){ e.preventDefault(); UI.per.cmp = b.dataset.percmp; perSave(); render(); }
  else if (b.matches('[data-noteday]')){ e.preventDefault(); UI.noteDay = UI.noteDay === b.dataset.noteday ? null : b.dataset.noteday; const n = noteOf(UI.noteDay); UI.noteTags = n ? [...n.tags] : []; render(); setTimeout(() => { const t = document.getElementById('noteText'); if (t) t.focus(); }, 30); }
  else if (b.matches('[data-notetag]')){ e.preventDefault(); const t = b.dataset.notetag, a = UI.noteTags || []; UI.noteTags = a.includes(t) ? a.filter(x => x !== t) : [...a, t]; b.classList.toggle('on'); }
  else if (b.matches('[data-notesave]')){ e.preventDefault(); const t = document.getElementById('noteText'); saveNote(b.dataset.notesave, t ? t.value : '', UI.noteTags || []); }
  else if (b.matches('[data-notedel]')){ e.preventDefault(); if (confirm('Slette notatet for denne dagen?')) { UI.noteDay = null; saveNote(b.dataset.notedel, '', []); } }
  else if (b.matches('[data-noteclose]')){ e.preventDefault(); UI.noteDay = null; render(); }
  else if (b.matches('[data-benchny]')){ e.preventDefault(); BENCH = null; loadBench(true); }
});
document.addEventListener('change', e => {
  const t = e.target; if (!t || !t.matches || !t.matches('[data-perfrom],[data-perto]')) return;
  if (t.matches('[data-perfrom]')) UI.per.from = t.value; else UI.per.to = t.value;
  if (UI.per.from && UI.per.to && UI.per.to < UI.per.from){ const x = UI.per.from; UI.per.from = UI.per.to; UI.per.to = x; }
  if (UI.per.from && UI.per.to && daysBetween(UI.per.from, UI.per.to) > 730) UI.per.to = addDays(UI.per.from, 730);
  UI.per.mode = 'egen'; UI.per.off = 0; perSave(); render();
});
const pctTxt = (a, b) => a != null && b ? (a / b - 1) * 100 : null;
const pctHtml = (v, good) => v == null ? '<span class="muted">–</span>' : `<span class="${(good == null ? v >= 0 : good) ? 'pos' : 'neg'}">${v > 0 ? '+' : ''}${nf1.format(v)} %</span>`;
/** Periodevelgeren (felles for kortene under) */
function perBarHtml(){
  const r = perRange(), cur = UI.per.off === 0;
  const modes = [['uke', 'Uke'], ['mnd', 'Måned'], ['kv', 'Kvartal'], ['ar', 'År'], ['egen', 'Egen periode']];
  return `<div class="perbar" data-pltour="periode">
    <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-pernav="-1" aria-label="Forrige periode">‹</button><span class="per-lbl"><b>${esc(r.label)}</b> <span class="muted small notranslate">${esc(r.sub)}</span></span><button class="btn sm" data-pernav="1" aria-label="Neste periode">›</button>${cur ? '' : '<button class="btn sm" data-pernav="0">Nå</button>'}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap"><span class="segsm">${modes.map(([k, l]) => `<button class="btn sm ${UI.per.mode === k ? 'on' : ''}" data-per="${k}">${l}</button>`).join('')}</span>
    <span class="segsm" title="Sammenlign med">${[['yoy', 'Mot i fjor'], ['prev', 'Mot forrige']].map(([k, l]) => `<button class="btn sm ${UI.per.cmp === k ? 'on' : ''}" data-percmp="${k}">${l}</button>`).join('')}</span></div>
    ${UI.per.mode === 'egen' ? `<div class="row small" style="gap:8px;flex-wrap:wrap;width:100%"><label class="row" style="gap:6px"><span>Fra</span><input type="date" data-perfrom value="${esc(r.from)}" max="${esc(C.today)}"></label><label class="row" style="gap:6px"><span>Til</span><input type="date" data-perto value="${esc(r.to)}"></label><span class="muted">Høyst to år.</span></div>` : ''}
  </div>`;
}
/** Kort for forrige, valgt og neste periode (som i Apera): omsetning, timer og kr per time, merkedager i perioden */
function perStripHtml(hrsAll){
  const cards = [-1, 0, 1].map(dx => {
    const r = perRange(UI.per.mode, UI.per.off + dx), fut = r.from > C.today;
    const md = []; for (let d = r.from; d <= r.to && md.length < 40; d = addDays(d, 1)) merkedag(d).forEach(m => md.push(m.short));
    const mdTxt = md.length ? `<div class="ps-md">${esc(md.slice(0, 2).join(', '))}${md.length > 2 ? ` +${md.length - 2}` : ''}</div>` : '';
    if (fut) return `<button class="ps-card fut" data-perjump="${UI.per.off + dx}"><div class="ps-h"><b>${esc(r.label)}</b> <span class="muted small notranslate">${esc(r.sub)}</span></div><div class="muted small">Fremtidig</div>${mdTxt}</button>`;
    const v = bucketVals(r, hrsAll && hrsAll.days);
    // Kr per time som i timekortet: bare hele dager med både omsetning og timer
    let er = 0, em = 0; const hd = (hrsAll && hrsAll.days) || {}; for (let d = r.from; d <= r.to && d < C.today; d = addDays(d, 1)){ const x = dayRev(d); if (x && hd[d]){ er += x.v; em += hd[d]; } }
    const eff = em ? er / (em / 60) : null;
    const now = r.from <= C.today && r.to >= C.today;
    return `<button class="ps-card ${dx === 0 ? 'on' : ''}" data-perjump="${UI.per.off + dx}"><div class="ps-h"><b>${esc(r.label)}</b>${now ? ' <span class="ps-now">nå</span>' : ''} <span class="muted small notranslate">${esc(r.sub)}</span></div>
      <div class="ps-r"><span>Omsetning</span><b>${v.rev != null ? kr(v.rev) : '–'}</b></div><div class="ps-r"><span>Timer</span><b>${v.min != null ? hrs(v.min) + ' t' : '–'}</b></div><div class="ps-r"><span>Kr per time</span><b>${eff != null ? nf0.format(Math.round(eff)) : '–'}</b></div>${mdTxt}</button>`;
  });
  return `<div class="ps-row">${cards.join('')}</div>`;
}
/** HTML-søylediagram med inntil tre serier og valgfri linje (kr per time) */
function barChartHtml(cols, opt){
  const vals = cols.flatMap(c => (c.bars || []).map(b => b.v).filter(v => v != null));
  const mx = Math.max(1, ...vals);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1e3, 2e3, 25e2, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6, 2e6, 5e6].find(s => mx / s <= 4) || 1e7, ymax = Math.ceil(mx / step) * step;
  const hp = v => (v / ymax * 100).toFixed(2) + '%';
  const fmtAx = v => v >= 1e6 ? nf1.format(v / 1e6) + ' m' : v >= 1000 ? nf0.format(v / 1000) + 'k' : nf0.format(v);
  let grid = ''; for (let v = step; v <= ymax; v += step) grid += `<span class="rw-gl" style="bottom:${hp(v)}"><i>${fmtAx(v)}</i></span>`;
  // Linje (f.eks. kr per time) på egen skala til høyre
  let line = '';
  if (opt && opt.line){
    const lv = cols.map(c => c.line).filter(v => v != null), lmx = Math.max(1, ...lv);
    const lstep = [10, 20, 50, 100, 200, 250, 500, 1e3, 2e3, 5e3].find(s => lmx / s <= 4) || 1e4, lmax = Math.ceil(lmx / lstep) * lstep;
    const n = cols.length, pts = cols.map((c, i) => c.line == null ? null : [((i + 0.5) / n * 100), 100 - c.line / lmax * 100]);
    const segs = []; let cur = []; pts.forEach(p => { if (p) cur.push(p); else if (cur.length){ segs.push(cur); cur = []; } }); if (cur.length) segs.push(cur);
    line = `<svg class="rw-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${segs.map(s => `<polyline points="${s.map(p => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(' ')}"/>`).join('')}</svg>`
      + pts.map((p, i) => p ? `<span class="rw-dot" style="left:${p[0].toFixed(2)}%;top:${p[1].toFixed(2)}%" title="${esc(cols[i].lineTip || '')}"></span>` : '').join('')
      + `<span class="rw-rax">${[lmax, lmax / 2].map(v => `<i style="top:${(100 - v / lmax * 100).toFixed(1)}%">${nf0.format(v)}</i>`).join('')}</span>`;
  }
  const colsH = cols.map(c => `<div class="rw-col ${c.cls || ''}" ${c.attr || ''}>${c.top || '<span class="rw-wx"></span>'}<div class="rw-bars">${(c.bars || []).map(b => `<span class="rw-b ${b.cls}" style="height:${b.v != null ? hp(Math.max(0, b.v)) : '0'}" title="${esc(b.tip || '')}"></span>`).join('')}</div><span class="rw-day">${c.label}</span><span class="rw-dt notranslate">${c.sub || ''}</span>${c.under || ''}</div>`).join('');
  return `<div class="rw-chart ${opt && opt.line ? 'has-line' : ''} ${cols.length > 16 ? 'dense' : ''}" role="img" aria-label="${esc(opt && opt.aria || '')}"><div class="rw-plot">${grid}${line}</div><div class="rw-cols" style="grid-template-columns:repeat(${cols.length},minmax(0,1fr))">${colsH}</div></div>`;
}
/** Merkedager i en bøtte (dag: alle; uke/måned: de viktigste) */
function bucketMd(b){
  const m = []; for (let d = b.from; d <= b.to; d = addDays(d, 1)) merkedag(d).forEach(x => m.push({...x, d}));
  if (!m.length) return '';
  if (b.from === b.to) return mdHtml(b.from, 'rw-md');
  const top = m.filter(x => x.kind === 'hd').concat(m.filter(x => x.kind !== 'hd'));
  return `<span class="md ${top[0].kind} rw-md" title="${esc(m.map(x => fmtD(x.d) + ' ' + x.name).join(' · '))}">${esc(top[0].short)}${m.length > 1 ? ` +${m.length - 1}` : ''}</span>`;
}
/** Omsetningskortet (Oversikt og Økonomi) */
/* ----- stemplet tid (faktisk jobbede timer) fra stempelklokka i Planday ----- */
const PUNCH = {};
async function loadPunch(from, to){
  const k = from + ':' + to; if (PUNCH[k]) return;
  PUNCH[k] = {loading: true};
  try { PUNCH[k] = await api('GET', `/api/planday/stemplet?fra=${from}&til=${to}`); }
  catch(e){ PUNCH[k] = {state: 'error', message: e.message || 'Kunne ikke hente stemplet tid.', days: {}}; }
  if (view === 'oversikt' || view === 'pl') render();
}
function punchFor(r){
  const to = r.to < C.today ? r.to : C.today; if (to < r.from) return {state: 'ok', days: {}};
  const k = r.from + ':' + to; if (!PUNCH[k]) loadPunch(r.from, to);
  return PUNCH[k] || {loading: true};
}
/** Plan mot faktisk: omsetning (omsetningsplanen i Planday mot kassen) og timer (vaktplanen mot stemplet tid), per dag/uke/måned.
 *  Avvik regnes bare for hele dager som er over (dagens tall er ikke ferdige). */
function planVsActHtml(r, g, hd, pdd){
  const today = C.today, P = punchFor(r), pOk = P.state === 'ok' && !P.loading, pdays = (P && P.days) || {};
  const bs = bucketsOf(r.from, r.to, g);
  const rows = bs.map(b => {
    let rp = null, rpd = null, ra = null, hp = null, hpd = null, ha = null, done = 0;
    for (let d = b.from; d <= b.to; d = addDays(d, 1)){
      const pl = pdd[d] && pdd[d].plan != null ? pdd[d].plan : null, h = hd[d] != null ? hd[d] / 60 : null;
      if (pl != null) rp = (rp || 0) + pl;
      if (h != null) hp = (hp || 0) + h;
      if (d >= today) continue;
      done++;
      const a = dayRev(d);
      if (a && pl != null){ ra = (ra || 0) + a.v; rpd = (rpd || 0) + pl; }
      if (h != null){ hpd = (hpd || 0) + h; if (pOk) ha = (ha || 0) + (pdays[d] || 0) / 60; }
    }
    return {b, rp, rpd, ra, hp, hpd, ha, done, fut: b.from >= today, part: b.from < today && b.to >= today};
  });
  const sum = k => rows.reduce((s, x) => x[k] != null ? (s || 0) + x[k] : s, null);
  const T = {rp: sum('rp'), rpd: sum('rpd'), ra: sum('ra'), hp: sum('hp'), hpd: sum('hpd'), ha: sum('ha')};
  const sg = v => v > 0 ? '+' : v < 0 ? '−' : '';
  const tone = (d, goodHigh) => d == null || Math.abs(d) < 1e-9 ? '' : (d > 0) === goodHigh ? 'pos' : 'pf-warn';
  const dash = '<span class="muted">–</span>';
  const kv = v => v == null ? dash : nf0.format(Math.round(v));
  const tv = v => v == null ? dash : hrs(v * 60);
  const dk = (a, p, goodHigh, f) => a == null || p == null ? dash : `<span class="${tone(a - p, goodHigh)}">${sg(a - p)}${f(Math.abs(a - p))}</span>`;
  const dp = (a, p, goodHigh) => a == null || !p ? dash : `<span class="${tone(a - p, goodHigh)}">${sg(a / p - 1)}${nf1.format(Math.abs((a / p - 1) * 100))} %</span>`;
  const noScope = P.state === 'noscope', pErr = P.state === 'error';
  // Nøkkeltall øverst
  const rest = rows.reduce((s, x) => { for (let d = x.b.from; d <= x.b.to; d = addDays(d, 1)) if (d >= today){ if (pdd[d] && pdd[d].plan != null) s.r += pdd[d].plan; if (hd[d] != null) s.h += hd[d] / 60; } return s; }, {r: 0, h: 0});
  const chip = (lbl, big, sub, help) => `<div class="tile"><span class="lbl">${lbl}</span>${help || ''}<span class="big">${big}</span><span class="small muted">${sub}</span></div>`;
  const tf = v => hrs(Math.abs(v) * 60) + ' t';
  const qR = T.ra != null && T.rpd != null ? qh(`${kr(T.ra)} − ${kr(T.rpd)} = ${T.ra - T.rpd < 0 ? '−' : ''}${kr(Math.abs(T.ra - T.rpd))}`, '<span>Er: kassen (Katria). Plan: omsetningsplanen i Planday</span>', '<span>Bare hele dager som er over.</span>') : '';
  const qH = T.ha != null && T.hpd != null ? qh(`${tf(T.ha)} − ${tf(T.hpd)} = ${T.ha - T.hpd < 0 ? '−' : ''}${tf(T.ha - T.hpd)}`, '<span>Er: stempelklokka i Planday (inn til ut). Plan: vaktplanen i Planday</span>', '<span>Bare hele dager som er over. Pauser er ikke trukket fra.</span>') : '';
  const qRest = qh(`<span>Sum plan fra i dag til</span> ${fmtD(r.to)}: ${kr(rest.r)}${rest.h ? `, ${tf(rest.h)}` : ''}`, '<span>Omsetningsplanen og vaktplanen i Planday</span>');
  const chips = [
    chip('Omsetning mot plan', T.ra != null && T.rpd != null ? `<span class="${tone(T.ra - T.rpd, true)}">${sg(T.ra - T.rpd)}${kr(Math.abs(T.ra - T.rpd))}</span>` : '–', T.ra != null && T.rpd ? `${dp(T.ra, T.rpd, true)} · ${kr(T.ra)} <span>mot plan</span> ${kr(T.rpd)} <span>hittil</span>` : '<span>mangler omsetningsplan i Planday</span>', qR),
    chip('Timer mot plan', T.ha != null && T.hpd != null ? `<span class="${tone(T.ha - T.hpd, false)}">${sg(T.ha - T.hpd)}${hrs(Math.abs(T.ha - T.hpd) * 60)} t</span>` : '–', T.ha != null && T.hpd ? `${dp(T.ha, T.hpd, false)} · ${hrs(T.ha * 60)} t <span>stemplet mot</span> ${hrs(T.hpd * 60)} t <span>planlagt</span>` : noScope ? '<span>stemplet tid er ikke koblet til ennå</span>' : P.loading ? '<span>henter stemplet tid …</span>' : '<span>ingen stemplet tid</span>', qH),
    rest.r || rest.h ? chip('Resten av perioden', rest.r ? kr(rest.r) : '–', `<span>plan</span>${rest.h ? ` · ${hrs(rest.h * 60)} t <span>planlagt</span>` : ''}`, qRest) : chip('Plan hele perioden', T.rp != null ? kr(T.rp) : '–', T.hp != null ? `${hrs(T.hp * 60)} t <span>planlagt</span>` : ''),
  ];
  const sub = UI.ohPf === 'tabell' ? 'tabell' : 'diagram';
  const sw = `<span class="segsm" role="group" aria-label="Visning"><button class="btn sm ${sub === 'diagram' ? 'on' : ''}" data-ohpf="diagram">Diagram</button><button class="btn sm ${sub === 'tabell' ? 'on' : ''}" data-ohpf="tabell">Tabell</button></span>`;
  let body = '';
  if (sub === 'tabell'){
    const th = rows.map(x => `<th scope="col" class="${x.part ? 'pf-today' : ''}">${bLabel(x.b, g)}<span class="pf-dt notranslate">${bSub(x.b, g)}</span></th>`).join('');
    const tr = (lbl, cells, tot, cls) => `<tr class="${cls || ''}"><th scope="row">${lbl}</th>${cells.map(c => `<td>${esc(c)}</td>`).join('')}<td class="pf-sum">${tot}</td></tr>`;
    const grp = (t) => `<tr class="pf-grp"><th scope="colgroup" colspan="${rows.length + 2}">${t}</th></tr>`;
    const haCell = x => !pOk ? dash : x.ha == null ? dash : tv(x.ha);
    body = `<div class="small muted">Beløp i kr eks. mva, timer i timer. Kommende dager viser bare plan.</div><div class="pf-tw"><table class="pf-t">
      <thead><tr><th></th>${th}<th scope="col" class="pf-sum">Sum<span class="pf-dt">hittil</span></th></tr></thead><tbody>
      ${grp('Omsetning')}
      ${tr('Plan (budsjett)', rows.map(x => kv(x.rp)), kv(T.rpd))}
      ${tr('Er', rows.map(x => x.fut ? dash : kv(x.ra)), kv(T.ra))}
      ${tr('Avvik', rows.map(x => dk(x.ra, x.rpd, true, v => nf0.format(Math.round(v)))), dk(T.ra, T.rpd, true, v => nf0.format(Math.round(v))), 'pf-b')}
      ${tr('Avvik %', rows.map(x => dp(x.ra, x.rpd, true)), dp(T.ra, T.rpd, true), 'pf-m')}
      ${grp('Timer')}
      ${tr('Plan (vaktplan)', rows.map(x => tv(x.hp)), tv(T.hpd))}
      ${tr('Er (stemplet)', rows.map(x => x.fut ? dash : haCell(x)), pOk ? tv(T.ha) : dash)}
      ${tr('Avvik', rows.map(x => dk(x.ha, x.hpd, false, v => hrs(v * 60) + ' t')), dk(T.ha, T.hpd, false, v => hrs(v * 60) + ' t'), 'pf-b')}
      ${tr('Avvik %', rows.map(x => dp(x.ha, x.hpd, false)), dp(T.ha, T.hpd, false), 'pf-m')}
      </tbody></table></div>`;
  } else {
    const n = rows.length, dense = n > 16;
    const bars = (pk, ak, pdk, goodHigh, actCls, fmtAx) => {
      const narrow = window.innerWidth < 640, W = narrow ? 360 : 560, H = narrow ? 250 : 290, L = 40, R = 8, Tp = 28, B = 42, pw = W - L - R, ph = H - Tp - B, gw = pw / n, bw = Math.max(2, Math.min(28, gw * 0.32));
      const mx0 = Math.max(1, ...rows.flatMap(x => [x[pk], x[ak]].filter(v => v != null)));
      const st = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1e3, 2e3, 25e2, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6, 2e6, 5e6].find(s => mx0 / s <= 4) || 1e7, mx = Math.ceil(mx0 / st) * st;
      const y = v => Tp + ph - Math.max(0, v) / mx * ph;
      let s = `<svg viewBox="0 0 ${W} ${H}" class="pf-svg" role="img">`;
      for (let v = 0; v <= mx; v += st) s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="pf-gl"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="pf-ax">${fmtAx(v)}</text>`;
      rows.forEach((x, i) => {
        const cx = L + gw * i + gw / 2, p = x[pk], a = x[ak];
        if (x.part) s += `<rect x="${(L + gw * i + 2).toFixed(1)}" y="${Tp - 24}" width="${(gw - 4).toFixed(1)}" height="${ph + 24 + 38}" rx="7" class="pf-tdy"/>`;
        const hasA = !x.fut && a != null;
        if (p != null){ const px = hasA ? cx - bw - 1.5 : cx - bw / 2; s += `<rect x="${px.toFixed(1)}" y="${y(p).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Tp + ph - y(p)).toFixed(1)}" rx="2.5" class="${x.fut || x.part ? 'pf-plan fut' : 'pf-plan'}"><title>${esc('Plan: ' + (pk === 'rp' ? kr(p) : hrs(p * 60) + ' t'))}</title></rect>`; }
        if (hasA){
          s += `<rect x="${(cx + 1.5).toFixed(1)}" y="${y(a).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Tp + ph - y(a)).toFixed(1)}" rx="2.5" class="${actCls}"><title>${esc('Er: ' + (pk === 'rp' ? kr(a) : hrs(a * 60) + ' t'))}</title></rect>`;
          const pd0 = x[pdk];
          if (pd0 && !dense){ const d = a / pd0 - 1; s += `<text x="${cx.toFixed(1)}" y="${(Math.min(y(a), y(p != null ? p : a)) - 7).toFixed(1)}" text-anchor="middle" class="pf-pct ${tone(d, goodHigh)}">${sg(d)}${nf0.format(Math.abs(Math.round(d * 100)))} %</text>`; }
        }
        if (!dense || i % 2 === 0) s += `<text x="${cx.toFixed(1)}" y="${Tp + ph + 16}" text-anchor="middle" class="pf-d">${esc(dense && g === 'dag' ? String(pd(x.b.from).getDate()) : bLabel(x.b, g))}</text>${dense ? '' : `<text x="${cx.toFixed(1)}" y="${Tp + ph + 30}" text-anchor="middle" class="pf-ax">${esc(bSub(x.b, g))}</text>`}`;
      });
      return s + `<line x1="${L}" x2="${W - R}" y1="${Tp + ph}" y2="${Tp + ph}" class="pf-base"/></svg>`;
    };
    const leg = items => `<div class="rw-legend small">${items.map(([c, l]) => `<span><i class="pf-k ${c}"></i><span>${l}</span></span>`).join('')}</div>`;
    const kAx = v => v >= 1e6 ? nf1.format(v / 1e6) + ' m' : v >= 1000 ? nf0.format(v / 1000) + 'k' : nf0.format(v);
    const panel = (title, big, svg, lg) => `<div class="pf-panel"><div class="row between" style="gap:8px;align-items:baseline;flex-wrap:wrap"><span class="lbl">${title}</span><span class="small muted">${big}</span></div>${lg}${svg}</div>`;
    const revBig = T.ra != null && T.rpd != null ? `<b class="${tone(T.ra - T.rpd, true)}">${sg(T.ra - T.rpd)}${kr(Math.abs(T.ra - T.rpd))}</b> <span>mot plan hittil</span>` : '';
    const hrsBig = T.ha != null && T.hpd != null ? `<b class="${tone(T.ha - T.hpd, false)}">${sg(T.ha - T.hpd)}${hrs(Math.abs(T.ha - T.hpd) * 60)} t</b> <span>mot plan hittil</span>` : noScope ? '<span>stemplet tid mangler</span>' : '';
    // Akkumulert omsetning gjennom perioden
    let cum = '';
    const cp = [], ca = []; let sp = 0, sa = 0, anyP = false;
    rows.forEach((x, i) => { if (x.rp != null){ sp += x.rp; anyP = true; } cp.push(anyP ? sp : null); if (!x.fut && !x.part && x.ra != null){ sa += x.ra; ca.push(sa); } else if (!x.fut && !x.part) ca.push(ca.length ? ca[ca.length - 1] : null); });
    if (anyP && n > 1){
      const W = window.innerWidth < 640 ? 380 : 1100, H = window.innerWidth < 640 ? 230 : 220, L = 46, R = window.innerWidth < 640 ? 76 : 110, Tp = 20, B = 30, pw = W - L - R, ph = H - Tp - B;
      const mx0 = Math.max(1, sp, ...ca.filter(v => v != null)), st = [1e3, 2e3, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6, 2e6, 25e5, 5e6, 1e7, 2e7, 5e7].find(s => mx0 / s <= 4) || 1e8, mx = Math.ceil(mx0 / st) * st;
      const X = i => L + (n === 1 ? 0 : pw * i / (n - 1)), Y = v => Tp + ph - v / mx * ph;
      let s = `<svg viewBox="0 0 ${W} ${H}" class="pf-svg" role="img">`;
      for (let v = 0; v <= mx; v += st) s += `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="pf-gl"/><text x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" class="pf-ax">${kAx(v)}</text>`;
      const ti = rows.findIndex(x => x.part || x.fut);
      if (ti > 0) s += `<line x1="${X(ti).toFixed(1)}" x2="${X(ti).toFixed(1)}" y1="${Tp}" y2="${Tp + ph}" class="pf-now"/><text x="${(X(ti) + 6).toFixed(1)}" y="${Tp + 10}" class="pf-ax">i dag</text>`;
      const pts = a => a.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).join(' ');
      const k = ca.length - 1;
      if (k >= 0 && ca[k] != null){
        const area = ca.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).concat(cp.slice(0, k + 1).map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).reverse()).join(' ');
        s += `<polygon points="${area}" class="pf-area ${ca[k] >= (cp[k] || 0) ? '' : 'neg'}"/>`;
      }
      s += `<polyline points="${pts(cp)}" class="pf-lp"/>`;
      if (k >= 0) s += `<polyline points="${pts(ca)}" class="pf-la"/>` + ca.map((v, i) => v == null || dense ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3.5" class="pf-dot"/>`).join('');
      if (k >= 0 && ca[k] != null && cp[k] != null){ const dv = ca[k] - cp[k]; const lx = Math.max(X(k) - 10, L + 118).toFixed(1); s += `<text x="${lx}" y="${(Y(ca[k]) - 30).toFixed(1)}" text-anchor="end" class="pf-lbl">${kr(ca[k])}</text><text x="${lx}" y="${(Y(ca[k]) - 15).toFixed(1)}" text-anchor="end" class="pf-pct ${tone(dv, true)}">${sg(dv)}${kr(Math.abs(dv))} <tspan>mot plan</tspan></text>`; }
      s += `<text x="${(X(n - 1) + 8).toFixed(1)}" y="${(Y(sp) + 4).toFixed(1)}" class="pf-ax">plan</text><text x="${(X(n - 1) + 8).toFixed(1)}" y="${(Y(sp) + 19).toFixed(1)}" class="pf-lbl">${kr(sp)}</text>`;
      rows.forEach((x, i) => { if (!dense || i % Math.ceil(n / 10) === 0) s += `<text x="${X(i).toFixed(1)}" y="${Tp + ph + 20}" text-anchor="middle" class="pf-d">${esc(dense && g === 'dag' ? String(pd(x.b.from).getDate()) : bLabel(x.b, g))}</text>`; });
      cum = `<div class="pf-panel pf-wide"><div class="row between" style="gap:8px;flex-wrap:wrap"><span class="lbl">Omsetning akkumulert gjennom perioden</span>${leg([['pf-k-la', 'Er'], ['pf-k-lp', 'Plan']])}</div>${s}</svg></div>`;
    }
    body = `<div class="pf-grid">${panel(`Omsetning per ${g}`, revBig, bars('rp', 'ra', 'rpd', true, 'pf-act', kAx), leg([['pf-k-plan', 'Plan (budsjett)'], ['pf-k-act', 'Er (kassen)'], ['pf-k-fut', 'Plan, kommende']]))}${panel(`Timer per ${g}`, hrsBig, bars('hp', 'ha', 'hpd', false, 'pf-hact', v => nf0.format(v)), leg([['pf-k-plan', 'Plan (vaktplan)'], ['pf-k-hact', 'Er (stemplet)'], ['pf-k-fut', 'Plan, kommende']]))}</div>${cum}`;
  }
  const pNote = noScope ? `<div class="note warn small"><div><span>Stemplet tid (faktisk jobbede timer) hentes fra stempelklokka i Planday, men Restoq-appen i Planday har ikke tilgangen</span> <code translate="no">punchclockshift:read</code> <span>ennå.</span>${PERMS.admin ? ' <a href="#oppsett">Se Innstillinger → Planday</a>.' : ''}</div></div>` : pErr ? `<div class="note warn small"><div><span>Stemplet tid kunne ikke hentes:</span> ${esc(P.message || '')}</div></div>` : '';
  return {chips, html: `<div class="row between" style="gap:8px;flex-wrap:wrap"><span class="small muted">${g === 'dag' ? '<span>Per dag</span>' : g === 'uke' ? '<span>Per uke</span>' : '<span>Per måned</span>'} · <span>avvik regnes for hele dager som er over</span></span>${sw}</div>${pNote}${body}
    <div class="small muted"><span>Omsetning: plan = omsetningsplanen (budsjettet) i Planday, er = kassen (Katria), ellers Planday.</span> <span>Timer: plan = vaktplanen i Planday, er = stemplet tid i Planday (fra inn- til utstempling, pauser er ikke trukket fra – likt de planlagte timene).</span> <span>Grønt er bra (mer omsetning eller færre timer enn planlagt), oransje bør sjekkes.</span></div>`};
}
function revPeriodCardHtml(){
  if (!KATRIA) loadKatria();
  if (!WX) loadWx();
  if (!NOTES) loadNotes();
  const r = perRange(), c = cmpRange(r), g = granOf(r.from, r.to), today = C.today;
  const H = hrsFor(r, c), hrsOn = !H.off && !H.err;
  const hd = (H && H.days) || {};
  const bs = bucketsOf(r.from, r.to, g), cbs = bucketsOf(c.from, c.to, g);
  const lim = b => b.from <= today && b.to >= today && g !== 'dag' ? daysBetween(b.from, today) + 1 : null;
  const rows = bs.map((b, i) => ({b, cb: cbs[i] || null, a: bucketVals(b, hd), p: cbs[i] ? bucketVals(cbs[i], hd, lim(b)) : null, part: b.from <= today && b.to >= today, fut: b.from > today}));
  const has = rows.some(x => x.a.rev != null || (x.p && x.p.rev != null) || x.a.min || (x.p && x.p.min));
  // Omsetning: bare hele dager som finnes i begge periodene sammenlignes (dagens tall er ikke ferdige)
  let aSum = 0, pSum = 0, nBoth = 0, aAll = 0, nAll = 0, nDone = 0, gSum = 0, gRev = 0;
  for (const x of rows) for (let d = x.b.from, i = 0; d <= x.b.to; d = addDays(d, 1), i++){
    if (d > today) break;
    const a = dayRev(d); if (a){ aAll += a.v; nAll++; const k = KATRIA && KATRIA.days ? KATRIA.days[d] : null; if (k && k.guests && k.net != null){ gSum += k.guests; gRev += k.net; } }
    if (d === today) break;
    if (a) nDone++;
    const cd = x.cb ? (g === 'dag' ? x.cb.from : addDays(x.cb.from, i)) : null, p = cd && cd <= (x.cb ? x.cb.to : '') ? dayRev(cd) : null;
    if (a && p){ aSum += a.v; pSum += p.v; nBoth++; }
  }
  // Effektivitet = omsetning per arbeidstime, bare for hele dager med både omsetning og timer
  const effOf = (from, to) => { let rv = 0, m = 0; for (let d = from; d <= to && d < today; d = addDays(d, 1)){ const x = dayRev(d), mm = hd[d]; if (x && mm){ rv += x.v; m += mm; } } return m ? {v: rv / (m / 60), rev: rv, min: m} : null; };
  let hA = 0, hP = 0; rows.forEach(x => { if (x.fut) return; if (x.a.min) hA += x.a.min; if (x.p && x.p.min) hP += x.p.min; });
  const eff = hrsOn ? effOf(r.from, r.to) : null, effC = hrsOn ? effOf(c.from, c.to) : null;
  const vs = (v, good) => v == null ? '' : `${pctHtml(v, good)} <span>mot</span> ${esc(cmpName())}`;
  // Budsjett (omsetningsplan fra Planday per dag): avvik for hele dager med både budsjett og faktisk omsetning
  const pdd = (S.planday && S.planday.days) || {};
  let bAct = 0, bPlan = 0, bN = 0, bAll = 0;
  for (let d = r.from; d <= r.to; d = addDays(d, 1)){
    const pl = pdd[d] && pdd[d].plan != null ? pdd[d].plan : null; if (pl == null) continue;
    bAll += pl;
    const a = d < today ? dayRev(d) : null; if (a){ bAct += a.v; bPlan += pl; bN++; }
  }
  const hasBud = bAll > 0;
  const budDiff = bN ? bAct - bPlan : null, budPct = bN && bPlan ? (bAct / bPlan - 1) * 100 : null;
  const now = r.from <= today && r.to >= today, todayRev = dayRev(today);
  const tile = (lbl, big, sub, tour, help) => `<div class="tile"${tour ? ` data-pltour="${tour}"` : ''}><span class="lbl">${lbl}</span>${help || ''}<span class="big">${big}</span><span class="small muted">${sub}</span></div>`;
  const perTxt = `${fmtD(r.from)}–${fmtD(r.to < today ? r.to : today)}`;
  const revSrc = '<span>Kassen (Katria); dager uten kassetall fra Planday</span>';
  const hTile = qh(`<span>Sum planlagte vakter med ansatt</span> ${perTxt}: ${hrs(hA)} t${hP ? `<br>${esc(cap(cmpName()))}: ${hrs(hP)} t` : ''}`, '<span>Vaktplanen i Planday</span>', '<span>Pauser er ikke trukket fra.</span>');
  const eTile = eff ? qh(`${kr(eff.rev)} / ${hrs(eff.min)} t = ${kr(eff.v)} <span>per time</span>`, `${revSrc}. <span>Timer: vaktplanen i Planday</span>`, '<span>Bare hele dager med både omsetning og timer.</span>') : '';
  const bTile = budDiff != null ? qh(`${kr(bAct)} − ${kr(bPlan)} = ${budDiff < 0 ? '−' : ''}${kr(Math.abs(budDiff))}${bAll > bPlan ? `<br><span>Budsjett hele perioden:</span> ${kr(bAll)}` : ''}`, `<span>Omsetning:</span> ${revSrc}. <span>Budsjett: omsetningsplanen i Planday</span>`, '<span>Bare hele dager med både budsjett og omsetning.</span>') : '';
  const oTile = nAll ? qh(`<span>Sum netto salg</span> ${perTxt}: ${kr(aAll)}${nBoth ? `<br><span>Sammenligning (hele dager i begge):</span> ${kr(aSum)} <span>mot</span> ${kr(pSum)}` : ''}`, revSrc) : '';
  const gTile = gSum ? qh(`${kr(gRev)} / ${nf0.format(gSum)} <span>gjester</span> = ${kr(gRev / gSum)}`, '<span>Kassen (Katria)</span>') : '';
  const tiles = [
    tile(now ? 'Omsetning hittil' : 'Omsetning', nAll ? kr(aAll) : '–', nBoth ? `${vs(pctTxt(aSum, pSum))}${nBoth < nDone ? ` · ${nBoth} <span>dager i begge</span>` : ''}` : now && todayRev ? `<span>i dag så langt:</span> ${kr(todayRev.v)}` : '<span>mangler sammenligning</span>', null, oTile),
    hrsOn ? tile('Timer', hA ? hrs(hA) + ' t' : '–', hP ? vs(pctTxt(hA, hP), hA <= hP) : '<span>planlagte vakter</span>', null, hA ? hTile : '') : '',
    hrsOn ? tile('Effektivitet', eff ? kr(eff.v) + ' <span class="tile-unit">/t</span>' : '–', `<span>omsetning per arbeidstime</span>${effC && eff ? ' · ' + vs(pctTxt(eff.v, effC.v)) : ''}`, 'effektivitet', eTile) : '',
    MODE_API ? (() => { const yd = addDays(today, -1), rTo = r.to < yd ? r.to : yd, rp = rTo >= r.from ? revpash(r.from, rTo) : null, cTo = addDays(c.from, daysBetween(r.from, rTo)), cp = rp && rp.v != null ? revpash(c.from, cTo < c.to ? cTo : c.to) : null;
      if (!kapReady(KAP())) return tile('RevPASH', '–', S.canManage ? '<span>legg inn seter og åpningstider under Innstillinger</span>' : '<span>kapasitet er ikke lagt inn</span>');
      return tile('RevPASH', rp && rp.v != null ? kr(rp.v) + ' <span class="tile-unit">/setetime</span>' : '–', rp && rp.v != null ? `<span>omsetning per tilgjengelige setetime</span>${cp && cp.v != null ? ' · ' + vs(pctTxt(rp.v, cp.v)) : ''}` : '<span>ingen hele dager med kassetall</span>', 'revpash',
        rp && rp.v != null ? qh(`${kr(rp.net)} / ${nf0.format(rp.seatHours)} <span>setetimer</span> = ${kr(rp.v)}`, '<span>Omsetning: kassen (Katria). Setetimer: seter × åpne timer (Innstillinger → Kapasitet og åpningstider)</span>', `<span>Bare hele dager som er over</span> (${rp.days} <span>av</span> ${rp.openDays} <span>åpne dager</span>).`) : '');
    })() : '',
    tile('Snitt per gjest', gSum ? kr(gRev / gSum) : '–', gSum ? `${nf0.format(gSum)} <span>gjester</span>` : '<span>ingen gjestetall</span>', null, gTile),
  ].filter(Boolean);
  const ohSw = hrsOn || hasBud ? `<span class="segsm" role="group" aria-label="Visning" data-pltour="planfaktisk"><button class="btn sm ${UI.oh !== 'plan' ? 'on' : ''}" data-oh="graf">Graf</button><button class="btn sm ${UI.oh === 'plan' ? 'on' : ''}" data-oh="plan">Plan mot faktisk</button></span>` : '';
  const head = `<div class="oh-head"><h3>Omsetning og timer</h3>${ohSw}${perBarHtml()}</div>`;
  if (UI.oh === 'plan' && ohSw){
    const pv = planVsActHtml(r, g, hd, pdd);
    return `<div class="card grid home-card home-wide oh-card" style="gap:16px" data-pltour="omsuke">${head}
    <div class="grid oh-tiles home-tiles rw-tiles" style="grid-template-columns:repeat(${pv.chips.length},minmax(0,1fr))">${pv.chips.join('')}</div>${pv.html}</div>`;
  }
  if (!has) return `<div class="card grid home-card home-wide oh-card" style="gap:16px" data-pltour="omsuke">${head}<div class="muted small">Ingen omsetningstall for perioden. Omsetningen per dag kommer fra kassen (Katria) og Planday, timene fra Planday.</div></div>`;
  const lyName = UI.per.cmp === 'yoy' ? 'Samme periode i fjor' : cap(cmpName());
  const dense = bs.length > 16;
  // Skalaer
  const budOf = b => { let v = 0, n = 0; for (let d = b.from; d <= b.to; d = addDays(d, 1)) if (pdd[d] && pdd[d].plan != null){ v += pdd[d].plan; n++; } return n ? v : null; };
  const rMax = Math.max(1, ...rows.flatMap(x => [x.a.rev, x.p && x.p.rev, budOf(x.b)].filter(v => v != null)));
  const hrsOf = x => { if (!x.fut) return x.a.min; let m = 0, n = 0; for (let d = x.b.from; d <= x.b.to; d = addDays(d, 1)) if (hd[d] != null){ m += hd[d]; n++; } return n ? m : null; };
  const hMax = Math.max(1, ...rows.flatMap(x => [hrsOf(x), x.p && x.p.min].filter(v => v != null)).map(m => m / 60));
  const nice = mx => { const s = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1e3, 2e3, 25e2, 5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5, 25e4, 5e5, 1e6, 2e6, 5e6].find(s => mx / s <= 3) || 1e7; return {step: s, max: Math.ceil(mx / s) * s}; };
  const RS = nice(rMax), HS = nice(hMax);
  const pc = (v, S) => (Math.max(0, v) / S.max * 100).toFixed(2) + '%';
  const ax = v => v >= 1e6 ? nf1.format(v / 1e6) + ' m' : v >= 1000 ? nf0.format(v / 1000) + 'k' : nf0.format(v);
  let gr = '', gh = ''; for (let v = RS.step; v <= RS.max; v += RS.step) gr += `<span class="rw-gl" style="bottom:${pc(v, RS)}"><i>${ax(v)}</i></span>`;
  for (let v = HS.step; v <= HS.max; v += HS.step) gh += `<span class="rw-gl" style="bottom:${pc(v, HS)}"><i>${nf0.format(v)} t</i></span>`;
  const effPts = [], sums = [];
  const cols = rows.map((x, i) => {
    const d = x.b.from, w = g === 'dag' ? wxDay(d) : null, note = g === 'dag' ? noteOf(d) : null;
    const top = `<span class="rw-wx">${w ? `<span class="rw-sym" data-wxd="${d}" aria-label="${esc(wxTip(w))}">${w.sym ? w.sym.e : ''}</span><span>${wxT(w.tmax)}</span>${w.rain >= 0.5 ? `<span class="rw-mm">${nf1.format(w.rain)} mm</span>` : ''}` : ''}</span>`;
    const wl = g === 'dag' && UI.per.cmp === 'yoy' && x.cb ? wxDay(x.cb.from) : null;
    const cbTxt = x.cb ? ` (${fmtD(x.cb.from)}${x.cb.to !== x.cb.from ? '–' + fmtD(x.cb.to) : ''}${pd(x.cb.from).getFullYear()})` : '';
    const rb = `<span class="rw-b rw-ly" style="height:${x.p && x.p.rev != null ? pc(x.p.rev, RS) : 0}" title="${esc(`${lyName}: ${x.p && x.p.rev != null ? kr(x.p.rev) : 'mangler tall'}${cbTxt}`)}"></span><span class="rw-b ${x.part ? 'rw-cw part' : 'rw-cw'}" style="height:${x.a.rev != null ? pc(x.a.rev, RS) : 0}" title="${esc(x.a.rev != null ? `${x.part ? 'Så langt' : 'Omsetning'}: ${kr(x.a.rev)}` : 'Mangler tall')}"></span>`;
    let bp = 0, bn = 0; for (let d = x.b.from; d <= x.b.to; d = addDays(d, 1)) if (pdd[d] && pdd[d].plan != null){ bp += pdd[d].plan; bn++; }
    const budTick = bn ? `<span class="cc-bud" style="bottom:${pc(bp, RS)}" title="${esc('Budsjett: ' + kr(bp))}"></span>` : '';
    const hm = hrsOf(x), e = hrsOn ? effOf(x.b.from, x.b.to) : null;
    if (e) effPts.push([i, e.v]);
    sums.push({rev: x.a.rev, part: x.part, fut: x.fut, bud: bn ? bp : null, min: hm, eff: e ? e.v : null});
    const hb = hrsOn ? `<span class="rw-b rw-pw" style="height:${x.p && x.p.min != null ? pc(x.p.min / 60, HS) : 0}" title="${esc(`${lyName}: ${x.p && x.p.min != null ? hrs(x.p.min) + ' t' : 'mangler'}`)}"></span><span class="rw-b ${x.fut ? 'rw-hr plan' : x.part ? 'rw-hr part' : 'rw-hr'}" style="height:${hm != null ? pc(hm / 60, HS) : 0}" title="${esc(`${x.fut ? 'Planlagt' : 'Timer'}: ${hm != null ? hrs(hm) + ' t' : '–'}${e ? ' · effektivitet ' + nf0.format(Math.round(e.v)) + ' kr/t' : ''}`)}"></span>` : '';
    const label = dense && g === 'dag' ? String(pd(d).getDate()) : bLabel(x.b, g), sub = dense && g === 'dag' ? cap(WD[pd(d).getDay()]).slice(0, 2) : bSub(x.b, g);
    const attr = g === 'dag' ? ` data-noteday="${d}" aria-label="${esc(cap(WDL[pd(d).getDay()]) + " " + fmtD(d))} – trykk for dagsnotat"` : '';
    return `<button type="button" class="cc-col ${x.part ? 'today' : ''} ${g === 'dag' && UI.noteDay === d ? 'sel' : ''} ${g === 'dag' ? 'clk' : ''}"${attr}${g !== 'dag' ? ' tabindex="-1"' : ''}>${note ? '<span class="cc-note" aria-label="Dagsnotat"></span>' : ''}${top}<span class="cc-rev">${rb}${budTick}</span>${hrsOn ? `<span class="cc-hrs">${hb}</span>` : ''}<span class="rw-day">${label}</span><span class="rw-dt notranslate">${sub}</span>${bucketMd(x.b)}${wl ? `<span class="rw-lywx" data-wxd="${x.cb.from}" aria-label="${esc('Samme dag i fjor: ' + wxTip(wl))}"><span aria-hidden="true">${wl.sym ? wl.sym.e : ''}</span> ${wxT(wl.tmax)}</span>` : ''}</button>`;
  });
  // Linje for effektiviteten over timesøylene (egen skala, verdiene står under datoene)
  let line = '';
  if (hrsOn && effPts.length > 1){
    const emx = Math.max(...effPts.map(p => p[1])) * 1.15, n = rows.length;
    const pts = effPts.map(([i, v]) => `${((i + 0.5) / n * 100).toFixed(2)},${(100 - v / emx * 100).toFixed(1)}`);
    line = `<svg class="cc-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(' ')}"/></svg>`;
  }
  // Tall under grafen, som i Planday: omsetning, budsjett, timer og kr per time for hver dag/uke/måned
  const kk = v => v == null ? '–' : Math.abs(v) >= 1e6 ? nf1.format(v / 1e6) + 'm' : Math.abs(v) >= 1e4 ? nf0.format(v / 1000) + 'k' : Math.abs(v) >= 1000 ? nf1.format(v / 1000) + 'k' : nf0.format(v);
  const sumRow = (cls, lbl, title, f) => `<div class="cc-srow ${cls}"><span class="cc-slbl" title="${title}">${lbl}</span><div class="cc-scells" style="grid-template-columns:repeat(${sums.length},minmax(0,1fr))">${sums.map(f).join('')}</div></div>`;
  const sumTbl = `<div class="cc-sum" aria-label="Tall per ${g}">
    ${sumRow('s-rev', 'kr', 'Omsetning (netto)', x => `<span class="${x.part ? 'part' : ''}" title="${x.rev != null ? esc(kr(x.rev)) : ''}">${x.fut ? '' : kk(x.rev)}</span>`)}
    ${hasBud ? sumRow('s-bud', 'bud.', 'Budsjett (omsetningsplan i Planday)', x => `<span title="${x.bud != null ? esc(kr(x.bud)) : ''}">${x.bud != null ? kk(x.bud) : ''}</span>`) : ''}
    ${hrsOn ? sumRow('s-hrs', 't', 'Planlagte timer (Planday)', x => `<span class="${x.fut ? 'plan' : ''}">${x.min != null ? nf0.format(Math.round(x.min / 60)) : '–'}</span>`) : ''}
    ${hrsOn ? sumRow('s-eff', 'kr/t', 'Omsetning per arbeidstime (hele dager)', x => `<span>${x.eff != null ? nf0.format(Math.round(x.eff)) : x.fut ? '' : '–'}</span>`) : ''}
  </div>`;
  const legend = `<div class="rw-legend small"><span><i class="rw-k rw-cw"></i><span>Omsetning</span></span><span><i class="rw-k rw-ly"></i><span>${esc(lyName)}</span></span>${hasBud ? '<span><i class="cc-bud-k"></i><span>Budsjett</span></span>' : ''}${hrsOn ? `<span><i class="rw-k rw-hr"></i><span>Timer</span></span><span><i class="rw-k rw-pw"></i><span>Timer ${esc(cmpName())}</span></span><span><i class="rw-k rw-ln"></i><span>Effektivitet (kr per time)</span></span>` : ''}${g === 'dag' ? '<span><i class="cc-note-k"></i><span>Dagsnotat</span></span>' : ''}</div>`;
  const chart = `<div class="cc ${dense ? 'dense' : ''} ${hrsOn ? '' : 'nohrs'}" role="img" aria-label="Omsetning og timer per ${g}">
    <div class="cc-plot cc-p-rev">${gr}</div>${hrsOn ? `<div class="cc-plot cc-p-hrs">${gh}</div>` : ''}
    <div class="cc-cols" style="grid-template-columns:repeat(${rows.length},minmax(0,1fr))">${cols.join('')}</div>${line ? `<div class="cc-lwrap">${line}</div>` : ''}${sumTbl}</div>`;
  const hint = H.loading ? ' <span>Henter timene fra Planday …</span>' : H.err ? ` <span>Timene kunne ikke hentes:</span> ${esc(H.err)}` : '';
  return `<div class="card grid home-card home-wide oh-card" style="gap:16px" data-pltour="omsuke">${head}
    <div class="grid oh-tiles home-tiles rw-tiles" style="grid-template-columns:repeat(${tiles.length},minmax(0,1fr))">${tiles.join('')}</div>
    ${legend}${chart}
    ${g === 'dag' ? noteEditorHtml(r) : notesListHtml(r)}
    <div class="small muted"><span>Omsetning: netto salg (eks. mva) fra kassen (Katria), ellers Planday.</span>${hasBud ? ' <span>Budsjett: omsetningsplanen i Planday; avviket regnes for hele dager med både budsjett og omsetning.</span>' : ''}${hrsOn ? ' <span>Timer: planlagte vakter med ansatt i Planday (stiplet = planlagt fram i tid, pauser er ikke trukket fra).</span> <span>Effektivitet: omsetning delt på arbeidstimer, bare for hele dager med begge deler – tallet står under hver dag.</span>' : ''} ${UI.per.cmp === 'yoy' ? (r.mode === 'uke' || r.mode === 'egen' ? '<span>I fjor = samme ukedag 52 uker tilbake.</span>' : '<span>I fjor = samme kalenderperiode i fjor.</span>') : ''}${hint}</div></div>`;
}
/** Dagsnotat for valgt dag, og notatene i perioden */
function noteEditorHtml(r){
  let h = '';
  const d = UI.noteDay && UI.noteDay >= r.from && UI.noteDay <= r.to ? UI.noteDay : null;
  if (d){
    const n = noteOf(d), tags = UI.noteTags || [];
    h += `<div class="note-ed" data-pltour="notat"><div class="row between"><b>${cap(WDL[pd(d).getDay()])} ${fmtD(d)}${pd(d).getFullYear()} ${mdHtml(d)}</b><button class="btn sm" data-noteclose aria-label="Lukk">✕</button></div>
      <div class="chips">${NOTE_TAGS.map(t => `<button class="chip ${tags.includes(t) ? 'on' : ''}" data-notetag="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>
      <textarea id="noteText" rows="2" maxlength="500" placeholder="Hva skjedde? F.eks. «regn hele kvelden», «selskap på 40», «kassen nede 18–19».">${esc(n ? n.text : '')}</textarea>
      <div class="row between" style="gap:8px;flex-wrap:wrap"><span class="small muted">Skriv ikke navn eller helseopplysninger om ansatte eller gjester.${n ? ` <span>Sist endret av</span> <span class="notranslate">${esc(n.by)}</span> ${new Date(n.at).toLocaleDateString('nb-NO')}.` : ''}</span><span class="row" style="gap:6px">${n ? `<button class="btn sm" data-notedel="${d}">Slett</button>` : ''}<button class="btn sm dark" data-notesave="${d}">Lagre notat</button></span></div></div>`;
  }
  return h + notesListHtml(r);
}
function notesListHtml(r){
  const list = Object.entries((NOTES && NOTES.days) || {}).filter(([d]) => d >= r.from && d <= r.to).sort(([a], [b]) => a.localeCompare(b));
  if (!list.length) return '';
  return `<div class="notes-list"><div class="small"><b>Dagsnotater</b> <span class="muted">(${list.length})</span></div>${list.slice(0, 30).map(([d, n]) => `<button class="note-row" data-noteday="${d}"${granOf(r.from, r.to) !== 'dag' ? ' disabled' : ''}><span class="nr-d">${cap(WD[pd(d).getDay()])} ${fmtD(d)}</span>${n.tags.map(t => `<span class="pill nr-t">${esc(t)}</span>`).join('')}<span class="nr-x">${esc(n.text)}</span></button>`).join('')}${list.length > 30 ? `<div class="small muted">+ ${list.length - 30} <span>til</span></div>` : ''}</div>`;
}
/* ----- benchmark ----- */
let BENCH = null;
async function loadBench(force){
  BENCH = {loading: true};
  try { const r = await api('GET', '/api/benchmark' + (force ? '?ny=1' : '')); BENCH = r; if (!r.bench && r.building) setTimeout(() => { if (BENCH && !BENCH.bench) loadBench(); }, 15000); }
  catch(e){ BENCH = {err: e.message}; }
  if (view === 'oversikt' || view === 'pl') render();
}
function benchCardHtml(){
  if (!BENCH) loadBench();
  const head = `<div class="row between" style="gap:8px;flex-wrap:wrap"><div><h3>Benchmark</h3><div class="small muted">Mot andre restauranter i samme kommune (offentlige årsregnskap)</div></div>${PERMS.admin && BENCH && BENCH.bench ? '<button class="btn sm" data-benchny>Regn ut på nytt</button>' : ''}</div>`;
  const wrap = body => `<div class="card grid home-card home-wide" style="gap:12px" data-pltour="benchmark">${head}${body}</div>`;
  if (!BENCH || BENCH.loading) return wrap('<div class="muted small">Henter …</div>');
  if (BENCH.err) return wrap(`<div class="muted small">${esc(BENCH.err)}</div>`);
  const b = BENCH.bench;
  if (!b) return wrap(`<div class="muted small">${BENCH.building ? 'Henter årsregnskapene fra Regnskapsregisteret. Det tar gjerne et halvt til ett minutt første gang.' : 'Ingen benchmark ennå.'}</div>`);
  if (b.status === 'error' || !b.metrics.length) return wrap(`<div class="note warn small"><div>${esc(b.error || 'Fant ikke nok tall.')}</div></div>`);
  const fmt = (m, v) => v == null ? '–' : m.unit === 'kr' ? (Math.abs(v) >= 1e6 ? nf1.format(v / 1e6) + ' mill. kr' : kr(v)) : `${v < 0 ? '−' : ''}${nf1.format(Math.abs(v))} %`;
  const dTxt = m => m.diff == null ? '' : m.unit === 'kr' ? `${m.diff > 0 ? '+' : ''}${nf0.format(m.diff)} % <span>mot medianen</span>` : `${m.diff > 0 ? '+' : m.diff < 0 ? '−' : ''}${nf1.format(Math.abs(m.diff))} <span>prosentpoeng mot medianen</span>`;
  const tone = m => m.diff == null ? '' : (m.higherIsBetter ? m.diff >= 0 : m.diff <= 0) ? 'pos' : 'bm-warn';
  // Plassering på en skala fra laveste kvartil til høyeste: strek for medianen, prikk for oss
  const scale = m => { if (m.p25 == null || m.p75 == null || m.mine == null) return ''; const lo = Math.min(m.p25, m.mine), hi = Math.max(m.p75, m.mine), span = hi - lo || 1, x = v => ((v - lo) / span * 100).toFixed(1) + '%';
    return `<div class="bm-scale"><span class="bm-iqr" style="left:${x(m.p25)};right:calc(100% - ${x(m.p75)})"></span><span class="bm-med" style="left:${x(m.p50)}"></span><span class="bm-me ${tone(m)}" style="left:${x(m.mine)}"></span></div>`; };
  const cards = b.metrics.map(m => `<div class="bm-card"><div class="small muted">${esc(m.label)}</div><div class="row between" style="align-items:baseline"><span class="big">${fmt(m, m.mine)}</span><span class="small ${tone(m)}">${dTxt(m)}</span></div>${scale(m)}<div class="row between small muted"><span><span>Typisk</span> ${fmt(m, m.p50)}</span><span><span>Midtre halvdel</span> ${fmt(m, m.p25)}–${fmt(m, m.p75)}</span></div></div>`).join('');
  const band = b.band ? ` · <span>omsetning</span> ${nf1.format(b.band.min / 1e6)}–${nf1.format(b.band.max / 1e6)} <span>mill. kr</span>` : '';
  return wrap(`<div class="small"><b>${nf0.format(b.peers)}</b> <span>restauranter i</span> <span class="notranslate">${esc(cap(String(b.kommune || '').toLowerCase()))}</span> · <span class="notranslate">${esc(b.naering ? b.naering.kode + ' ' + b.naering.beskrivelse : '')}</span>${band} · <span>regnskapsår</span> ${b.year || '–'}${b.status === 'few' ? ' · <span style="color:var(--amber)">få å sammenligne med</span>' : ''}</div>
    <div class="bm-grid">${cards}</div>
    <div class="small muted"><span>Våre tall:</span> <span class="notranslate">${esc(b.mine ? b.mine.label : '–')}</span>${b.mine && b.mine.months < 12 ? ' <span>(omsetningen er regnet om til et helt år)</span>' : ''}. <span>De andre: siste årsregnskap i Regnskapsregisteret (Brønnøysundregistrene), bare hele regnskapsår. Varekost og EBITDA finnes ikke i de offentlige tallene og sammenlignes derfor ikke. Marginer sammenlignes i prosentpoeng.</span> <span>Oppdatert</span> ${new Date(b.at).toLocaleDateString('nb-NO')}.</div>`);
}
/* ================= FREMOVER – VERDT Å SE PÅ (øverst på Oversikt) =================
 * For ledelsen: det som kommer de neste 14 dagene og som kan kreve en beslutning – merkedager (med omsetningen samme
 * dag i fjor og budsjettet), værvarsler, store selskaper, bemanning mot omsetningsbudsjettet og alvorlige avvik. */
function aheadCardHtml(o){
  const today = C.today, end = addDays(today, 13), items = [];
  const revOn = MODE_API && (PERMS.admin || o.plOn);
  const pdd = (S.planday && S.planday.days) || {};
  // Merkedager, med i fjor (samme ukedag 52 uker tilbake) og budsjett fra Planday
  for (let d = today; d <= end; d = addDays(d, 1)){
    const m = merkedag(d); if (!m.length) continue;
    const ly = revOn ? dayRev(addDays(d, -364)) : null, plan = revOn && pdd[d] && pdd[d].plan != null ? pdd[d].plan : null;
    const extra = [ly ? `<span>i fjor</span> ${kr(ly.v)}` : '', plan != null ? `<span>budsjett</span> ${kr(plan)}` : ''].filter(Boolean).join(' · ');
    items.push({d, ico: m.some(x => x.kind === 'hd') ? '🎌' : '📅', cls: 'md', s: m.map(x => x.short).join(', '), txt: `<b>${esc(m.map(x => x.name).join(', '))}</b>${extra ? ` <span class="muted">· ${extra}</span>` : ''}`});
  }
  // Vær de neste sju dagene
  if (WX && WX.forecast) (WX.forecast || []).filter(f => f.date >= today && f.date <= addDays(today, 6)).forEach(f => {
    const t = []; if (f.rain >= 5) t.push(`${nf1.format(f.rain)} mm <span>nedbør</span>`); if (f.wind != null && f.wind >= 14) t.push(`<span>sterk vind</span> (${nf0.format(f.wind)} m/s)`); if (f.tmax != null && f.tmax <= -8) t.push(`<span>kaldt</span> (${wxT(f.tmax)})`);
    if (t.length) items.push({d: f.date, ico: (wxSym(f.symbol) || {e: '🌧️'}).e, cls: 'wx', s: f.rain >= 5 ? `${nf0.format(f.rain)} mm` : f.wind >= 14 ? `${nf0.format(f.wind)} m/s` : wxT(f.tmax), txt: `<b>${t.join(', ')}</b> <span class="muted">– <span>kan gi færre gjester, særlig uten bordbestilling</span></span>`});
  });
  // Store selskaper (Easytable)
  if (o.bookOn){ const et = (S.integrations || {}).easytable || {}; (et.days || []).filter(x => x.d >= today && x.d <= end && x.large > 0).forEach(x => items.push({d: x.d, ico: '👥', cls: 'bk', s: `${x.large} <span>selsk.</span>`, txt: `<b>${x.large} ${x.large === 1 ? '<span>stort selskap</span>' : '<span>store selskaper</span>'}</b> <span class="muted">· <span>største</span> ${x.largest} <span>pers.</span> · ${nf0.format(x.guests)} <span>gjester booket</span></span>`})); }
  // Bemanning mot omsetningsbudsjettet: planlagte timer de neste sju dagene mot kr per time de siste fire ukene
  if (revOn){
    const from = addDays(today, -28), H = HRS[from + ':' + addDays(today, 13)];
    if (!H) loadHrs(from, addDays(today, 13));
    else if (H.days){
      let r = 0, mm = 0; for (let d = from; d < today; d = addDays(d, 1)){ const x = dayRev(d), h = H.days[d]; if (x && h){ r += x.v; mm += h; } }
      const avg = mm ? r / (mm / 60) : null;
      if (avg) for (let d = today; d <= addDays(today, 6); d = addDays(d, 1)){
        const plan = pdd[d] && pdd[d].plan, m = H.days[d]; if (!plan || !m) continue;
        const eff = plan / (m / 60), ratio = eff / avg;
        if (ratio < 0.75) items.push({d, ico: '🧑‍🍳', cls: 'st', s: '<span>mange t</span>', txt: `<b><span>Mange timer mot budsjettet</span></b> <span class="muted">· ${hrs(m)} t <span>for</span> ${kr(plan)} = ${nf0.format(Math.round(eff))} kr/t (<span>snitt siste 4 uker</span> ${nf0.format(Math.round(avg))})</span>`});
        else if (ratio > 1.4) items.push({d, ico: '🧑‍🍳', cls: 'st', s: '<span>få t</span>', txt: `<b><span>Få timer mot budsjettet</span></b> <span class="muted">· ${hrs(m)} t <span>for</span> ${kr(plan)} = ${nf0.format(Math.round(eff))} kr/t (<span>snitt siste 4 uker</span> ${nf0.format(Math.round(avg))})</span>`});
      }
    }
  }
  items.sort((a, b) => a.d.localeCompare(b.d));
  // Kompakt: to uker som en kalenderstripe med ikoner per dag; detaljene for én dag vises når man trykker på den
  const byDay = {}; items.forEach(x => (byDay[x.d] = byDay[x.d] || []).push(x));
  const sel = UI.aheadDay && byDay[UI.aheadDay] ? UI.aheadDay : null;
  const cells = [];
  for (let i = 0; i < 14; i++){
    const d = addDays(today, i), list = byDay[d] || [];
    cells.push(`<button class="ah-cell ${list.length ? 'has' : ''} ${d === sel ? 'on' : ''} ${d === today ? 'today' : ''}" ${list.length ? `data-aheadday="${d}"` : 'disabled'} title="${esc(list.map(x => x.txt.replace(/<[^>]+>/g, '')).join(' · '))}">
      <span class="ah-wd">${i === 0 ? '<span>I dag</span>' : cap(WD[pd(d).getDay()])}</span><span class="ah-dt notranslate">${fmtD(d)}</span>
      ${list.map(x => `<span class="ah-chip ah-${x.cls}"><span aria-hidden="true">${x.ico}</span> ${x.s || ''}</span>`).join('')}</button>`);
  }
  const det = sel ? `<div class="ah-det"><b>${cap(WDL[pd(sel).getDay()])} ${fmtD(sel)}</b>${byDay[sel].map(x => `<div class="ah-line"><span aria-hidden="true">${x.ico}</span> <span>${x.txt}</span></div>`).join('')}</div>` : '';
  const sum = [['md', 'merkedag', 'merkedager'], ['wx', 'værvarsel', 'værvarsler'], ['bk', 'dag med store selskaper', 'dager med store selskaper'], ['st', 'dag med skjev bemanning', 'dager med skjev bemanning']].map(([k, one, many]) => { const n = items.filter(x => x.cls === k).length; return n ? `${n} <span>${n === 1 ? one : many}</span>` : ''; }).filter(Boolean).join(' · ');
  return `<div class="card grid home-card home-wide ahead" style="gap:10px"><div class="row between" style="gap:8px;flex-wrap:wrap"><div><h3>Neste 14 dager</h3><div class="small muted">${sum || '<span>Ingenting spesielt</span>'}${items.length ? ' · <span>trykk på en dag for detaljer</span>' : ''}</div></div></div>
    <div class="ah-grid">${cells.join('')}</div>${det}</div>`;
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-aheadday]'); if (!b) return; e.preventDefault(); UI.aheadDay = UI.aheadDay === b.dataset.aheadday ? null : b.dataset.aheadday; render(); });
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-insjump]'); if (!b) return; e.preventDefault(); const c = document.querySelector('.card.ins'); if (c) c.scrollIntoView({behavior: 'smooth', block: 'start'}); });
/* ================= OVERSIKT (hovedsiden) =================
 * Samler det viktigste fra modulene brukeren har tilgang til: Dispo (lager og innkjøp), Staff, Booking og P/L.
 * Har brukeren ikke tilgang til en modul, vises ingenting fra den. */
let PL_HOME = null;
async function loadPlHome(){ PL_HOME = {loading: true}; try { const r = await api('GET', '/api/pl'); PL_HOME = {items: r.items || []}; } catch(e){ PL_HOME = {err: e.message || 'Kunne ikke hente.'}; } if (view === 'oversikt') render(); }
/** Personal-kortet (vaktplan fra Planday denne uka): brukes på Oversikt og på Økonomi. Perioden står i kortets topplinje og i hver boks. */
function staffCardHtml(){
  const today = C.today;
  const from = isoMon(today), to = addDays(from, 6), key = from + ':' + to, cd = STD[key];
  if (!cd || (!cd.data && !cd.loading && !cd.err) || (cd.at && Date.now() - cd.at > 10 * 6e4 && !cd.loading)) loadStaff(from, to);
  let body = '';
  if (cd && cd.err) body = `<div class="note warn"><div>${esc(cd.err)}</div></div>`;
  else if (!cd || !cd.data) body = '<div class="muted small">Henter vaktplanen fra Planday …</div>';
  else {
    const sh = cd.data.shifts.filter(x => x.employeeId), rev = cd.data.revenue || {};
    const tMin = sh.filter(x => x.date === today).reduce((t, x) => t + x.minutes, 0);
    const tPeople = new Set(sh.filter(x => x.date === today).map(x => x.employeeId)).size;
    const wMin = sh.reduce((t, x) => t + x.minutes, 0);
    let aRev = 0, aMin = 0, pRev = 0, pMin = 0;
    for (let d = from; d <= to; d = addDays(d, 1)){ const m = sh.filter(x => x.date === d).reduce((t, x) => t + x.minutes, 0); const r = rev[d] || {}; if (r.actual != null){ aRev += r.actual; aMin += m; } if (r.plan != null){ pRev += r.plan; pMin += m; } }
    const open = cd.data.shifts.filter(x => !x.employeeId && x.date >= today).length;
    body = `<div class="grid g4 home-tiles">
      <div class="tile"><span class="lbl">Timer i dag</span><span class="tile-per">${cap(WDL[pd(today).getDay()])} ${fmtD(today)}</span><span class="big">${hrs(tMin)}</span><span class="small muted">${tPeople} på vakt</span></div>
      <div class="tile"><span class="lbl">Timer denne uka</span><span class="tile-per"><span>Uke ${isoWeek(pd(from))}</span> <span class="notranslate">${fmtD(from)}–${fmtD(to)}</span></span><span class="big">${hrs(wMin)}</span><span class="small muted">${sh.length} vakter</span></div>
      <div class="tile"><span class="lbl">Effektivitet hittil</span><span class="tile-per"><span>Uke ${isoWeek(pd(from))}</span> <span class="notranslate">${fmtD(from)}–${fmtD(today)}</span></span><span class="big">${aMin ? nf0.format(Math.round(aRev / (aMin / 60))) : '–'}</span><span class="small muted">kr per planlagte time</span></div>
      <div class="tile ${open ? 'amber' : ''}"><span class="lbl">Effektivitet plan</span><span class="tile-per"><span>Uke ${isoWeek(pd(from))}</span> <span class="notranslate">${fmtD(from)}–${fmtD(to)}</span></span><span class="big">${pMin ? nf0.format(Math.round(pRev / (pMin / 60))) : '–'}</span><span class="small muted">${open ? `${open} ledige vakter` : 'kr per planlagte time'}</span></div>
    </div>`;
  }
  const per = `<span class="small muted card-per"><span>Uke ${isoWeek(pd(from))}</span> <span class="notranslate">· ${fmtD(from)}–${fmtD(to)}${pd(from).getFullYear()}</span></span>`;
  return `<div class="card grid home-card" style="gap:12px"><div class="row between"><div class="row" style="gap:10px;align-items:baseline"><h3>Personal</h3>${per}</div><button class="btn sm" data-go="staff">Åpne Personal</button></div>${body}</div>`;
}
/** Fornavnet til den innloggede (fra navnet på brukeren, ellers ingenting – e-postadressen brukes ikke) */
function firstName(){ const n = String((BOOT && BOOT.name) || (S.me && S.me.name) || '').trim(); return n && !n.includes('@') ? n.split(/\s+/)[0] : ''; }
/** Hilsen, dato, værvarsel og klokke øverst på alle sidene (Oversikt, Dispo, Personal, Økonomi og Booking) */
function greetBar(){
  let g = $('#greet');
  if (!g){ g = document.createElement('div'); g.id = 'greet'; g.className = 'wrap greet'; ($('#subnav') || $('#view')).before(g); }
  const today = (C && C.today) || iso(new Date());
  g.innerHTML = `<div class="row between"><div><h2>God ${greet()}${firstName() ? `, <span class="notranslate">${esc(firstName())}</span>` : ''}</h2><div class="muted">${cap(WDL[pd(today).getDay()])} ${fmtD(today)}</div></div>
    <div class="row head-acts">${MODE_API ? wxStripHtml() : ''}${clockHtml()}</div></div>`;
}
function vHome(){
  const today = C.today;
  const dispoOn = !NO_RESTOQ && !PL_ONLY;
  const staffOn = !!(MODE_API && BOOT && BOOT.staffPlan), plOn = !!(MODE_API && BOOT && BOOT.pl), bookOn = !!(MODE_API && BOOT && BOOT.easytable);
  // Restoq-innsikt først (regner ut avvikene, som også gir stjernene på nøkkeltallskortene)
  const insH = dispoOn ? insightsCardHtml() : '';
  let h = '';
  if (S.mode === 'local') h += `<div class="note warn"><b>Lagres bare på denne enheten.</b>&nbsp;Åpne appen innlogget via lenken fra eier, så deler alle ansatte samme tall.</div>`;
  const cards = [];

  // Dispo: lager og innkjøp
  if (dispoOn){
    const act = C.items.filter(r => r.active);
    const nB = act.filter(r => r.status === 'bestill').length, nS = act.filter(r => r.status === 'snart').length, wr = C.items.filter(r => r.wasteRisk).length;
    const openO = S.orders.filter(o => o.status === 'bestilt');
    const dueToday = openO.filter(o => o.deliveryDate === today).length, late = openO.filter(o => o.deliveryDate < today).length;
    const inv = MODE_API ? nInv() : 0;
    const notes = [];
    if (!C.cur) notes.push('<span>Ingen varetelling ennå – start med første telling.</span>');
    else if (daysBetween(C.cur.date, today) > 35) notes.push(`<span>Siste telling var ${daysBetween(C.cur.date, today)} dager siden.</span>`);
    if (late) notes.push(`<span>${late} bestilling${late > 1 ? 'er' : ''} skulle vært levert.</span>`);
    if (inv) notes.push(`<span>${inv} faktura${inv > 1 ? 'er' : ''} venter på kontroll.</span>`);
    // Dispo og lager i ett kort: det som må gjøres øverst, «I dag» til venstre og varekost, lagerverdi og avskrivning
    // for perioden til høyre (bare for administrator og dem med P/L-tilgang, fordi det bygger på omsetningstall)
    const acts = [];
    const age = C.cur ? daysBetween(C.cur.date, today) : null;
    if (age == null) acts.push({t: 'Tell varelageret', s: 'Ingen varetelling ennå. Lagerverdi og bestillingsforslag bygger på tellingene.', b: 'Start telling', go: 'telling'});
    else if (age > 35) acts.push({t: 'Tell varelageret', s: `<span>Siste telling var</span> ${fmtD(C.cur.date)} (${age} <span>dager siden</span>). <span>Lagerverdi og bestillingsforslag bygger på den.</span>`, b: 'Start telling', go: 'telling'});
    if (late) acts.push({t: `${late} ${late > 1 ? '<span>bestillinger skulle vært levert</span>' : '<span>bestilling skulle vært levert</span>'}`, s: '<span>Registrer varemottaket eller følg opp leverandøren.</span>', b: 'Varemottak', go: 'mottak'});
    if (inv) acts.push({t: `${inv} ${inv > 1 ? '<span>fakturaer venter på kontroll</span>' : '<span>faktura venter på kontroll</span>'}`, s: '<span>Varekost og avskrivning er ufullstendige til de er godkjent.</span>', b: 'Kontroller', go: 'faktura'});
    const actH = acts.map(x => `<div class="dl-act"><span class="dl-ico" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 2 L15 14 H1 Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.5 V9.5 M8 11.5 V11.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span><div class="dl-at"><b>${x.t}</b><span>${x.s}</span></div><button class="btn sm dark" data-go="${x.go}">${x.b}</button></div>`).join('');
    const all0 = !nB && !nS && !dueToday && !wr;
    const row = (lbl, n, sub, go, cls) => `<button class="dl-row" data-go="${go}"><span class="dl-rl"><b>${lbl}</b><span>${sub}</span></span><span class="dl-n ${n ? cls : ''}">${n}</span></button>`;
    const todayH = `<div class="dl-today"><div class="row between"><b>I dag</b>${all0 ? '<span class="dl-ok"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 8.2 L7.2 10.3 L11 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Ingenting å bestille</span></span>' : ''}</div>
      ${row('Bestill nå', nB, '<span>varer under bestillingspunktet</span>', 'bestill', 'red')}${row('Snart', nS, '<span>varer som må bestilles innen få dager</span>', 'varer', 'amber')}${row('Leveranser i dag', dueToday, `${openO.length} <span>åpne bestillinger</span>`, 'mottak', 'blue')}${row('Svinnrisiko', wr, '<span>varer nær utløpsdato</span>', 'dispo', 'amber')}</div>`;
    const vlOn = MODE_API && (PERMS.admin || plOn);
    cards.push(`<div class="card grid home-card home-wide dl-card" style="gap:14px"><div class="row between"><h3>${vlOn ? 'Dispo og lager' : 'Dispo'}</h3><button class="btn sm" data-go="dispo">Åpne Dispo</button></div>
      ${actH ? `<div class="grid" style="gap:8px">${actH}</div>` : ''}
      <div class="dl-grid ${vlOn ? '' : 'one'}">${todayH}${vlOn ? vlCard({embed: true}) : ''}</div></div>`);
  }



  // Booking: bookinger fra Easytable
  if (bookOn){
    const et = (S.integrations || {}).easytable || {};
    let body;
    if (!et.connected) body = '<div class="muted small">Easytable er ikke koblet til.</div>';
    else {
      const days = (et.days || []).filter(d => d.d >= today); const t = days.find(d => d.d === today) || {bookings: 0, guests: 0, lunch: 0, dinner: 0};
      const w = days.slice(0, 7); const big = w.reduce((a, d) => a + (d.large || 0), 0);
      body = `<div class="grid g4 home-tiles">
        <div class="tile"><span class="lbl">Gjester i dag</span>${qh(`<span>Sum gjester i bookingene for i dag:</span> ${nf0.format(t.guests)} <span>i</span> ${nf0.format(t.bookings)} <span>bookinger</span>`, '<span>Easytable</span>', '<span>Walk-in er ikke med.</span>')}<span class="big">${nf0.format(t.guests)}</span><span class="small muted">${nf0.format(t.bookings)} bookinger</span></div>
        <div class="tile"><span class="lbl">Lunsj / kveld</span>${qh('<span>Gjester i dag: booket før kl. 15 = lunsj, ellers kveld.</span>', '<span>Easytable</span>')}<span class="big">${nf0.format(t.lunch)} / ${nf0.format(t.dinner)}</span><span class="small muted">gjester i dag</span></div>
        <div class="tile"><span class="lbl">Neste 7 dager</span>${qh('<span>Sum gjester og bookinger fra i dag og 6 dager fram.</span>', '<span>Easytable</span>')}<span class="big">${nf0.format(w.reduce((a, d) => a + d.guests, 0))}</span><span class="small muted">${nf0.format(w.reduce((a, d) => a + d.bookings, 0))} bookinger</span></div>
        <div class="tile ${big ? 'amber' : ''}"><span class="lbl">Store selskaper</span>${qh(`<span>Bookinger med</span> ${nf0.format(et.largeParty || 8)} <span>gjester eller flere, fra i dag og 6 dager fram.</span>`, '<span>Easytable</span>')}<span class="big">${big}</span><span class="small muted">neste 7 dager</span></div>
      </div>${et.error ? `<div class="small" style="color:var(--amber)">${esc(et.error)}</div>` : ''}`;
    }
    cards.unshift(`<div class="card grid home-card home-wide" style="gap:12px" data-pltour="booking"><div class="row between"><h3>Booking</h3><button class="btn sm" data-go="booking">Åpne Booking</button></div>${body}</div>`);
  }

  // Rekkefølgen er laget for ledelsen: nøkkeltallene først (omsetning, omsetning og timer), så Booking og Dispo og lager. Benchmark står under Økonomi.
  // Omsetning i dag og i går fra kassen (administrator og P/L-tilgang)
  if (MODE_API && (PERMS.admin || plOn)) h += katriaCardHtml();
  // Omsetningsutvikling for valgt periode (uke, måned, kvartal, år eller egen) mot i fjor eller forrige periode, med vær,
  // merkedager og dagsnotater; timer og kr per time fra Planday
  if (MODE_API && (PERMS.admin || plOn)) h += revPeriodCardHtml();
  // Kostnadskontroll og resultatprofil fra resultatregnskapet (samme kort som på Økonomi) – for dem med P/L-tilgang
  if (plOn && typeof window.plHomeCostHtml === 'function') h += window.plHomeCostHtml();
  if (!cards.length) h += '<div class="card"><div class="empty">Du har ikke tilgang til noen moduler ennå. Ta kontakt med administratoren.</div></div>';
  // Booking først, så Dispo og lager
  h += `<div class="grid home-grid">${cards.join('')}</div>`;
  // Benchmark, Personal, Økonomi, Neste 14 dager, Kalender og Vær vises ikke lenger på Oversikt (desember 2026); været står i stripa ved
  // klokka og over dagene i grafen, med detaljer når pekeren er over ikonet.
  // Restoq-innsikt vises ikke på Oversikt (den ligger på Økonomi); insH regnes likevel ut for stjernene på nøkkeltallene
  $('#view').innerHTML = h;
  bindKf($('#view'));
}
/* Leverandør-topplister på Oversikt: hvem som betyr mest, og hvem som koster mest i gebyrer, frister og feil. */
const SUP_RANK_DAYS = 90;
const SUP_FEE_RE = /frakt|pant|gebyr|transport|leveringskost|sm[åa]ordre|tillegg|drivstoff|milj[øo]avgift/i;
function supStats(set){
  const from = addDays(C.today, -SUP_RANK_DAYS);
  const price = Object.fromEntries(C.items.map(r => [r.id, r.price || 0]));
  const recvBuy = o => o.lines.reduce((a,l) => a + (l.recv != null ? l.recv : l.qty) * (l.price ?? price[l.id] ?? 0), 0);
  return realSupCodes(set).map(code => {
    const invs = S.invoices.filter(i => i.supplier === code && i.status !== 'avvist' && (i.invoiceDate || '') >= from);
    const rcv = S.orders.filter(o => o.sup === code && o.status === 'mottatt' && (o.deliveryDate || '') >= from);
    const invSum = invs.reduce((t,i) => t + (i.amountExVat ?? i.amount ?? 0), 0);
    const volume = invs.length ? invSum : rcv.reduce((t,o) => t + recvBuy(o), 0);
    let fees = 0; invs.forEach(i => (i.lines || []).forEach(l => { if (SUP_FEE_RE.test(l.description || '')) fees += chargeAmount(l) || 0; }));
    const terms = invs.filter(i => i.invoiceDate && i.dueDate).map(i => daysBetween(i.invoiceDate, i.dueDate)).filter(d => d >= 0 && d < 180);
    const payDays = terms.length ? Math.round(terms.reduce((a,b) => a + b, 0) / terms.length) : null;
    const shortRcv = rcv.filter(o => o.lines.some(l => l.recv != null && Math.abs(l.recv - l.qty) > 1e-6)).length;
    // Bare reelle avvik: fakturaer uten bestilling i Restoq eller uten varelinjer er ikke feilleveranser
    const realIssue = x => !/^Fant ingen bestilling|^Fakturaen har ingen varelinjer/.test(String(x || ''));
    const invDev = invs.filter(i => i.match && i.match.orderId && (i.match.issues || []).some(realIssue)).length;
    const deliveries = Math.max(rcv.length, invs.length);
    const errors = shortRcv + invDev;
    return {code, name: set.suppliers[code].name.replace(/ (AS|ASA)$/,''), volume, items: C.items.filter(r => r.sup === code && r.active).length,
      fees, payDays, nTerms: terms.length, errors, deliveries, errRate: deliveries ? errors / deliveries : 0};
  });
}
function supRankHtml(set, act, openO){
  const st = supStats(set); if (!st.length) return '';
  const N = st.length > 6 ? 5 : 3;
  const pct = (a,b) => b > 0 ? ` · ${nf1.format(a / b * 100)} %` : '';
  const row = (x, val, sub) => `<li><button class="rk-row" data-go="leverandorer"><span class="rk-name" translate="no">${esc(x.name)}</span><span class="rk-val">${val}</span>${sub ? `<span class="rk-sub">${sub}</span>` : ''}</button></li>`;
  const card = (title, hint, list, fmt, empty, tone, help) => `<div class="card rk has-qh ${tone || ''}"><div><h3>${title}${help ? help.replace('class="qh"', 'class="qh qh-in"') : ''}</h3><div class="small muted">${hint}</div></div>${list.length ? `<ol class="rk-list">${list.map(x => fmt(x)).join('')}</ol>` : `<div class="small muted">${empty}</div>`}</div>`;
  const hasVol = st.some(x => x.volume > 0);
  const byVol = [...st].filter(x => x.volume > 0).sort((a,b) => b.volume - a.volume);
  const totVol = byVol.reduce((t,x) => t + x.volume, 0);
  const vol = x => row(x, kr(x.volume), `${x.items} varer${pct(x.volume, totVol)}`);
  const lowVol = [...st].sort((a,b) => a.volume - b.volume).slice(0, N);
  const byItems = [...st].filter(x => x.items).sort((a,b) => b.items - a.items).slice(0, N);
  const byFees = [...st].filter(x => x.fees > 0).sort((a,b) => b.fees - a.fees).slice(0, N);
  const byTerms = [...st].filter(x => x.payDays != null).sort((a,b) => a.payDays - b.payDays).slice(0, N);
  const byErr = [...st].filter(x => x.errors > 0).sort((a,b) => b.errRate - a.errRate || b.errors - a.errors).slice(0, N);
  // leverandører med varer som må bestilles nå – ikke la dette forsvinne sammen med de gamle kortene
  const urgent = st.map(x => ({x, n: act.filter(r => r.sup === x.code && r.status === 'bestill').length})).filter(u => u.n).sort((a,b) => b.n - a.n);
  let h = `<div class="row between" style="margin-top:4px"><div><h3>Leverandøroversikt</h3><div class="small muted">Siste ${SUP_RANK_DAYS} dager · ${st.length} leverandører${hasVol ? ' · innkjøp ' + kr(totVol) + ' eks. mva' : ''}</div></div><button class="btn sm" data-go="leverandorer">Alle leverandører</button></div>`;
  if (urgent.length) h += `<div class="note warn small"><div><b>Må bestilles nå:</b> ${urgent.map(u => `<button class="btn sm" data-go="bestill" data-sup="${esc(u.x.code)}"><span translate="no">${esc(u.x.name)}</span> (${u.n})</button>`).join(' ')}</div></div>`;
  if (openO.length) h += `<div class="small muted">Åpne ordre: ${[...new Set(openO.map(o => o.sup))].map(c => { const os = openO.filter(o => o.sup === c); return `<span translate="no">${esc(set.suppliers[c]?.name?.replace(/ (AS|ASA)$/,'') || c)}</span> ${os.map(o => fmtD(o.deliveryDate)).join(', ')}`; }).join(' · ')}</div>`;
  h += `<div class="grid g3 rk-grid" data-dtour="rank">`;
  h += card('Høyest volum', 'Innkjøp eks. mva', byVol.slice(0, N), vol, 'Ingen fakturaer eller varemottak i perioden.', '', qi('Leverandørene dere kjøper mest fra de siste 90 dagene.', 'Sum av fakturaene eks. mva i perioden. Uten fakturaer brukes mottatte bestillinger (antall × pris).'));
  h += card('Lavest volum', 'Kandidater til å samle hos andre', hasVol ? lowVol : [], x => row(x, kr(x.volume), `${x.items} varer`), 'Ingen fakturaer eller varemottak i perioden.', '', qi('Leverandørene dere kjøper minst fra. Kandidater til å samle innkjøpet hos færre leverandører, og spare frakt og gebyrer.', 'Samme innkjøpssum som «Høyest volum», sortert fra lavest.'));
  h += card('Flest artikler', 'Aktive varer i sortimentet', byItems, x => row(x, `${x.items} varer`, x.volume ? kr(x.volume) : ''), 'Ingen aktive varer.', '', qi('Leverandørene med flest aktive varer i sortimentet.', 'Antall aktive varer som er koblet til leverandøren.'));
  h += card('Mest gebyrer', 'Frakt, småordre, pant og tillegg på fakturaene', byFees, x => row(x, kr(x.fees), x.volume ? `${nf1.format(x.fees / x.volume * 100)} % av innkjøpet` : ''), 'Ingen gebyrlinjer på fakturaene i perioden.', byFees.length ? 'amber' : '', qi('Hvor mye dere betaler i frakt, småordretillegg, pant og andre gebyrer per leverandør.', 'Sum av fakturalinjer som er frakt, gebyr, pant eller tillegg de siste 90 dagene, og andelen av innkjøpet hos leverandøren.'));
  h += card('Dårligste fakturabetingelser', 'Kortest snittid fra fakturadato til forfall', byTerms, x => row(x, `${x.payDays} dager`, `${x.nTerms} fakturaer`), 'Ingen fakturaer med forfallsdato i perioden.', byTerms.some(x => x.payDays < 14) ? 'amber' : '', qi('Leverandørene som gir kortest betalingsfrist. Under 14 dager er markert.', 'Snitt av dager fra fakturadato til forfall på fakturaene de siste 90 dagene.'));
  h += card('Feilleveranser', 'Avvik mellom bestilling, varemottak og faktura', byErr, x => row(x, `${x.errors} av ${x.deliveries}`, `${nf0.format(x.errRate * 100)} % av leveransene`), 'Ingen avvik registrert i perioden. 👍', byErr.length ? 'red' : '', qi('Leverandørene med flest leveranser som ikke stemte de siste 90 dagene.', 'En leveranse teller når mottatt antall avviker fra bestilt, eller når fakturaen ikke stemmer med bestilling og mottak (antall, pris over 2 %, beløp over 1 %, gebyrer, ikke bestilte eller ukjente varer). Fakturaer uten bestilling i Restoq telles ikke. Andelen er avvik delt på antall leveranser.'));
  return h + `</div>`;
}
const greet = () => { const h = new Date().getHours(); return h < 10 ? 'morgen' : h < 17 ? 'dag' : 'kveld'; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/* ================= BESTILL ================= */
/** Send bestillingen: e-post fra Restoq (PDF + Excel vedlagt), nettbutikk, telefon, eller last ned. */
function sendOrderModal({code, s, delivery, lines, total, saveOrder}){
  const via = supOrderVia(s);
  const payload = () => ({venue: S.me?.org || '', supplier: s.name, customerNo: s.customerNo || '', orderDate: C.today, deliveryDate: delivery, note: (document.getElementById('soNote') || {}).value || '', lines: lines.map(x => ({no: x.r.no, name: x.r.name, qty: x.qty, unit: x.r.unit, price: x.r.price || 0}))});
  const txt = () => `Bestilling – ${s.name}\nØnsket levering: ${fmtDL(delivery)}${s.customerNo ? '\nKundenummer: ' + s.customerNo : ''}\n\n` + lines.map(x => `${x.r.no}\t${x.r.name}\t${nf1.format(x.qty)} ${x.r.unit}`).join('\n') + `\n\nSum ca. ${kr(total)} eks. mva`;
  const mailOn = MODE_API && !!S.features?.mail;
  const tab = (v, l) => `<button type="button" class="chip ${via === v ? 'on' : ''}" data-sotab="${v}">${l}</button>`;
  modal(`<h3>Send bestilling til <span translate="no">${esc(s.name)}</span></h3>
    <div class="small muted">${lines.length} varer · ${kr(total)} · levering ${fmtDL(delivery)}</div>
    <div class="chips" role="tablist">${tab('epost', 'E-post')}${tab('nettbutikk', 'Nettbutikk')}${tab('telefon', 'Telefon')}${tab('fil', 'Last ned fil')}</div>
    <div id="soBody"></div>
    <label class="row small" style="gap:8px"><input type="checkbox" id="soSave" ${S.canWrite ? 'checked' : 'disabled'}> <span>Lagre som bestilt (varene blir «åpne ordre» til de er mottatt)</span></label>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`, m => {
    let cur = via; let saved = false;
    const done = async (sent, msg) => { if (m.querySelector('#soSave').checked && !saved){ saved = true; await saveOrder(sent); } closeModal(); toast(msg); render(); };
    const fileDl = async fmt => {
      const base = `bestilling-${code}-${delivery}`;
      if (fmt === 'csv' || !MODE_API){ download(base + '.csv', csv([['Varenr','Vare','Antall','Enhet','Pris/enhet','Sum'], ...lines.map(x => [x.r.no, x.r.name, x.qty, x.r.unit, x.r.price, Math.round(x.qty*x.r.price)])])); if (fmt !== 'csv') toast('PDF og Excel krever innlogging på restoq.no. Lastet ned som CSV.'); return true; }
      const res = await fetch(`/api/bestilling/fil?format=${fmt}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin', body: JSON.stringify(payload())});
      if (!res.ok){ toast((await res.json().catch(() => ({}))).error || 'Kunne ikke lage filen.'); return false; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `${base}.${fmt}`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return true;
    };
    const draw = () => {
      m.querySelectorAll('[data-sotab]').forEach(b => b.classList.toggle('on', b.dataset.sotab === cur));
      const B = m.querySelector('#soBody');
      if (cur === 'epost'){
        B.innerHTML = mailOn ? `<div class="grid" style="gap:10px"><label class="f">Til (leverandørens bestillingsadresse)<input id="soTo" type="email" value="${esc(s.email || '')}" placeholder="ordre@leverandor.no"></label>
          <label class="f">Merknad til leverandøren (valgfritt)<textarea id="soNote" rows="2" placeholder="F.eks. lever bakdøren før kl. 10"></textarea></label>
          <label class="row small" style="gap:8px"><input type="checkbox" id="soCc" checked> <span>Send kopi til meg</span> <span class="muted" translate="no">(${esc(S.me?.email || '')})</span></label>
          <div class="small muted">Restoq sender bestillingen med PDF og Excel vedlagt. Svar fra leverandøren går til deg.</div>
          <div class="row" style="justify-content:flex-end"><button class="btn primary" id="soMail">Send e-post</button></div></div>`
          : `<div class="note info small"><div>${MODE_API ? 'E-post direkte fra Restoq er ikke slått på ennå.' : 'E-post fra Restoq krever innlogging på restoq.no.'} Last ned PDF og legg den ved en e-post${s.email ? ` til <b translate="no">${esc(s.email)}</b>` : ''}.</div></div>
          <div class="row"><button class="btn" data-sofmt="pdf">Last ned PDF</button>${s.email ? `<a class="btn" href="mailto:${esc(s.email)}?subject=${encodeURIComponent('Bestilling – levering ' + fmtDL(delivery))}&body=${encodeURIComponent(txt())}">Åpne i e-postprogrammet</a>` : ''}</div>`;
      } else if (cur === 'nettbutikk'){
        B.innerHTML = `<div class="grid" style="gap:10px"><div class="small muted">Restoq kopierer varelisten (varenr, vare og antall) og åpner nettbutikken. Legg inn varene der og fullfør bestillingen hos leverandøren.</div>
          ${s.shopUrl ? '' : `<div class="note warn small"><div>Adressen til nettbutikken mangler. Legg den inn under Leverandører → Rediger → «Bestilling sendes via».</div></div>`}
          <div class="row" style="justify-content:flex-end"><button class="btn" id="soCopyOnly">Bare kopier listen</button>${s.shopUrl ? '<button class="btn primary" id="soShop">Kopier og åpne nettbutikken</button>' : ''}</div></div>`;
      } else if (cur === 'telefon'){
        const ph = s.phone || (s.contacts || []).find(k => k.phone)?.phone || '';
        B.innerHTML = `<div class="grid" style="gap:10px">${ph ? `<a class="btn primary lg" href="tel:${esc(ph)}">Ring <span translate="no">${esc(ph)}</span></a>` : '<div class="note warn small"><div>Telefonnummer mangler på leverandøren.</div></div>'}
          <div class="tblwrap" style="max-height:260px"><table><tbody>${lines.map(x => `<tr><td class="small" translate="no">${esc(x.r.no)}</td><td translate="no">${esc(x.r.name)}</td><td class="n"><b>${q(x.qty)}</b> ${esc(x.r.unit)}</td></tr>`).join('')}</tbody></table></div>
          <div class="row" style="justify-content:flex-end"><button class="btn primary" id="soPhoneDone">Bestilt på telefon</button></div></div>`;
      } else {
        B.innerHTML = `<div class="grid" style="gap:10px"><div class="small muted">Last ned bestillingen og send den slik leverandøren ønsker.</div><div class="row"><button class="btn" data-sofmt="pdf">PDF</button><button class="btn" data-sofmt="xlsx">Excel</button><button class="btn" data-sofmt="csv">CSV</button></div></div>`;
      }
      B.querySelectorAll('[data-sofmt]').forEach(b => b.onclick = async () => { b.disabled = true; const ok = await fileDl(b.dataset.sofmt); b.disabled = false; if (ok && m.querySelector('#soSave').checked && !saved){ saved = true; await saveOrder({sentVia: 'fil', sentAt: Date.now()}); toast('Filen er lastet ned, og bestillingen er lagret som bestilt.'); render(); } });
      const sm = B.querySelector('#soMail'); if (sm) sm.onclick = async () => {
        const to = B.querySelector('#soTo').value.trim(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)){ toast('Skriv inn en gyldig e-postadresse.'); return; }
        sm.disabled = true; sm.textContent = 'Sender …';
        try { await api('POST', '/api/bestilling/send', {...payload(), to, copyMe: B.querySelector('#soCc').checked}); await done({sentVia: 'epost', sentTo: to, sentAt: Date.now(), sentBy: S.me?.name || ''}, `Bestillingen er sendt til ${to}.`); }
        catch(e){ sm.disabled = false; sm.textContent = 'Send e-post'; toast(e.message || 'E-posten ble ikke sendt.'); }
      };
      const copy = async () => { try { await navigator.clipboard.writeText(txt()); return true; } catch(_){ showText('Kopier bestillingen', txt()); return false; } };
      const co = B.querySelector('#soCopyOnly'); if (co) co.onclick = async () => { if (await copy()) toast('Varelisten er kopiert.'); };
      const sh = B.querySelector('#soShop'); if (sh) sh.onclick = async () => { await copy(); window.open(s.shopUrl, '_blank', 'noopener'); toast('Listen er kopiert. Lim inn eller legg inn varene i nettbutikken.'); if (m.querySelector('#soSave').checked && !saved){ saved = true; await saveOrder({sentVia: 'nettbutikk', sentAt: Date.now()}); render(); } };
      const pd = B.querySelector('#soPhoneDone'); if (pd) pd.onclick = () => done({sentVia: 'telefon', sentAt: Date.now()}, 'Bestillingen er lagret som bestilt på telefon.');
    };
    m.querySelectorAll('[data-sotab]').forEach(b => b.onclick = () => { cur = b.dataset.sotab; draw(); });
    draw();
  });
}
function vBestill(){
  const set = SET();
  if (!realSupCodes(set).length){ $('#view').innerHTML = `<h2>Bestilling</h2><div class="card empty">Ingen leverandører er satt opp ennå. ${S.canManage ? '<button class="btn primary" data-go="oppsett">Legg til leverandør</button>' : 'Be leder legge inn leverandørene under Innstillinger.'}</div>`; return; }
  // 1) Hva skal bestilles (lagertype, kategori, søk) – på tvers av alle leverandører
  const catKey = r => { const c = catOf(r); return c.cat || c.group || ''; };
  const pool = C.items.filter(r => !r.discontinued && !isNoSup(r.sup) && set.suppliers[r.sup]);
  const storesAll = STORES.filter(st => pool.some(r => r.stor === st));
  if (UI.oStore && !storesAll.includes(UI.oStore)) UI.oStore = '';
  const inStore = pool.filter(r => !UI.oStore || r.stor === UI.oStore);
  const catsAll = [...new Set(inStore.map(catKey).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'nb'));
  if (UI.oCat && !catsAll.includes(UI.oCat)) UI.oCat = '';
  const sq = UI.ordSearch.trim().toLowerCase();
  const toksO = SUP_SEARCH_NORM(UI.ordSearch).split(/\s+/).filter(Boolean);
  const hitO = r => { const hay = SUP_SEARCH_NORM([r.name, r.no, catKey(r), catOf(r).group, r.stor, r.unit].join(' ')); return toksO.every(t => hay.includes(t)); };
  const inArea = r => (!UI.oStore || r.stor === UI.oStore) && (!UI.oCat || catKey(r) === UI.oCat);
  const match = pool.filter(r => inArea(r) && (!toksO.length || hitO(r)));
  // 2) Leverandørene som leverer innen området
  const filtering = !!(UI.oStore || UI.oCat || toksO.length);
  const supList = realSupCodes(set).filter(c => !filtering || match.some(r => r.sup === c));
  if (supList.length && (!supList.includes(UI.sup) || !set.suppliers[UI.sup])){
    const score = c => match.filter(r => r.sup === c && r.sugg > 0).length * 1000 + match.filter(r => r.sup === c).length;
    UI.sup = [...supList].sort((a,b) => score(b) - score(a))[0]; UI.delivery = null;
  }
  if (!set.suppliers[UI.sup] || isNoSup(UI.sup)) UI.sup = realSupCodes(set)[0];
  const code = UI.sup; const s = set.suppliers[code];
  if (!UI.delivery) UI.delivery = nextDelivery(code, C.today);
  const draft = UI.draft[code] || (UI.draft[code] = {});
  const supAll = C.items.filter(r => r.sup === code && !r.discontinued);
  const all = supAll.filter(inArea);
  // Valgt lagertype/kategori eller søk viser alle varene der (forslagene først), ellers bare forslag
  let rows = all.filter(r => UI.showAll || sq || UI.oStore || UI.oCat || r.sugg > 0 || draft[r.id] != null);
  if (toksO.length) rows = rows.filter(hitO);
  // Treff hos andre leverandører (samme søk og lagertype), så du finner varen selv om du står på feil leverandør
  const otherHits = [];
  const ord = {bestill:0, tell:1, snart:2, ok:3, behov:4};
  rows.sort((a,b) => (ord[a.status]-ord[b.status]) || (b.suggNok - a.suggNok));
  const qtyOf = r => draft[r.id] != null ? draft[r.id] : r.sugg;
  const chosen = all.filter(r => qtyOf(r) > 0);
  const total = chosen.reduce((a,r) => a + qtyOf(r) * (r.price||0), 0);
  const hr = new Date().getHours();
  let h = `<div class="row between"><div><h2>Bestillinger</h2><div class="muted">Velg hva du vil bestille (f.eks. frys eller frukt og grønt), så leverandøren og leveringsdagen. Forslagene tar hensyn til lager, åpne ordre, salg og holdbarhet.</div></div></div>`;
  h += roNote();
  const nNoSup = C.items.filter(r => isNoSup(r.sup)).length;
  if (nNoSup) h += `<div class="note warn small"><div>${nNoSup} <span>varer har ingen leverandør ennå og kommer ikke med i bestillingsforslagene.</span> ${S.canManage ? '<button class="btn sm" data-supmatch>Koble til leverandør</button>' : ''}</div></div>`;
  h += `<div class="card grid" style="gap:10px" data-dtour="ofilter"><div><b>Hva vil du bestille?</b> <span class="small muted">Velg lagertype og kategori, eller søk etter varen. Da vises leverandørene som leverer det.</span></div>
    <div class="row" style="gap:10px;align-items:center">${storesAll.length ? `<div class="chips" role="group" aria-label="Lagertype"><button class="chip ${!UI.oStore?'on':''}" data-ostore="">Alt</button>${storesAll.map(st => `<button class="chip ${UI.oStore===st?'on':''}" data-ostore="${esc(st)}">${esc(st)}</button>`).join('')}</div>` : ''}
    ${catsAll.length ? `<select id="oCat" style="width:auto" aria-label="Kategori"><option value="">Alle kategorier</option>${catsAll.map(c => `<option value="${esc(c)}" ${UI.oCat===c?'selected':''}>${esc(c)} (${inStore.filter(r => catKey(r) === c).length})</option>`).join('')}</select>` : ''}
    <input type="search" id="ordSearch" placeholder="Søk vare, varenummer eller kategori" value="${esc(UI.ordSearch)}" style="flex:1;min-width:220px" aria-label="Søk etter varer å bestille">
    ${filtering ? `<a href="#" id="oClear" class="small">Nullstill</a>` : ''}</div>
    ${filtering ? `<div class="small">${supList.length ? `<b>${match.length}</b> <span>varer hos</span> <b>${supList.length}</b> <span>${supList.length === 1 ? 'leverandør' : 'leverandører'}</span>` : '<span>Ingen leverandører har varer som passer.</span>'}</div>` : ''}</div>`;
  if (filtering) h += `<div class="small muted" style="margin-bottom:-6px">${UI.oCat ? `<span>Leverandører av</span> <b>${esc(UI.oCat)}</b>${UI.oStore ? ' · ' + esc(UI.oStore.toLowerCase()) : ''}` : UI.oStore ? `<span>Leverandører av</span> <b>${esc(UI.oStore.toLowerCase())}</b>` : '<span>Leverandører med treff</span>'}</div>`;
  h += `<div class="seg" data-dtour="osup">` + supList.map(c => { const n = C.items.filter(r => r.sup===c && r.sugg>0 && !r.discontinued && (!filtering || match.includes(r))).length; return `<button class="${c===code?'on':''}" data-sup="${esc(c)}"><b translate="no">${esc(set.suppliers[c].name)}</b><span class="small muted">${[set.suppliers[c].days && esc(set.suppliers[c].days), filtering && (() => { const k = match.filter(r => r.sup === c).length; return `${k} ${k === 1 ? 'vare' : 'varer'}`; })(), `${n} forslag`].filter(Boolean).join(' · ')}</span></button>`; }).join('') + `</div>`;
  h += `<div class="card grid g2" style="align-items:end"><label class="f">Ønsket leveringsdato<input type="date" id="ordDel" value="${UI.delivery}"></label>
      <div class="note ${code==='OL'&&hr>=14?'warn':'info'}" style="margin:0"><div><b>${esc(s.days)}.</b> ${esc(s.notes||'')}<br><span class="small">Bestillingsrytme: ${STORES.filter(st => all.some(r => r.stor === st)).map(st => `${esc(st.toLowerCase())} hver ${q(Math.max(s.interval||0, freqFor(set, st)))}. dag`).join(' · ')}</span>${code==='OL'&&hr>=14?'<br><b>Klokka er over 14 – bestilling nå kan gi sen-gebyr.</b>':''}</div></div></div>`;
  if (!C.cur) h += `<div class="note warn">Ingen telling er ført ennå. Forslagene er da et fullt mållager per vare – sjekk hylla før du bestiller.</div>`;
  h += `<div class="row between"><div class="chips"><button class="chip ${!UI.showAll?'on':''}" id="fSugg">Bare forslag</button><button class="chip ${UI.showAll?'on':''}" id="fAll">Alle varer fra <span translate="no">${esc(s.name)}</span> (${all.length})</button></div></div>`;
  h += `<div class="card flush"><div class="tblwrap"><table><thead><tr><th>Vare</th><th>Status</th><th class="n">Har nå</th><th>Holder</th><th class="n">Bruk/uke</th><th class="n">Forslag</th><th>Bestill</th><th class="n">Sum</th></tr></thead><tbody>`;
  h += rows.length ? rows.map(r => { const v = qtyOf(r); const changed = draft[r.id] != null && draft[r.id] !== r.sugg; return `<tr>
      <td><div class="iname click" data-item="${esc(r.id)}" style="cursor:pointer">${esc(r.name)}</div><div class="isub">Varenr ${esc(r.no)} · ${esc(r.unit)}${r.pack!==1?' · pakning '+q(r.pack):''} · ${kr(r.price)}/${esc(r.unit)}${r.wasteRisk?' · <span style="color:var(--amber);font-weight:600">svinnrisiko</span>':''}</div>${altNote(r)}</td>
      <td>${pill(r.status)}</td><td class="n">${q(r.avail)}</td><td><span class="tab">${coverTxt(r)}</span></td><td class="n">${q(r.usageWeek)}</td><td class="n">${q(r.sugg)}</td>
      <td><div class="stepper"><button data-step="-1" data-id="${esc(r.id)}" aria-label="Mindre" ${ro()}>−</button><input id="q-${esc(r.id)}" inputmode="decimal" data-qty="${esc(r.id)}" value="${v ? nf1.format(v).replace(/\s/g,'') : ''}" placeholder="0" style="${changed?'color:var(--blue)':''}" ${ro()}><button data-step="1" data-id="${esc(r.id)}" aria-label="Mer" ${ro()}>+</button></div></td>
      <td class="n">${v ? kr(v*(r.price||0)) : '–'}</td></tr>`; }).join('') : `<tr><td colspan="8"><div class="empty">${sq ? 'Ingen treff.' : 'Ingen forslag for '+esc(s.name)+' akkurat nå. Velg «Alle varer» eller søk for å legge til noe manuelt.'}</div></td></tr>`;
  h += `</tbody></table></div></div>`;
  if (otherHits.length){
    const bySup = {}; otherHits.forEach(r => (bySup[r.sup] = bySup[r.sup] || []).push(r));
    h += `<div class="card grid" style="gap:8px"><h3>Treff hos andre leverandører</h3><div class="small muted">Varene under bestilles hos en annen leverandør. Trykk på leverandøren for å lage bestilling der.</div>
      ${Object.entries(bySup).map(([c, list]) => `<div class="row" style="gap:8px;align-items:flex-start"><button class="btn sm" data-osup="${esc(c)}" translate="no">${esc(supNm(c))} →</button><div class="small" style="flex:1">${list.slice(0, 8).map(r => `<span class="chgtag" translate="no">${esc(r.name)}${r.price ? ' · ' + kr(r.price) + '/' + esc(r.unit) : ''}</span>`).join(' ')}${list.length > 8 ? ` <span class="muted">+${list.length - 8}</span>` : ''}</div></div>`).join('')}</div>`;
  }
  h += `<div class="sticky-foot" data-dtour="ofoot"><div class="footbar"><div><div class="small muted"><span translate="no">${esc(s.name)}</span> · levering ${fmtDL(UI.delivery)}</div><div style="font-family:var(--display);font-weight:700;font-size:20px">${chosen.length} varer · ${kr(total)}</div></div><div style="flex:1"></div>
      <button class="btn" id="ordReset">Tilbakestill til forslag</button><button class="btn" id="ordCopy" ${chosen.length?'':'disabled'}>Kopier liste</button><button class="btn" id="ordSave" ${chosen.length&&S.canWrite?'':'disabled'}>Lagre som bestilt</button><button class="btn primary lg" id="ordSend" ${chosen.length?'':'disabled'}>Send bestilling</button></div></div>`;
  $('#view').innerHTML = h;
  document.querySelectorAll('.seg [data-sup]').forEach(b => b.onclick = () => { UI.sup = b.dataset.sup; UI.delivery = null; render(); });
  document.querySelectorAll('[data-supmatch]').forEach(b => b.onclick = () => supMatchModal());
  $('#ordDel').onchange = e => { UI.delivery = e.target.value; render(); };
  document.querySelectorAll('[data-ostore]').forEach(b => b.onclick = () => { UI.oStore = b.dataset.ostore; render(); });
  if ($('#oCat')) $('#oCat').onchange = e => { UI.oCat = e.target.value; render(); };
  $('#fSugg').onclick = () => { UI.showAll = false; render(); };
  $('#fAll').onclick = () => { UI.showAll = true; render(); };
  $('#ordSearch').oninput = e => { UI.ordSearch = e.target.value; const pos = e.target.selectionStart; render(); const n = $('#ordSearch'); if (n){ n.focus(); n.setSelectionRange(pos, pos); } };
  const oc = $('#oClear'); if (oc) oc.onclick = e => { e.preventDefault(); UI.oStore = ''; UI.oCat = ''; UI.ordSearch = ''; render(); };
  document.querySelectorAll('[data-osup]').forEach(b => b.onclick = () => { UI.sup = b.dataset.osup; UI.delivery = null; UI.oCat = ''; render(); });
  document.querySelectorAll('[data-step]').forEach(b => b.onclick = () => { const r = C.items.find(x => x.id === b.dataset.id); const step = r.pack > 0 ? r.pack : 1; const cur = qtyOf(r); draft[r.id] = Math.max(0, Math.round((cur + step*Number(b.dataset.step))*100)/100); saveDraft(); render(); });
  document.querySelectorAll('[data-qty]').forEach(inp => inp.onchange = () => { const v = num(inp.value); draft[inp.dataset.qty] = v == null ? 0 : Math.max(0, v); saveDraft(); render(); });
  $('#ordReset').onclick = () => { UI.draft[code] = {}; saveDraft(); render(); };
  const lines = () => chosen.map(r => ({r, qty: qtyOf(r)}));
  $('#ordCopy').onclick = async () => { const txt = `Bestilling – ${s.name}\nØnsket levering: ${fmtDL(UI.delivery)}\n\n` + lines().map(x => `${x.r.no}\t${x.r.name}\t${nf1.format(x.qty)} ${x.r.unit}`).join('\n') + `\n\nSum ca. ${kr(total)} eks. mva`; try { await navigator.clipboard.writeText(txt); toast('Bestillingen er kopiert. Lim inn i e-post eller nettbutikk.'); } catch(e){ showText('Kopier bestillingen', txt); } };
  const saveOrder = async (sent) => { const id = uid(); await store.put('orders', id, {sup:code, orderDate:C.today, deliveryDate:UI.delivery, status:'bestilt', lines:lines().map(x => ({id:x.r.id, qty:x.qty, price:x.r.price})), total, ts:Date.now(), ...(sent || {})}); UI.draft[code] = {}; saveDraft(); };
  $('#ordSend').onclick = () => sendOrderModal({code, s, delivery: UI.delivery, lines: lines(), total, saveOrder});
  $('#ordSave').onclick = () => confirmBox(`Lagre bestilling til ${s.name}?`, `${chosen.length} varer for ${kr(total)} med levering ${fmtDL(UI.delivery)}. Husk å sende bestillingen til leverandøren som vanlig (nettbutikk, e-post eller telefon). Varene teller som «åpne ordre» til de er registrert mottatt.`, 'Lagre som bestilt', async () => {
    const id = uid();
    await store.put('orders', id, {sup:code, orderDate:C.today, deliveryDate:UI.delivery, status:'bestilt', lines:lines().map(x => ({id:x.r.id, qty:x.qty, price:x.r.price})), total, ts:Date.now()});
    UI.draft[code] = {}; saveDraft(); toast('Bestillingen er lagret. Registrer mottak når varene kommer.'); render();
  });
  bindItemRows();
}

/* ================= VAREMOTTAK ================= */
let openOrderId = null;
/* ---- Ekstra ved varemottak: temperatur (kjøl/frys) og bilde/PDF av pakkseddel ---- */
const TEMP_MAX = {kjol: 4, frys: -18};
function rcvExtrasHtml(o){
  const its = (o.lines || []).map(l => C.items.find(r => r.id === l.id) || {});
  const hasK = its.some(i => i.stor === 'Kjøl'), hasF = its.some(i => i.stor === 'Frys');
  return `<div class="grid g3 rcvx" style="margin-top:12px;align-items:end">
    ${hasK ? `<label class="f">Temperatur kjølevarer (°C)<input type="text" inputmode="decimal" id="rxK" placeholder="maks ${TEMP_MAX.kjol}" ${ro()}></label>` : ''}
    ${hasF ? `<label class="f">Temperatur frysevarer (°C)<input type="text" inputmode="decimal" id="rxF" placeholder="maks ${TEMP_MAX.frys}" ${ro()}></label>` : ''}
    <div class="f"><span>Pakkseddel</span><div class="row" style="gap:8px;flex-wrap:nowrap">${MODE_API ? `<label class="btn" style="cursor:pointer">📷 Ta bilde / velg fil<input type="file" id="rxFile" accept=".pdf,.png,.jpg,.jpeg,.webp,.heic" capture="environment" class="hide" ${ro()}></label>` : '<span class="small muted">Krever innlogging</span>'}<span id="rxFileName" class="small muted"></span></div></div>
    <label class="f" style="grid-column:1/-1">Merknad (valgfritt)<input type="text" id="rxNote" placeholder="F.eks. skadet emballasje, sjåfør ventet ikke"></label>
    <div id="rxWarn" style="grid-column:1/-1"></div></div>`;
}
function bindRcvExtras(){
  let file = null;
  const fi = $('#rxFile'); if (fi) fi.onchange = async e => { $('#rxFileName').textContent = 'Laster opp …'; file = await uploadFile(e.target); $('#rxFileName').textContent = file ? '✓ ' + file.name : ''; };
  const tv = id => { const el = $(id); if (!el || !el.value.trim()) return null; const v = num(el.value.replace('−', '-')); return v == null ? NaN : v; };
  const warn = () => { const k = tv('#rxK'), f = tv('#rxF'); const w = [k != null && k > TEMP_MAX.kjol && `kjølevarer ${nf1.format(k)} °C (maks ${TEMP_MAX.kjol})`, f != null && f > TEMP_MAX.frys && `frysevarer ${nf1.format(f)} °C (maks ${TEMP_MAX.frys})`].filter(Boolean); const box = $('#rxWarn'); if (box) box.innerHTML = w.length ? `<div class="note bad small"><div><b>For varmt:</b> ${w.join(' og ')}. Vurder å avvise varene eller ta det opp med leverandøren, og skriv en merknad.</div></div>` : ''; return w.length > 0; };
  ['#rxK', '#rxF'].forEach(id => { const el = $(id); if (el) el.oninput = warn; });
  return () => {
    const k = tv('#rxK'), f = tv('#rxF');
    if (Number.isNaN(k) || Number.isNaN(f)){ toast('Temperaturen må være et tall, f.eks. 3,5 eller -20.'); return false; }
    const out = {};
    if (k != null || f != null) out.temp = {...(k != null ? {kjol: k} : {}), ...(f != null ? {frys: f} : {})};
    if (warn()) out.tempWarn = true;
    if (file) out.slipFile = {id: file.id, name: file.name};
    const note = ($('#rxNote') || {}).value?.trim(); if (note) out.rcvNote = note.slice(0, 500);
    return out;
  };
}
/** Mottak uten bestilling: velg leverandør, legg til varer og antall, lagres som mottatt med en gang. */
function noOrderReceiptModal(){
  const set = SET(); const sups = realSupCodes(set).sort((a,b) => supNm(a).localeCompare(supNm(b), 'nb'));
  if (!sups.length){ toast('Legg inn leverandører først.'); return; }
  let sup = sups[0]; const lines = [];
  modal(`<h3>Mottak uten bestilling</h3>
    <div class="grid g2"><label class="f">Leverandør<select id="noSup">${sups.map(c => `<option value="${esc(c)}" translate="no">${esc(supNm(c))}</option>`).join('')}</select></label><label class="f">Leveringsdato<input type="date" id="noDate" value="${C.today}" max="${C.today}"></label></div>
    <label class="f">Legg til vare<input type="search" id="noQ" placeholder="Søk vare eller varenummer hos leverandøren" autocomplete="off"></label>
    <div id="noHits" class="grid" style="gap:4px"></div>
    <div id="noLines"></div>
    <div id="noX"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="noOk" disabled>Registrer mottatt</button></div>`, m => {
    const items = () => C.items.filter(r => r.sup === sup && !r.discontinued);
    const fake = {lines: []};
    const drawX = () => { fake.lines = lines.map(l => ({id: l.id})); m.querySelector('#noX').innerHTML = lines.length ? rcvExtrasHtml(fake) : ''; ex = lines.length ? bindRcvExtras() : null; };
    let ex = null;
    const drawLines = () => {
      m.querySelector('#noLines').innerHTML = lines.length ? `<div class="tblwrap"><table><thead><tr><th>Vare</th><th>Antall</th><th>Utløpsdato</th><th></th></tr></thead><tbody>${lines.map((l, i) => { const r = C.items.find(x => x.id === l.id) || {}; return `<tr><td><div class="iname" translate="no">${esc(r.name)}</div><div class="isub">${esc(r.no||'')} · ${esc(r.unit||'')}</div></td><td><input type="text" inputmode="decimal" data-nq="${i}" value="${l.qty ? String(l.qty).replace('.', ',') : ''}" style="width:90px"></td><td><input type="date" class="exp" data-nexp="${i}" value="${esc(l.exp||'')}"></td><td><button class="btn sm" data-ndel="${i}" aria-label="Fjern">✕</button></td></tr>`; }).join('')}</tbody></table></div>` : '<div class="small muted">Søk opp varene som kom, og skriv inn antall.</div>';
      m.querySelectorAll('[data-nq]').forEach(inp => inp.onchange = () => { lines[+inp.dataset.nq].qty = Math.max(0, num(inp.value) || 0); check(); });
      m.querySelectorAll('[data-nexp]').forEach(inp => inp.onchange = () => { lines[+inp.dataset.nexp].exp = inp.value || undefined; });
      m.querySelectorAll('[data-ndel]').forEach(b => b.onclick = () => { lines.splice(+b.dataset.ndel, 1); drawLines(); drawX(); check(); });
    };
    const check = () => { m.querySelector('#noOk').disabled = !lines.some(l => l.qty > 0) || !S.canWrite; };
    const hits = () => { const t = SUP_SEARCH_NORM(m.querySelector('#noQ').value).split(/\s+/).filter(Boolean); const box = m.querySelector('#noHits');
      if (!t.length){ box.innerHTML = ''; return; }
      const res = items().filter(r => { const h = SUP_SEARCH_NORM(r.name + ' ' + r.no); return t.every(x => h.includes(x)); }).slice(0, 8);
      box.innerHTML = res.length ? res.map(r => `<button type="button" class="btn sm" style="justify-content:flex-start" data-nadd="${esc(r.id)}" translate="no">+ ${esc(r.name)} <span class="muted">· ${esc(r.no)} · ${esc(r.unit)}</span></button>`).join('') : '<div class="small muted">Ingen treff hos denne leverandøren. Nye varer legger du inn under Varer → «+ Ny vare».</div>';
      box.querySelectorAll('[data-nadd]').forEach(b => b.onclick = () => { if (!lines.some(l => l.id === b.dataset.nadd)) lines.push({id: b.dataset.nadd, qty: 0}); m.querySelector('#noQ').value = ''; box.innerHTML = ''; drawLines(); drawX(); check(); const inp = m.querySelector(`[data-nq="${lines.findIndex(l => l.id === b.dataset.nadd)}"]`); if (inp) inp.focus(); }); };
    m.querySelector('#noQ').oninput = hits;
    m.querySelector('#noSup').onchange = e => { sup = e.target.value; lines.length = 0; drawLines(); drawX(); check(); hits(); };
    drawLines(); check();
    m.querySelector('#noOk').onclick = async () => {
      const extra = ex ? ex() : {}; if (extra === false) return;
      const got = lines.filter(l => l.qty > 0).map(l => { const r = C.items.find(x => x.id === l.id) || {}; return {id: l.id, qty: l.qty, recv: l.qty, price: r.price || 0, ...(l.exp ? {exp: l.exp} : {})}; });
      const date = m.querySelector('#noDate').value || C.today;
      await store.put('orders', uid(), {sup, orderDate: date, deliveryDate: date, status: 'mottatt', noOrder: true, lines: got, total: got.reduce((a, l) => a + l.qty * l.price, 0), ts: Date.now(), receivedTs: Date.now(), ...extra});
      closeModal(); toast('Mottaket er registrert. Lageret er oppdatert.'); render();
    };
  });
}
function vMottak(){
  const set = SET(); const items = Object.fromEntries(C.items.map(r => [r.id, r]));
  const open = S.orders.filter(o => o.status === 'bestilt').sort((a,b) => a.deliveryDate < b.deliveryDate ? -1 : 1);
  const hist = S.orders.filter(o => o.status !== 'bestilt').sort((a,b) => (b.deliveryDate||'') < (a.deliveryDate||'') ? -1 : 1).slice(0,25);
  let h = `<div><h3>Varemottak</h3><div class="muted">Sjekk varene mot bestillingen, juster antall ved avvik og trykk «Registrer mottatt».</div></div>` + roNote();
  h += `<div class="row"><button class="btn" id="rcvNoOrder" ${ro()}>+ Mottak uten bestilling</button><span class="small muted">For leveranser som ikke ble bestilt i Restoq, f.eks. telefonbestillinger eller varer fra en annen butikk.</span></div>`;
  if (!open.length) h += `<div class="card empty">Ingen åpne bestillinger. Bestillinger du lagrer under «Bestill» dukker opp her.</div>`;
  open.forEach(o => {
    const late = o.deliveryDate < C.today, isOpen = openOrderId === o.id;
    h += `<div class="card" style="${late?'border-left:5px solid var(--amber)':''}"><div class="row between"><div><h3>${esc(set.suppliers[o.sup]?.name || o.sup)}</h3><div class="small muted">Bestilt ${fmtDL(o.orderDate)}${o.sentVia === 'epost' ? ` · <span>sendt på e-post til</span> <span translate="no">${esc(o.sentTo || '')}</span>` : o.sentVia === 'nettbutikk' ? ' · <span>via nettbutikk</span>' : o.sentVia === 'telefon' ? ' · <span>på telefon</span>' : ''} · forventet ${fmtDL(o.deliveryDate)}${late?' · <b style="color:var(--amber)">forsinket / ikke registrert</b>':''} · ${o.lines.length} varer · ${kr(o.total)}</div></div>
      <button class="btn ${isOpen?'':'primary'}" data-open="${o.id}">${isOpen?'Lukk':'Ta imot varer'}</button></div>`;
    if (isOpen){
      h += `<div class="tblwrap" style="margin-top:12px"><table><thead><tr><th>Vare</th><th class="n">Bestilt</th><th>Mottatt</th><th>Tidligste utløpsdato</th></tr></thead><tbody>${o.lines.map((l,i) => { const it = items[l.id] || {name:l.id, unit:''}; const rv = l.recv != null ? l.recv : l.qty; return `<tr><td><div class="iname">${esc(it.name)}</div><div class="isub">Varenr ${esc(it.no||'')} · ${esc(it.unit)}</div></td><td class="n">${q(l.qty)}</td><td><div class="stepper"><button data-rs="-1" data-i="${i}" ${ro()}>−</button><input id="rv-${o.id}-${i}" inputmode="decimal" data-rv="${i}" value="${nf1.format(rv).replace(/\s/g,'')}" style="${rv!==l.qty?'color:var(--amber)':''}" ${ro()}><button data-rs="1" data-i="${i}" ${ro()}>+</button></div></td><td><input type="date" class="exp" data-rexp="${i}" value="${esc(l.exp||'')}" min="${C.today}" aria-label="Tidligste utløpsdato" ${ro()}></td></tr>`; }).join('')}</tbody></table></div>
      ${rcvExtrasHtml(o)}
      <div class="row" style="margin-top:12px"><label class="f" style="max-width:220px">Faktisk leveringsdato<input type="date" id="rcvDate" value="${C.today}"></label><label class="row small" style="gap:8px;max-width:340px"><input type="checkbox" id="rcvPart" ${ro()}> <span>Dellevering – resten kommer senere og står som åpen bestilling</span></label><div style="flex:1"></div><button class="btn danger" id="ordCancel" ${ro()}>Kanseller bestilling</button><button class="btn primary lg" id="ordRecv" ${ro()}>Registrer mottatt</button></div>`;
    }
    h += `</div>`;
  });
  h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Historikk</h3></div>${hist.length ? `<table><thead><tr><th>Levert</th><th>Leverandør</th><th class="n">Varer</th><th class="n">Verdi</th><th>Status</th><th></th></tr></thead><tbody>${hist.map(o => `<tr><td>${fmtDL(o.deliveryDate)}</td><td translate="no">${esc(supNm(o.sup))}</td><td class="n">${o.lines.length}</td><td class="n">${kr(o.total)}</td><td>${o.status==='mottatt'?'<span class="pill p-ok">Mottatt</span>':'<span class="pill p-behov">Kansellert</span>'}${o.noOrder ? ' <span class="pill p-behov">Uten bestilling</span>' : ''}${o.partOf ? ' <span class="pill p-tell">Dellevering</span>' : ''}${o.tempWarn ? ' <span class="pill p-bestill" title="Temperatur over grensen ved mottak">Temp.</span>' : ''}${o.temp && (o.temp.kjol != null || o.temp.frys != null) ? `<div class="isub">${o.temp.kjol != null ? 'kjøl ' + nf1.format(o.temp.kjol) + ' °C' : ''}${o.temp.kjol != null && o.temp.frys != null ? ' · ' : ''}${o.temp.frys != null ? 'frys ' + nf1.format(o.temp.frys) + ' °C' : ''}</div>` : ''}${o.rcvNote ? `<div class="isub">${esc(o.rcvNote)}</div>` : ''}${o.slipFile ? `<div class="isub"><a href="/api/files/${encodeURIComponent(o.slipFile.id)}" target="_blank" rel="noopener">📄 Pakkseddel</a></div>` : ''}</td><td class="n"><button class="btn sm" data-undo="${o.id}" ${ro()}>Angre</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Ingen mottak registrert ennå.</div>'}</div>`;
  $('#view').innerHTML = h;
  document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { openOrderId = openOrderId === b.dataset.open ? null : b.dataset.open; render(); });
  const rno = $('#rcvNoOrder'); if (rno) rno.onclick = () => noOrderReceiptModal();
  const o = open.find(x => x.id === openOrderId);
  if (o){
    const work = JSON.parse(JSON.stringify(o));
    const setRv = (i, v) => { work.lines[i].recv = Math.max(0, Math.round(v*100)/100); const el = document.getElementById(`rv-${o.id}-${i}`); el.value = nf1.format(work.lines[i].recv).replace(/\s/g,''); el.style.color = work.lines[i].recv !== work.lines[i].qty ? 'var(--amber)' : ''; };
    document.querySelectorAll('[data-rs]').forEach(b => b.onclick = () => { const i = +b.dataset.i; const l = work.lines[i]; const step = (C.items.find(r=>r.id===l.id)||{}).pack || 1; setRv(i, (l.recv != null ? l.recv : l.qty) + step*Number(b.dataset.rs)); });
    document.querySelectorAll('[data-rv]').forEach(inp => inp.onchange = () => setRv(+inp.dataset.rv, num(inp.value) || 0));
    document.querySelectorAll('[data-rexp]').forEach(inp => inp.onchange = () => { work.lines[+inp.dataset.rexp].exp = inp.value || undefined; });
    const ex = bindRcvExtras(o.id);
    $('#ordRecv').onclick = async () => {
      const extra = ex(); if (extra === false) return;
      work.lines.forEach(l => { if (l.recv == null) l.recv = l.qty; if (!l.exp) delete l.exp; });
      const date = $('#rcvDate').value || C.today; const id = work.id; delete work.id;
      const part = $('#rcvPart').checked && work.lines.some(l => l.recv < l.qty - 1e-6);
      if (part){
        // Dellevering: det som kom, blir et eget mottak. Resten står igjen som åpen bestilling.
        const got = work.lines.filter(l => l.recv > 0).map(l => ({...l, qty: l.recv}));
        const rest = work.lines.filter(l => l.qty - l.recv > 1e-6).map(l => { const {recv, exp, ...x} = l; return {...x, qty: Math.round((l.qty - l.recv) * 100) / 100}; });
        if (!got.length){ toast('Ingen varer er registrert som mottatt.'); work.id = id; return; }
        await store.put('orders', uid(), {...work, ...extra, lines: got, status: 'mottatt', deliveryDate: date, receivedTs: Date.now(), partOf: id, total: got.reduce((a, l) => a + l.qty * (l.price || 0), 0)});
        await store.put('orders', id, {...o, id: undefined, lines: rest, total: rest.reduce((a, l) => a + l.qty * (l.price || 0), 0), partial: (o.partial || 0) + 1});
        openOrderId = null; toast(`Dellevering registrert. ${rest.length} ${rest.length === 1 ? 'vare står' : 'varer står'} fortsatt som åpen bestilling.`); return;
      }
      work.status = 'mottatt'; work.deliveryDate = date; work.receivedTs = Date.now(); Object.assign(work, extra);
      await store.put('orders', id, work); openOrderId = null; toast(extra.tempWarn ? 'Varemottak registrert – temperaturen var over grensen, og det er notert.' : 'Varemottak registrert. Lageret er oppdatert.');
    };
    $('#ordCancel').onclick = () => confirmBox('Kansellere bestillingen?', 'Varene fjernes fra åpne ordre og kommer tilbake som forslag.', 'Kanseller', async () => { const id = work.id; delete work.id; work.status = 'kansellert'; await store.put('orders', id, work); openOrderId = null; });
  }
  document.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => confirmBox('Angre?', 'Bestillingen blir åpen igjen, og mottatte varer trekkes ut av lageret til den registreres på nytt.', 'Angre', async () => {
    const x = JSON.parse(JSON.stringify(S.orders.find(o => o.id === b.dataset.undo))); const id = x.id; delete x.id;
    const parent = x.partOf ? S.orders.find(o => o.id === x.partOf && o.status === 'bestilt') : null;
    if (x.noOrder){ await store.del('orders', id); return; } // mottak uten bestilling: fjernes
    if (parent){ // dellevering: legg antallene tilbake i den åpne bestillingen
      const p = JSON.parse(JSON.stringify(parent)); const pid = p.id; delete p.id;
      x.lines.forEach(l => { const m = p.lines.find(y => y.id === l.id); if (m) m.qty = Math.round((m.qty + l.qty) * 100) / 100; else p.lines.push({id: l.id, qty: l.qty, price: l.price}); });
      p.total = p.lines.reduce((a, l) => a + l.qty * (l.price || 0), 0);
      await store.put('orders', pid, p); await store.del('orders', id); return;
    }
    x.status = 'bestilt'; ['temp','tempWarn','slipFile','rcvNote'].forEach(k => delete x[k]); await store.put('orders', id, x); }));
}

/* ================= VARETELLING ================= */
let countSaveTimer = null, countWork = null, countSaving = false, countDirty = false;
/** Ta en vare ut av sortimentet (eller inn igjen). Varen slettes ikke: historikk, fakturaer og P/L beholdes. */
async function setSortiment(id, out){
  if (MODE_API){
    const r = await api('POST', '/api/items/sortiment', {id, out});
    S.itemcfg = r.items; lastLocalWrite = Date.now();
  } else {
    const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {}; const o = cfg.ov[id] || {};
    if (out){ if (!o.discontinued) o.activeBefore = o.active === undefined ? null : o.active; o.discontinued = true; o.discontinuedAt = new Date().toISOString(); o.active = false; }
    else { if ('activeBefore' in o){ if (o.activeBefore === null) delete o.active; else o.active = o.activeBefore; } delete o.discontinued; delete o.discontinuedAt; delete o.discontinuedBy; delete o.activeBefore; }
    cfg.ov[id] = o; await saveItemCfg(cfg);
  }
  ALT_CACHE = null;
}
function confirmOut(it, after){
  confirmBox('Ta varen ut av sortimentet?', 'Varen vises ikke lenger i varetellingen eller i bestillingsforslag. Tidligere tellinger, fakturaer og P/L beholdes. Varen kan tas inn igjen senere.', 'Ta ut av sortiment', async () => {
    try { await setSortiment(it.id, true); if (after) after(); toast('Varen er tatt ut av sortimentet.'); render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); }
  });
}
/* ---- Tidtaking på varetelling: elapsedMs (lagret tid) + runStart (når tiden går). Pause stopper klokka. ---- */
const countElapsed = c => !c ? 0 : (c.elapsedMs || 0) + (c.runStart ? Math.max(0, Date.now() - c.runStart) : 0);
const fmtClock = ms => { const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60; return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`; };
const fmtDur = ms => { const m = Math.round(ms / 60000); if (m < 1) return 'under 1 min'; const h = Math.floor(m / 60); return h ? `${h} t ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
let countTick = null;
function startCountTick(){
  clearInterval(countTick);
  countTick = setInterval(() => { const el = document.getElementById('cTimer'); if (!el || !countWork){ clearInterval(countTick); countTick = null; return; } el.textContent = fmtClock(countElapsed(countWork)); }, 1000);
}
/** Last ned telleliste som CSV, Excel eller PDF (utskrift). work: pågående/pauset telling – da kan det som er talt, tas med. */
function countSheetModal(items, work){
  const L = (work && work.lines) || {};
  const nCounted = items.filter(i => L[i.id] && L[i.id].q != null && L[i.id].q !== '').length;
  modal(`<h3>Last ned telleliste</h3>
    <div class="f"><span>Format</span><div class="chips" id="csFmt"><button type="button" class="chip on" data-fmt="xlsx">Excel</button><button type="button" class="chip" data-fmt="pdf">PDF</button><button type="button" class="chip" data-fmt="csv">CSV</button></div><span class="small muted" id="csHint" style="font-weight:400"></span></div>
    <label class="f">Lager<select id="csStore"><option value="">Alle lager</option>${STORES.map(s => `<option value="${s}">${s}</option>`).join('')}</select></label>
    ${work ? `<div class="grid" style="gap:6px"><label class="row small" style="gap:8px"><input type="checkbox" id="csFill" ${nCounted ? 'checked' : ''}> <span>Ta med antall som allerede er talt (${nCounted})</span></label><label class="row small" style="gap:8px"><input type="checkbox" id="csOpen"> <span>Bare varer som ikke er talt ennå</span></label></div>` : ''}
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="csGo">Last ned</button></div>`, m => {
    let fmt = 'xlsx';
    const hints = {xlsx: 'Excel-ark med egne kolonner for antall og utløpsdato. Kan skrives ut eller fylles ut og importeres igjen.', pdf: 'Åpner utskrift. Velg «Lagre som PDF» eller skriv ut direkte.', csv: 'Enkel tekstfil som kan åpnes i Excel, Numbers eller Google Regneark.'};
    const hint = () => { m.querySelector('#csHint').textContent = hints[fmt]; };
    hint();
    m.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { fmt = b.dataset.fmt; m.querySelectorAll('[data-fmt]').forEach(x => x.classList.toggle('on', x === b)); hint(); });
    m.querySelector('#csGo').onclick = async () => {
      const st = m.querySelector('#csStore').value; const fill = !!m.querySelector('#csFill')?.checked; const onlyOpen = !!m.querySelector('#csOpen')?.checked;
      const isC = i => L[i.id] && L[i.id].q != null && L[i.id].q !== '';
      const list = items.filter(i => (!st || i.stor === st) && (!onlyOpen || !isC(i))).sort((a,b) => STORES.indexOf(a.stor)-STORES.indexOf(b.stor) || (a.cat||'').localeCompare(b.cat||'','nb') || a.name.localeCompare(b.name,'nb'));
      if (!list.length){ toast('Ingen varer å ta med.'); return; }
      const head = ['Lager','Kategori','Leverandør','Varenr','Vare','Enhet','Antall','Tidligste utløpsdato'];
      const rows = list.map(i => [i.stor || '', i.cat || '', supNm(i.sup), i.no || '', i.name, i.unit || '', fill && isC(i) ? Number(L[i.id].q) : '', fill && L[i.id]?.exp ? L[i.id].exp : '']);
      const d = (work && work.date) || C.today;
      const base = `telleliste-${d}${st ? '-' + st.toLowerCase() : ''}`;
      const title = `Telleliste ${fmtDL(d)}${st ? ' · ' + st : ''}`;
      if (fmt === 'csv'){ download(base + '.csv', csv([head, ...rows])); closeModal(); return; }
      if (fmt === 'pdf'){ printCountSheet(title, head, rows); closeModal(); return; }
      if (!MODE_API){ download(base + '.csv', csv([head, ...rows])); toast('Excel krever innlogging på restoq.no. Lastet ned som CSV.'); closeModal(); return; }
      const go = m.querySelector('#csGo'); go.disabled = true; go.textContent = 'Lager Excel-fil …';
      try {
        const res = await fetch('/api/telleliste/xlsx', {method: 'POST', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin', body: JSON.stringify({title, head, rows})});
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Kunne ikke lage Excel-filen.');
        const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = base + '.xlsx'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        closeModal();
      } catch(e){ go.disabled = false; go.textContent = 'Last ned'; toast(e.message || 'Kunne ikke lage Excel-filen.'); }
    };
  });
}
/** Velg format (Excel, PDF, CSV) for en ferdig tabell og last ned. foot: [[etikett, verdi]] under tabellen. */
function exportTableModal({heading, title, base, head, rows, foot, sub}){
  modal(`<h3>${esc(heading)}</h3>
    <div class="f"><span>Format</span><div class="chips"><button type="button" class="chip on" data-fmt="xlsx">Excel</button><button type="button" class="chip" data-fmt="pdf">PDF</button><button type="button" class="chip" data-fmt="csv">CSV</button></div></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="etGo">Last ned</button></div>`, m => {
    let fmt = 'xlsx';
    m.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { fmt = b.dataset.fmt; m.querySelectorAll('[data-fmt]').forEach(x => x.classList.toggle('on', x === b)); });
    m.querySelector('#etGo').onclick = async () => {
      const pad = r => [...r, ...Array(Math.max(0, head.length - r.length)).fill('')];
      const all = foot && foot.length ? [...rows, [], ...foot] : rows;
      if (fmt === 'csv'){ download(base + '.csv', csv([head, ...all])); closeModal(); return; }
      if (fmt === 'pdf'){ printCountSheet(title, head, rows, {writeFrom: -1, foot, sub}); closeModal(); return; }
      if (!MODE_API){ download(base + '.csv', csv([head, ...all])); toast('Excel krever innlogging på restoq.no. Lastet ned som CSV.'); closeModal(); return; }
      const go = m.querySelector('#etGo'); go.disabled = true; go.textContent = 'Lager Excel-fil …';
      try {
        const res = await fetch('/api/telleliste/xlsx', {method: 'POST', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin', body: JSON.stringify({title, head, rows: all.map(pad)})});
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Kunne ikke lage Excel-filen.');
        const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = base + '.xlsx'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        closeModal();
      } catch(e){ go.disabled = false; go.textContent = 'Last ned'; toast(e.message || 'Kunne ikke lage Excel-filen.'); }
    };
  });
}
/** Telleliste som utskrift/PDF: egen side i en usynlig ramme, med tomme felt å skrive i. */
function printCountSheet(title, head, rows, o = {}){
  const wf = o.writeFrom ?? 6;
  const e = v => String(v ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  let prev = null;
  const body = rows.map(r => { const g = r[0] !== prev ? `<tr class="g"><td colspan="${head.length}">${e(r[0] || 'Uten lager')}</td></tr>` : ''; prev = r[0]; return g + `<tr>${r.map((v, i) => `<td class="${wf >= 0 && i >= wf ? 'w' : ''}${typeof v === 'number' ? ' n' : ''}">${e(v)}</td>`).join('')}</tr>`; }).join('');
  const html = `<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8"><title>${e(title)}</title><style>
    @page{size:A4 landscape;margin:12mm} body{font:10pt/1.3 Arial,Helvetica,sans-serif;color:#000;margin:0}
    h1{font-size:15pt;margin:0 0 2mm} .sub{font-size:9pt;color:#555;margin-bottom:4mm}
    table{width:100%;border-collapse:collapse} th{background:#141A18;color:#fff;text-align:left;padding:2mm;font-size:9pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    td{padding:1.6mm 2mm;border-bottom:.2mm solid #ccc;vertical-align:top} td.w{border:.3mm solid #777;min-width:22mm;height:7mm}
    tr.g td{background:#eee;font-weight:bold;border:none;padding-top:3mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    thead{display:table-header-group} tr{page-break-inside:avoid}
    td.n{text-align:right;font-variant-numeric:tabular-nums} table.foot{width:auto;margin-top:6mm} table.foot td{border:none;padding:.8mm 4mm .8mm 0}
    .sign{margin-top:8mm;display:flex;gap:20mm;font-size:9pt} .sign div{border-top:.3mm solid #000;padding-top:1mm;width:70mm}
  </style></head><body><h1>${e(title)}</h1><div class="sub">${e(o.sub || rows.length + ' varer · Tell i enheten som står på varen. Skriv 0 hvis varen er tom.')}</div>
    <table><thead><tr>${head.map(h => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
    ${o.foot ? `<table class="foot">${o.foot.map(r => `<tr><td>${e(r[0])}</td><td>${e(r[1])}</td></tr>`).join('')}</table>` : '<div class="sign"><div>Talt av</div><div>Dato og signatur</div></div>'}</body></html>`;
  const fr = document.createElement('iframe'); fr.setAttribute('aria-hidden', 'true'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(fr);
  const doc = fr.contentWindow.document; doc.open(); doc.write(html); doc.close();
  setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch(_){} setTimeout(() => fr.remove(), 60000); }, 300);
}
function vTelling(){
  const allItems = getItems();
  const out = allItems.filter(i => i.discontinued);
  const items = allItems.filter(i => !i.discontinued);
  const draft = S.counts.find(c => c.status === 'pågår');
  const paused = draft ? null : S.counts.find(c => c.status === 'pause');
  const done = S.counts.filter(c => c.status === 'fullført').sort((a,b) => a.date < b.date ? 1 : -1);
  let h = `<div><h2>Varetelling</h2><div class="muted">Tell én gang i måneden, siste dag etter stenging. Gå hylle for hylle: kjøl, frys, tørrvare.</div></div>` + roNote();
  if (!draft && paused){
    countWork = null;
    const nP = items.filter(i => paused.lines && paused.lines[i.id] && paused.lines[i.id].q != null && paused.lines[i.id].q !== '').length;
    h += `<div class="card grid" style="gap:10px;border-color:var(--amber)"><div class="row between"><div><h3>Telling ${fmtDL(paused.date)} er satt på pause</h3><div class="small muted"><b>${nP}</b> <span>av</span> ${items.length} <span>varer er talt. Alt er lagret. Fortsett der du slapp, eller avbryt tellingen.</span> · <span>Tid brukt:</span> <b>${fmtDur(countElapsed(paused))}</b> <span>(klokka står stille)</span>${paused.pausedBy ? ' · <span>satt på pause av</span> <span translate="no">' + esc(paused.pausedBy) + '</span>' : ''}</div></div>
      <div class="row"><button class="btn danger" id="cAbort" ${ro()}>Avbryt telling</button><button class="btn primary lg" id="cResume" ${ro()}>Fortsett telling</button></div></div>
      <div class="progress"><span style="width:${items.length ? nP/items.length*100 : 0}%"></span></div></div>
      <div class="row"><button class="btn" id="cSheet">Last ned telleliste</button><span class="small muted">CSV, Excel eller PDF – sortert kjøl → frys → tørr, med kolonner å skrive i.</span></div>`;
  } else if (!draft){
    countWork = null;
    h += `<div class="card grid g2" style="align-items:end"><div><h3>Start ny telling</h3><div class="small muted">${done[0] ? 'Forrige telling: '+fmtDL(done[0].date) : 'Dette blir første telling. Faktisk forbruk beregnes fra og med andre telling.'}</div></div>
      <div class="row" style="flex-wrap:nowrap"><label class="f" style="flex:1">Tellingsdato<input type="date" id="cDate" value="${C.today}"></label><button class="btn primary lg" id="cStart" ${ro()}>Start telling</button></div></div>
      <div class="row"><button class="btn" id="cSheet">Last ned telleliste</button><span class="small muted">CSV, Excel eller PDF – sortert kjøl → frys → tørr, med kolonner å skrive i.</span></div>
      <div class="row"><button class="btn" id="cImport" ${ro()}>Importer beholdning fra Excel/CSV</button><span class="small muted">Lagerbeholdning fra et annet system eller en utfylt telleliste (.xlsx, .ods eller .csv). Du ser over før noe lagres.</span></div>`;
  } else {
    if (!countWork || countWork.id !== draft.id || (!countDirty && !countSaving)) countWork = JSON.parse(JSON.stringify(draft));
    if (!countWork.runStart && S.canWrite !== false){ countWork.runStart = Date.now(); setTimeout(queueCountSave, 0); } // eldre tellinger uten tidtaking: klokka starter nå
    const L = countWork.lines || (countWork.lines = {});
    const prevC = done[0];
    const isCounted = i => L[i.id] && L[i.id].q != null && L[i.id].q !== '';
    const nDone = items.filter(isCounted).length;
    const byStore = s => items.filter(i => i.stor === s);
    const sq = UI.cSearch.trim().toLowerCase();
    let list = sq ? items.filter(i => (i.name+' '+i.no).toLowerCase().includes(sq)) : (UI.cStore === 'Alle' ? items : byStore(UI.cStore));
    if (UI.cOnlyOpen) list = list.filter(i => !isCounted(i));
    list = [...list].sort((a,b) => STORES.indexOf(a.stor)-STORES.indexOf(b.stor) || a.cat.localeCompare(b.cat,'nb') || a.name.localeCompare(b.name,'nb'));
    const val = items.reduce((s,i) => s + (isCounted(i) ? L[i.id].q * (i.price||0) : 0), 0);
    const tq = i => C.theo(i.id, countWork.date);
    const theoCounted = items.reduce((s,i) => s + (isCounted(i) && tq(i) != null ? tq(i) * (i.price||0) : 0), 0);
    const hasTheo = items.some(i => tq(i) != null);
    const theoAny = items.some(i => isCounted(i) && tq(i) != null);
    const diffV = val - theoCounted;
    h += `<div class="card"><div class="row between"><div><h3>Telling ${fmtDL(countWork.date)}</h3><div class="small muted">Lagres automatisk mens du teller · ${countSaving ? 'lagrer …' : countDirty ? 'endringer venter' : 'alt er lagret'}</div></div>
      <div class="ctimer" title="Tid brukt på tellingen. Stopper når tellingen settes på pause."><span class="small muted">Tid</span> <b id="cTimer" class="num">${fmtClock(countElapsed(countWork))}</b></div>
      <div class="row"><span class="num"><b>${nDone}</b> av ${items.length} talt · ${kr(val)}</span><button class="btn sm ${UI.cClean ? 'primary' : ''}" id="cClean" ${ro()} title="Ta varer som ikke lenger føres, ut av sortimentet">${UI.cClean ? 'Ferdig med å rydde' : 'Rydd i sortimentet'}</button><button class="btn sm" id="cImport" ${ro()}>Importer fra Excel/CSV</button><button class="btn sm" id="cSheet">Last ned telleliste</button><button class="btn sm" id="cPause" ${ro()} title="Lagrer det som er talt, så du kan fortsette senere">Sett på pause</button><button class="btn danger sm" id="cDiscard" ${ro()}>Avbryt telling</button></div></div>
      <div class="progress" style="margin-top:10px"><span style="width:${nDone/items.length*100}%"></span></div>
      ${hasTheo ? `<div class="grid g3 cvals" style="margin-top:12px"><div><div class="small muted">Teoretisk verdi (talte varer)</div><div class="num big2">${theoAny ? kr(theoCounted) : '–'}</div></div><div><div class="small muted">Faktisk verdi (talt)</div><div class="num big2">${kr(val)}</div></div><div><div class="small muted">Avvik</div><div class="num big2 ${theoAny && diffV < -0.5 ? 'neg' : theoAny && diffV > 0.5 ? 'pos' : ''}">${theoAny ? `${diffV > 0 ? '+' : ''}${kr(diffV)}${theoCounted ? ` <span class="small">(${diffV > 0 ? '+' : ''}${nf1.format(diffV / theoCounted * 100)} %)</span>` : ''}` : '–'}</div></div></div>` : '<div class="small muted" style="margin-top:8px">Teoretisk verdi vises fra og med andre telling.</div>'}</div>`;
    h += `<div class="row between"><div class="chips">${[...STORES,'Alle'].map(s => { const arr = s==='Alle'?items:byStore(s); const d = arr.filter(isCounted).length; return `<button class="chip ${UI.cStore===s&&!sq?'on':''}" data-cs="${s}">${s} <span class="num muted">${d}/${arr.length}</span></button>`; }).join('')}
      <button class="chip ${UI.cOnlyOpen?'on':''}" id="cOpen">Bare utalte</button></div><div style="min-width:220px;flex:1;max-width:340px"><input type="search" id="cSearch" placeholder="Søk vare" value="${esc(UI.cSearch)}"></div></div>`;
    if (UI.cClean) h += `<div class="note warn"><div><b>Rydd i sortimentet.</b> <span>Trykk «Ut av sortiment» på varer dere ikke lenger har på lager og ikke skal bestille igjen. Varen forsvinner fra tellingen og bestillingsforslagene, men tidligere tellinger, fakturaer og P/L beholdes.</span></div></div>`;
    h += `<div class="card flush">` + (list.length ? list.map(i => { const l = L[i.id] || {}; const pv = prevC && prevC.lines && prevC.lines[i.id] ? prevC.lines[i.id].q : null; return `<div class="countrow ${isCounted(i)?'done':''}" id="row-${esc(i.id)}">
        <div><div class="iname">${esc(i.name)}</div><div class="isub">${esc(i.stor)} · ${esc(i.cat)} · ${esc(supNm(i.sup))} · ${esc(i.no)} · telles i <b>${esc(i.unit)}</b>${pv!=null?' · forrige: '+q(pv):''}${tq(i)!=null?` · teoretisk: <b>${q(Math.round(tq(i)*10)/10)}</b>${isCounted(i) ? (d => Math.abs(d) >= 0.05 ? ` <span class="${d < 0 ? 'neg' : 'pos'}">(${d > 0 ? '+' : ''}${q(Math.round(d*10)/10)})</span>` : ' ✓')(L[i.id].q - tq(i)) : ''}`:''}</div></div>
        <div class="row" style="gap:6px;flex-wrap:nowrap"><div class="stepper"><button data-cstep="-1" data-id="${esc(i.id)}" ${ro()}>−</button><input id="c-${esc(i.id)}" inputmode="decimal" data-cq="${esc(i.id)}" value="${l.q!=null&&l.q!==''?String(l.q).replace('.',','):''}" placeholder="–" ${ro()}><button data-cstep="1" data-id="${esc(i.id)}" ${ro()}>+</button></div><button class="btn sm" data-zero="${esc(i.id)}" title="Tom hylle" ${ro()}>Tom</button>${UI.cClean ? `<button class="btn sm danger" data-cout="${esc(i.id)}" title="Varen føres ikke lenger" ${ro()}>Ut av sortiment</button>` : ''}</div>
        <div class="expwrap"><input type="date" class="exp" id="e-${esc(i.id)}" data-ce="${esc(i.id)}" value="${l.exp||''}" title="Tidligste utløpsdato" aria-label="Tidligste utløpsdato" ${ro()}></div></div>`; }).join('') : `<div class="empty">${UI.cOnlyOpen ? 'Alt er talt her. 🎉' : 'Ingen varer.'}</div>`) + `</div>`;
    if (UI.cClean && out.length) h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Ute av sortiment (${out.length})</h3><div class="small muted">Telles ikke og får ikke bestillingsforslag. Ta inn igjen hvis varen skal føres på nytt.</div></div><table><tbody>${out.map(i => `<tr><td><div class="iname">${esc(i.name)}</div><div class="isub">${esc(i.stor)} · ${esc(supNm(i.sup))} · ${esc(i.no)}${i.discontinuedAt ? ' · tatt ut ' + fmtDL(String(i.discontinuedAt).slice(0,10)) : ''}${i.discontinuedBy ? ' <span translate="no">(' + esc(i.discontinuedBy) + ')</span>' : ''}</div></td><td class="n"><button class="btn sm" data-cin="${esc(i.id)}" ${ro()}>Ta inn igjen</button></td></tr>`).join('')}</tbody></table></div>`;
    h += `<div class="note info small">Tell i enheten som står på varen. Skriv <b>0</b> eller trykk «Tom» hvis varen hører til lageret men er tom. La feltet stå tomt hvis varen ikke føres. Datofeltet er <b>tidligste utløpsdato</b> (eldste pakning) – den gir varsel om svinnrisiko.</div>`;
    h += `<div class="sticky-foot"><div class="footbar"><div class="num"><b>${nDone}</b> av ${items.length} varer talt</div><div style="flex:1"></div><button class="btn primary lg" id="cFinish" ${ro()}>Fullfør telling</button></div></div>`;
  }
  if (done.length){
    h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Tidligere tellinger</h3></div><table><thead><tr><th>Dato</th><th class="n">Varer talt</th><th class="n">Teoretisk verdi</th><th class="n">Faktisk verdi</th><th class="n">Avvik</th><th class="n">Tid</th><th>Signert av</th><th></th></tr></thead><tbody>${done.map((c,ix) => { const its = getItems(); const n = its.filter(i => c.lines[i.id] && c.lines[i.id].q != null && c.lines[i.id].q !== '').length; const v = its.reduce((s,i) => s + (c.lines[i.id] && c.lines[i.id].q ? c.lines[i.id].q*(i.price||0) : 0), 0); return `<tr><td>${fmtDL(c.date)}</td><td class="n">${n}</td><td class="n">${c.signed && c.signed.theoValue != null ? kr(c.signed.theoValue) : '–'}</td><td class="n">${kr(c.signed && c.signed.actualValue != null ? c.signed.actualValue : v)}</td><td class="n">${c.signed && c.signed.theoValue != null ? `<span class="${c.signed.diff < -0.5 ? 'neg' : c.signed.diff > 0.5 ? 'pos' : ''}">${c.signed.diff > 0 ? '+' : ''}${kr(c.signed.diff)}</span>` : '–'}</td><td class="n small">${c.elapsedMs ? fmtDur(c.elapsedMs) : '–'}</td><td class="small">${c.signed ? `<button class="linkbtn" data-csig="${esc(c.id)}"><span translate="no">${esc(c.signed.name)}</span> · ${fmtD(c.signed.at.slice(0,10))}</button>` : '<span class="muted">Ikke signert</span>'}</td><td class="n">${ix===0&&!draft?`<button class="btn sm" data-reopen="${c.id}" ${roM()} title="Bare administrator kan endre en fullført telling">Åpne for retting</button>`:''}<button class="btn sm" data-cdl="${c.id}">Last ned</button></td></tr>`; }).join('')}</tbody></table></div>`;
  }
  $('#view').innerHTML = h;
  const sheetBtn = $('#cSheet'); if (sheetBtn) sheetBtn.onclick = () => { if (draft) flushCount(); countSheetModal(items, draft ? countWork : paused); };
  const cr = $('#cResume'); if (cr) cr.onclick = async () => { const {pausedAt, pausedBy, ...rest} = paused; await store.put('counts', paused.id, {...rest, status: 'pågår', runStart: Date.now()}); toast('Tellingen fortsetter der du slapp.'); render(); };
  const ca = $('#cAbort'); if (ca) ca.onclick = () => confirmBox('Avbryte tellingen?', 'Alt som er talt i denne tellingen slettes. Tidligere tellinger påvirkes ikke.', 'Avbryt telling', async () => { await store.del('counts', paused.id); toast('Tellingen er avbrutt.'); render(); });
  const st = $('#cStart'); if (st) st.onclick = async () => { const d = $('#cDate').value || C.today; const id = uid(); await store.put('counts', id, {date:d, status:'pågår', lines:{}, ts:Date.now(), runStart: Date.now(), elapsedMs: 0}); toast('Tellingen er startet. Begynn med kjøl.'); };
  document.querySelectorAll('[data-reopen]').forEach(b => b.onclick = () => confirmBox('Åpne siste telling for retting?', 'Tellingen blir «pågår» igjen til du fullfører og signerer den på nytt. Signaturen fjernes. Beregningene bruker forrige telling så lenge.', 'Åpne', async () => { const c = JSON.parse(JSON.stringify(S.counts.find(x => x.id === b.dataset.reopen))); const id = c.id; delete c.id; c.status = 'pågår'; delete c.signed; c.runStart = Date.now(); await store.put('counts', id, c); }));
  document.querySelectorAll('[data-cdl]').forEach(b => b.onclick = () => { const c = S.counts.find(x => x.id === b.dataset.cdl); const sg = c.signed;
    const head = ['Lager','Leverandør','Varenr','Vare','Enhet','Teoretisk antall','Talt antall','Avvik antall','Utløpsdato','Pris','Teoretisk verdi','Faktisk verdi','Avvik verdi'];
    const rows = getItems().filter(i => c.lines[i.id]).sort((a,b) => STORES.indexOf(a.stor)-STORES.indexOf(b.stor) || a.name.localeCompare(b.name,'nb')).map(i => { const l = c.lines[i.id] || {}; const pr = l.p ?? i.price; const t = l.t; const has = l.q != null && l.q !== ''; return [i.stor || '', supNm(i.sup), i.no || '', i.name, i.unit || '', t ?? '', has ? Number(l.q) : '', t != null && has ? Math.round((l.q - t)*100)/100 : '', l.exp || '', pr ?? '', t != null ? Math.round(t*pr) : '', has ? Math.round(l.q*pr) : '', t != null && has ? Math.round((l.q - t)*pr) : '']; });
    const foot = (c.elapsedMs ? [['Tid brukt på tellingen', fmtDur(c.elapsedMs)]] : []).concat(sg ? [['Signert av', sg.name], ['Rolle', sg.role || ''], ['Innlogget bruker', sg.by || ''], ['Tidspunkt', sg.at], ['Teoretisk verdi', sg.theoValue ?? ''], ['Faktisk verdi', sg.actualValue], ['Avvik', sg.diff ?? '']] : [['Ikke signert', '']]);
    exportTableModal({heading: `Last ned telling ${fmtDL(c.date)}`, title: `Varetelling ${fmtDL(c.date)}`, base: `telling-${c.date}`, head, rows, foot, sub: `${rows.length} varer talt`});
  });
  document.querySelectorAll('[data-csig]').forEach(b => b.onclick = () => countSignatureModal(S.counts.find(x => x.id === b.dataset.csig)));
  const ci = $('#cImport'); if (ci) ci.onclick = () => { if (draft) flushCount(); countImportModal(draft); };
  if (!draft) return;
  startCountTick();
  const L = countWork.lines;
  const mark = id => { const row = document.getElementById('row-'+id); const v = L[id] && L[id].q != null && L[id].q !== ''; if (row) row.classList.toggle('done', v); };
  const setQ = (id, v) => { L[id] = L[id] || {}; L[id].q = v; if (v == null) delete L[id].q; const inp = document.getElementById('c-'+id); if (inp && document.activeElement !== inp) inp.value = v == null ? '' : String(v).replace('.',','); mark(id); queueCountSave(); };
  document.querySelectorAll('[data-cs]').forEach(b => b.onclick = () => { UI.cStore = b.dataset.cs; UI.cSearch = ''; flushCount(); render(); });
  $('#cOpen').onclick = () => { UI.cOnlyOpen = !UI.cOnlyOpen; flushCount(); render(); };
  $('#cSearch').oninput = e => { UI.cSearch = e.target.value; render(); };
  document.querySelectorAll('[data-cq]').forEach(inp => { inp.oninput = () => setQ(inp.dataset.cq, num(inp.value)); inp.onkeydown = e => { if (e.key === 'Enter'){ e.preventDefault(); const all = [...document.querySelectorAll('[data-cq]')]; const n = all[all.indexOf(inp)+1]; if (n){ n.focus(); n.select(); } } }; });
  document.querySelectorAll('[data-cstep]').forEach(b => b.onclick = () => { const id = b.dataset.id; const it = items.find(i => i.id === id); const step = it.pack > 0 && it.pack < 1 ? it.pack : 1; const cur = L[id] && L[id].q != null ? L[id].q : 0; const v = Math.max(0, Math.round((cur + step*Number(b.dataset.cstep))*100)/100); setQ(id, v); document.getElementById('c-'+id).value = String(v).replace('.',','); });
  document.querySelectorAll('[data-zero]').forEach(b => b.onclick = () => { setQ(b.dataset.zero, 0); document.getElementById('c-'+b.dataset.zero).value = '0'; });
  document.querySelectorAll('[data-ce]').forEach(inp => inp.onchange = () => { const id = inp.dataset.ce; L[id] = L[id] || {}; if (inp.value) L[id].exp = inp.value; else delete L[id].exp; queueCountSave(); });
  $('#cClean').onclick = () => { UI.cClean = !UI.cClean; flushCount(); render(); };
  document.querySelectorAll('[data-cout]').forEach(b => b.onclick = () => { const it = items.find(i => i.id === b.dataset.cout); if (!it) return; flushCount(); confirmOut(it, () => { if (L[it.id]){ delete L[it.id]; queueCountSave(); } }); });
  document.querySelectorAll('[data-cin]').forEach(b => b.onclick = async () => { try { await setSortiment(b.dataset.cin, false); toast('Varen er tatt inn i sortimentet igjen.'); render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } });
  $('#cPause').onclick = async () => { clearTimeout(countSaveTimer); const w = JSON.parse(JSON.stringify(countWork)); countDirty = false; countWork = null; const el = countElapsed(w); await store.put('counts', draft.id, {...w, status: 'pause', elapsedMs: el, runStart: null, pausedAt: Date.now(), pausedBy: S.me?.name || ''}); toast('Tellingen er satt på pause. Alt du har talt, er lagret.'); render(); };
  $('#cDiscard').onclick = () => confirmBox('Avbryte tellingen?', 'Alt du har talt i denne tellingen slettes. Tidligere tellinger påvirkes ikke.', 'Avbryt telling', async () => { clearTimeout(countSaveTimer); countDirty = false; await store.del('counts', draft.id); countWork = null; });
  $('#cFinish').onclick = () => finishCount(draft, done[0], items);
}
/* ---- Revisjon av leverandører og priser (AI) ---- */
/** Er det nok data til en meningsfull revisjon? */
function auditReady(){
  const sups = realSupCodes(SET()); const items = getItems().filter(i => !isNoSup(i.sup) && i.active !== false);
  const n = S.invoices.length + S.orders.filter(o => o.status !== 'kansellert').length;
  const miss = [];
  if (!sups.length) miss.push('leverandører');
  if (items.length < 10) miss.push('minst 10 varer med leverandør');
  if (n < 3) miss.push('minst 3 fakturaer eller bestillinger');
  return {ok: !miss.length, miss};
}
/** Pris per liter/kilo fra varenavnet (f.eks. «24X0,33L»), så ulike størrelser kan sammenlignes. */
function perUnitPrice(i){
  const c = contentOf(i.name); if (!c || !c.amt || !(i.price > 0)) return null;
  return {kr: Math.round(i.price / (c.amt / 1000) * 100) / 100, per: c.dim === 'ml' ? 'l' : 'kg'};
}
/** Sammendrag av kundens egne tall som Claude reviderer. Ingen persondata. */
function auditDataset(){
  const set = SET(); const today = C.today; const from = addDays(today, -120);
  const FEE_RE = /frakt|pant|gebyr|transport|leveringskost|sm[åa]ordre|tillegg|drivstoff|milj[øo]avgift/i;
  const byItem = Object.fromEntries(C.items.map(r => [r.id, r]));
  const r2 = v => v == null ? null : Math.round(v * 100) / 100;
  const suppliers = realSupCodes(set).map(code => {
    const sp = set.suppliers[code];
    const ords = S.orders.filter(o => o.sup === code && o.status !== 'kansellert' && (o.orderDate || o.deliveryDate || '') >= from);
    const invs = S.invoices.filter(i => i.supplier === code && (i.invoiceDate || '') >= from);
    let fees = 0; const feeLines = {};
    invs.forEach(i => (i.lines || []).forEach(l => { if (FEE_RE.test(l.description || '')){ const a = chargeAmount(l) || 0; fees += a; const k = String(l.description).slice(0, 50); feeLines[k] = (feeLines[k] || 0) + a; } }));
    const spend = invs.reduce((t, i) => t + (i.amountExVat ?? i.amount ?? 0), 0);
    const deliveries = new Set([...ords.filter(o => o.status === 'mottatt').map(o => o.deliveryDate), ...invs.map(i => i.invoiceDate)].filter(Boolean)).size;
    const its = getItems().filter(i => i.sup === code && i.active !== false);
    const stor = {}; its.forEach(i => { const k = i.stor || 'ukjent'; stor[k] = (stor[k] || 0) + 1; });
    return {code, name: sp.name, deliveryDays: sp.days || '', weekdays: (sp.wd || []).map(d => WDL[d]), orderIntervalDays: sp.interval ?? null, leadTimeDays: sp.lead ?? null, safetyDays: sp.safety ?? null, agreedFeesAndTerms: sp.fees || '', notes: sp.notes || '',
      last120Days: {orders: ords.length, invoices: invs.length, deliveryDays: deliveries, spendExVatKr: Math.round(spend), avgInvoiceKr: invs.length ? Math.round(spend / invs.length) : null, feesAndFreightKr: Math.round(fees), feeLines: Object.entries(feeLines).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([text, amount]) => ({text, amountKr: Math.round(amount)}))},
      activeItems: its.length, itemsByStorage: stor, estimatedWeeklyPurchaseKr: Math.round(its.reduce((t, i) => t + (byItem[i.id]?.usageWeek || 0) * (i.price || 0), 0))};
  });
  const items = getItems().filter(i => i.active !== false && !isNoSup(i.sup)).map(i => ({i, r: byItem[i.id] || {}, w: (byItem[i.id]?.usageWeek || 0) * (i.price || 0)}))
    .sort((a, b) => b.w - a.w || (b.i.price || 0) - (a.i.price || 0)).slice(0, 180)
    .map(({i, r, w}) => ({id: i.id, name: i.name, supplier: i.sup, itemNo: i.no || '', unit: i.unit || '', priceExVat: i.price || 0, pricePerUnit: perUnitPrice(i), storage: i.stor || '', category: [i.group, i.cat].filter(Boolean).join(' › '), shelfLifeDays: i.shelf || null, pack: i.pack || 1,
      usagePerWeek: r2(r.usageWeek || 0), usageSource: r.usageSource || '', weeklyCostKr: Math.round(w),
      priceHistory: (i.priceHist || []).filter(h => h.d).slice(-6).map(h => ({date: h.d, price: h.p})),
      sameItemAtOtherSuppliers: altsFor(i).filter(o => o.sup !== i.sup && !isNoSup(o.sup)).slice(0, 3).map(o => ({id: o.id, supplier: o.sup, name: o.name, unit: o.unit || '', priceExVat: o.price || 0, pricePerUnit: perUnitPrice(o)}))}));
  const wasteBySup = {}; const priceOf = Object.fromEntries(getItems().map(i => [i.id, i]));
  S.waste.filter(w => (w.date || '') >= from).forEach(w => { const it = priceOf[w.id || w.itemId]; if (!it) return; const v = (w.qty || 0) * (it.price || 0); wasteBySup[it.sup] = (wasteBySup[it.sup] || 0) + v; });
  return {period: {from, to: today}, currency: 'NOK, priser eks. mva', restaurant: {expectedFoodSalesPerWeekKr: Math.round(C.sales || 0)}, defaultOrderFrequencyDaysByStorage: Object.fromEntries(['Kjøl', 'Frys', 'Tørr', 'Romtemp.'].map(k => [k, freqFor(set, k)])),
    suppliers, items, writeOffsLast120DaysKrBySupplier: Object.fromEntries(Object.entries(wasteBySup).map(([k, v]) => [k, Math.round(v)])),
    notes: ['usagePerWeek er beregnet forbruk (fra telling, manuelt satt eller innkjøpshistorikk – se usageSource).', 'sameItemAtOtherSuppliers er funnet automatisk på navn/strekkode og kan være en annen størrelse – bruk pricePerUnit når den finnes.']};
}
function auditCardHtml(where){
  if (!MODE_API || !S.canManage) return '';
  const rd = auditReady(); const last = (S.audits || [])[0];
  if (where === 'oversikt' && (!rd.ok || !S.features?.readInvoice)) return '';
  const nDone = last ? Object.keys(last.done || {}).length : 0; const nF = last ? (last.report?.findings || []).length : 0;
  return `<div class="card grid has-qh" style="gap:8px" data-dtour="audit"><div class="row between"><h3>Revisjon av leverandører og priser${qi('Claude går gjennom deres egne innkjøpstall og foreslår hvor dere kan spare: leveringsrytme, priser, gebyrer, frakt og svinn.', 'Bygger på bestillinger, fakturaer, varemottak og avskrivninger de siste 120 dagene. Besparelsene er anslag.', true)}</h3>${last ? `<span class="small muted"><span>Sist kjørt</span> ${fmtDL(String(last.at).slice(0, 10))}</span>` : ''}</div>
    <div class="small muted">Claude går gjennom leverandørene, leveringsdagene, frakt og gebyrer, prisene og samme vare hos andre leverandører, og foreslår hvordan dere kan bestille smartere og billigere. Bygger bare på deres egne tall.</div>
    ${last ? `<div class="small"><b>${last.report?.savings ? `${kr(last.report.savings.monthlyLow)} – ${kr(last.report.savings.monthlyHigh)}` : ''}</b> <span class="muted">anslått besparelse per måned</span> · ${nDone} <span>av</span> ${nF} <span>tiltak gjort</span></div>` : ''}
    ${!rd.ok ? `<div class="note warn small"><div><span>Revisjonen trenger mer data:</span> ${rd.miss.map(esc).join(', ')}.</div></div>` : ''}
    ${!S.features?.readInvoice ? '<div class="note warn small"><div>AI-hjelp er ikke satt opp (ANTHROPIC_API_KEY i Render).</div></div>' : ''}
    <div class="row"><button class="btn primary" data-audit-run ${rd.ok && S.features?.readInvoice && !AUDIT_BUSY ? '' : 'disabled'}>${AUDIT_BUSY ? '<span class="spin"></span> Revisjonen kjører …' : last ? 'Kjør ny revisjon' : 'Kjør revisjon'}</button>${last ? '<button class="btn" data-go="revisjon">Se siste revisjon</button>' : ''}</div></div>`;
}
var AUDIT_BUSY = false;
/** Språket i grensesnittet (satt på <html lang>). */
const UI_LANG = () => (document.documentElement.getAttribute('lang') || 'nb').slice(0, 2).replace('no', 'nb');
/** Oversettelser av revisjoner som pågår eller feilet, per revisjon + språk. */
var AUDIT_TR = {};
async function translateAudit(a, lang){
  const k = a.id + lang; AUDIT_TR[k] = {busy: true};
  try {
    const r = await api('POST', '/api/audit/translate', {id: a.id, lang});
    a.tr = {...(a.tr || {}), [lang]: r.report}; delete AUDIT_TR[k];
  } catch(e){ AUDIT_TR[k] = {busy: false, err: e.message || 'Oversettelsen feilet.'}; }
  render();
}
async function runAudit(){
  if (AUDIT_BUSY) return;
  const rd = auditReady(); if (!rd.ok){ toast('Revisjonen trenger mer data: ' + rd.miss.join(', ') + '.'); return; }
  AUDIT_BUSY = true; render();
  toast('Revisjonen kjører – det tar vanligvis 1–2 minutter …');
  try {
    const r = await apiWithRecovery('POST', '/api/audit', {data: auditDataset()}, note => toast(note));
    const {id, ...doc} = r; upsertLocal('audits', id, doc); S.audits.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    UI.auditId = id; go('revisjon'); toast('Revisjonen er klar.');
  } catch(e){ if (e.status !== 402) toast(e.message || 'Revisjonen feilet.'); }
  finally { AUDIT_BUSY = false; render(); }
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-audit-run]'); if (b && !b.disabled){ e.preventDefault(); runAudit(); } });
var AREA_LABEL = {'leveringsfrekvens': 'Leveringsfrekvens', 'pris': 'Pris', 'gebyrer og frakt': 'Gebyrer og frakt', 'samordning': 'Samordning', 'sortiment': 'Sortiment', 'svinn og holdbarhet': 'Svinn og holdbarhet', 'avtale og betingelser': 'Avtale og betingelser', 'data': 'Data'};
function vRevisjon(){
  const set = SET(); const list = S.audits || [];
  const a = list.find(x => x.id === UI.auditId) || list[0];
  const supName = c => c ? (set.suppliers[c]?.name || c) : 'Flere leverandører';
  let h = `<div class="row between"><div><h2>Revisjon av leverandører og priser</h2><div class="muted">Forslag fra Claude basert på deres egne tall. Besparelser er anslag – sjekk med leverandøren før dere endrer avtaler.</div></div>
    <div class="row">${S.canManage ? `<button class="btn primary" data-audit-run ${AUDIT_BUSY || !auditReady().ok ? 'disabled' : ''}>${AUDIT_BUSY ? '<span class="spin"></span> Kjører …' : 'Kjør ny revisjon'}</button>` : ''}<button class="btn" data-go="leverandorer">Leverandører</button></div></div>`;
  if (!a){ h += `<div class="card"><div class="empty">Ingen revisjon er kjørt ennå.</div></div>` + auditCardHtml('revisjon'); $('#view').innerHTML = h; return; }
  // Revisjonen er skrevet på språket den ble kjørt på; på et annet språk vises en oversettelse (lages én gang og lagres)
  const L = UI_LANG(); const srcLang = a.lang || 'nb'; const trd = L !== srcLang ? a.tr?.[L] : null;
  if (L !== srcLang && !trd && !AUDIT_TR[a.id + L]) translateAudit(a, L);
  const trState = L !== srcLang && !trd ? AUDIT_TR[a.id + L] : null;
  const R = trd || a.report || {}; const done = a.done || {};
  const F = (R.findings || []);
  if (list.length > 1) h += `<label class="f" style="max-width:320px">Revisjon<select id="audSel">${list.map(x => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${fmtDL(String(x.at).slice(0, 10))} · ${(x.report?.findings || []).length} funn</option>`).join('')}</select></label>`;
  h += `<div class="grid g3"><div class="card"><div class="small muted">Anslått besparelse per måned</div><div style="font-size:26px;font-weight:700">${R.savings ? `${kr(R.savings.monthlyLow)} – ${kr(R.savings.monthlyHigh)}` : '–'}</div><div class="small muted" translate="no">${esc(R.savings?.basis || '')}</div></div>
    <div class="card"><div class="small muted">Tiltak gjort</div><div style="font-size:26px;font-weight:700">${Object.keys(done).filter(k => F.some(f => f.id === k)).length} / ${F.length}</div></div>
    <div class="card"><div class="small muted">Grunnlag</div><div class="small">${a.period ? `${fmtDL(a.period.from)} – ${fmtDL(a.period.to)}` : ''}<br>${a.counts?.suppliers ?? '–'} <span>leverandører</span>, ${a.counts?.items ?? '–'} <span>varer</span><br><span class="muted">${esc(a.by || '')} · ${fmtDL(String(a.at).slice(0, 10))}</span></div></div></div>`;
  if (trState) h += `<div class="note small">${trState.busy ? '<span class="spin"></span> <span>Oversetter revisjonen …</span>' : `<div><span>Revisjonen vises på originalspråket.</span> <span style="color:var(--red)">${esc(trState.err || '')}</span></div><button class="btn sm" id="audTr">Prøv igjen</button>`}</div>`;
  h += `<div class="card"><h3>Oppsummering</h3><p style="margin:0" translate="no">${esc(R.summary || '')}</p></div>`;
  h += `<div class="card grid" style="gap:10px"><h3>Tiltak</h3>${F.map(f => `<div class="wzinv ${done[f.id] ? 'off' : ''}" style="display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:start">
      <input type="checkbox" data-auddone="${esc(f.id)}" ${done[f.id] ? 'checked' : ''} ${S.canManage ? '' : 'disabled'} style="width:20px;height:20px;margin-top:3px" aria-label="Gjort">
      <div><div class="row between" style="align-items:flex-start"><b translate="no">${esc(f.title)}</b><span class="row" style="gap:6px;flex-wrap:wrap"><span class="pill">${esc(AREA_LABEL[f.area] || f.area)}</span>${f.savingMonthly ? `<span class="pill p-ok">${kr(f.savingMonthly)} <span>per mnd</span></span>` : ''}</span></div>
      <div class="small"><span translate="no">${esc(supName(f.supplier))}</span> · <span>innsats</span> <span>${esc(f.effort)}</span> · <span>sikkerhet</span> <span>${esc(f.confidence)}</span></div>
      <div style="margin-top:4px" translate="no">${esc(f.detail)}</div><div style="margin-top:4px"><b>Gjør:</b> <span translate="no">${esc(f.action)}</span></div><div class="small muted" style="margin-top:4px" translate="no">${esc(f.evidence || '')}</div>${done[f.id] ? `<div class="small muted"><span>Gjort</span> ${fmtDL(String(done[f.id]).slice(0, 10))}</div>` : ''}</div></div>`).join('') || '<div class="empty">Ingen funn.</div>'}</div>`;
  if ((R.schedule || []).length) h += `<div class="card flush"><div style="padding:14px 16px 0"><h3>Leveringsrytme</h3><div class="small muted">Endre under Leverandører hvis dere vil følge forslaget.</div></div><div class="tblwrap"><table><thead><tr><th>Leverandør</th><th>Nå</th><th>Forslag</th><th>Hvorfor</th></tr></thead><tbody>${R.schedule.map(x => `<tr><td translate="no"><b>${esc(supName(x.supplier))}</b></td><td class="small" translate="no">${esc(x.current)}</td><td class="small" translate="no"><b>${esc(x.suggested)}</b></td><td class="small" translate="no">${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div></div>`;
  if ((R.priceChecks || []).length) h += `<div class="card flush"><div style="padding:14px 16px 0"><h3>Samme vare billigere et annet sted</h3></div><div class="tblwrap"><table><thead><tr><th>Vare</th><th class="n">Pris nå</th><th>Alternativ</th><th class="n">Pris</th><th class="n">Per mnd</th></tr></thead><tbody>${R.priceChecks.map(x => `<tr><td><div class="iname" translate="no">${esc(x.item)}</div><div class="isub" translate="no">${esc(supName(x.supplier))}</div>${x.comparable ? '' : '<div class="isub" style="color:var(--red)">Ikke helt sammenlignbar – sjekk størrelse</div>'}${x.note ? `<div class="isub" translate="no">${esc(x.note)}</div>` : ''}</td><td class="n">${kr2(x.price)}</td><td><div class="small" translate="no">${esc(x.altItem)}</div><div class="isub" translate="no">${esc(supName(x.altSupplier))}</div></td><td class="n">${kr2(x.altPrice)}</td><td class="n">${x.savingMonthly ? kr(x.savingMonthly) : '–'}</td></tr>`).join('')}</tbody></table></div></div>`;
  if ((R.dataGaps || []).length) h += `<div class="card"><h3>Data som ville gjort revisjonen bedre</h3><ul class="wtips">${R.dataGaps.map(g => `<li translate="no">${esc(g)}</li>`).join('')}</ul></div>`;
  if (S.canManage) h += `<div class="row" style="justify-content:flex-end"><button class="btn sm danger" id="audDel">Slett denne revisjonen</button></div>`;
  $('#view').innerHTML = h;
  const sel = $('#audSel'); if (sel) sel.onchange = () => { UI.auditId = sel.value; render(); };
  const trb = $('#audTr'); if (trb) trb.onclick = () => { delete AUDIT_TR[a.id + L]; render(); };
  document.querySelectorAll('[data-auddone]').forEach(cb => cb.onchange = async () => { const d = {...(a.done || {})}; if (cb.checked) d[cb.dataset.auddone] = new Date().toISOString(); else delete d[cb.dataset.auddone]; const {id, ...doc} = a; try { await store.put('audits', id, {...doc, done: d}); } catch(e){} });
  const del = $('#audDel'); if (del) del.onclick = () => confirmBox('Slette revisjonen?', 'Rapporten og avkryssingene slettes.', 'Slett', async () => { await store.del('audits', a.id); UI.auditId = null; render(); });
}
/* ---- Koble varer uten leverandør til riktig leverandør ---- */
/** Forslag ut fra registrerte fakturaer: samme varenummer eller navn på en fakturalinje fra en leverandør. */
function supSuggestions(items){
  const idx = [];
  (S.invoices || []).forEach(inv => { if (!inv.supplier || isNoSup(inv.supplier) || !SET().suppliers[inv.supplier]) return; (inv.lines || []).forEach(l => idx.push({sup: inv.supplier, no: normNo(l.itemNo), name: normName(l.description), itemNo: l.itemNo || '', price: l.unitPrice, date: inv.invoiceDate || ''})); });
  const out = {};
  items.forEach(it => {
    const nn = normName(it.name), no = /^RE-/i.test(it.no || '') ? '' : normNo(it.no);
    const hits = idx.filter(x => (no && x.no && x.no === no) || (nn && x.name && (x.name === nn || (nn.length > 5 && (x.name.includes(nn) || nn.includes(x.name))))));
    if (!hits.length) return;
    const by = {}; hits.forEach(h => { const sc = (no && h.no === no ? 3 : 0) + (h.name === nn ? 2 : 1); if (!by[h.sup] || sc > by[h.sup].sc || (sc === by[h.sup].sc && h.date > by[h.sup].date)) by[h.sup] = {...h, sc}; });
    const best = Object.values(by).sort((a, b) => b.sc - a.sc || b.date.localeCompare(a.date))[0];
    const tie = Object.values(by).filter(x => x.sc === best.sc).length > 1;
    out[it.id] = {...best, sure: best.sc >= 3 && !tie};
  });
  return out;
}
/** Grunnlag for AI-forslag: fakturalinjer (nyeste per leverandør og vare) og varer som allerede ligger hos hver leverandør. */
function supMatchAiBasis(){
  const set = SET(); const codes = realSupCodes(set);
  const seen = new Map();
  (S.invoices || []).forEach(inv => { const sup = inv.supplier; if (!sup || isNoSup(sup) || !set.suppliers[sup]) return; (inv.lines || []).forEach(l => {
    const text = String(l.description || '').trim(); if (!text && !l.itemNo) return;
    const k = sup + '|' + (normNo(l.itemNo) || normName(text)); const date = inv.invoiceDate || '';
    const prev = seen.get(k); if (prev && prev.date >= date) return;
    seen.set(k, {sup, no: String(l.itemNo || '').trim(), text, price: l.unitPrice ?? (l.qty ? (l.total ?? l.lineTotal ?? 0) / l.qty : null), unit: l.unit || '', date}); }); });
  const lines = [...seen.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2500).map((l, i) => ({...l, i}));
  const items = getItems();
  const suppliers = codes.map(c => ({code: c, name: set.suppliers[c].name || c, known: items.filter(i => i.sup === c).slice(0, 40).map(i => i.name)}));
  return {lines, suppliers};
}
function supMatchModal(){
  let all = getItems().filter(i => isNoSup(i.sup));
  if (!all.length){ toast('Alle varer har leverandør.'); return; }
  const sug = supSuggestions(all);
  const pick = {}; all.forEach(i => { if (sug[i.id]) pick[i.id] = sug[i.id].sup; });
  /** Valgt artikkel (fakturalinje) per vare: linjeobjekt, eller null = ingen artikkel. Mangler nøkkelen, brukes forslaget. */
  const art = {};
  const basis = supMatchAiBasis();
  const lineLabel = l => [l.no, l.text].filter(Boolean).join(' · ') + (l.price != null ? ' · ' + kr2(l.price) : '');
  const linesBySup = {}; basis.lines.forEach(l => { (linesBySup[l.sup] = linesBySup[l.sup] || []).push(l); });
  const labelMap = {}; Object.entries(linesBySup).forEach(([c, ls]) => { labelMap[c] = new Map(ls.map(l => [lineLabel(l), l])); });
  const aiOn = !!S.features?.readInvoice;
  const ai = {busy: false, done: 0, total: 0, err: '', ran: false, none: new Set()};
  let q = '', onlyOpen = false, nDone = 0, saving = false;
  const CONF = {'høy': ['p-ok', 'AI · sikker'], 'middels': ['p-tell', 'AI · trolig'], 'lav': ['', 'AI · usikker']};
  /** Varenr og pris fra AI-forslag brukes bare når fakturalinjen er samme vare (ikke ved avvik i størrelse/enhet). */
  const sgBad = sg => !!(sg.ai && (sg.unitNote || sg.conf === 'lav'));
  /** Artikkelen som gjelder for varen med valgt leverandør: brukerens valg, ellers forslaget hvis det er samme leverandør. */
  const artFor = i => {
    const c = pick[i.id]; if (!c) return null;
    if (i.id in art) return art[i.id] && art[i.id].sup === c ? art[i.id] : null;
    const sg = sug[i.id]; if (!sg || sg.sup !== c || sgBad(sg) || !(sg.itemNo || sg.lineText)) return null;
    // Samme linje som i artikkellista, så teksten blir lik og kan velges om igjen
    const hit = (linesBySup[c] || []).find(l => (sg.itemNo && normNo(l.no) && normNo(l.no) === normNo(sg.itemNo)) || (!sg.itemNo && sg.lineText && l.text === sg.lineText));
    return hit || {sup: c, no: sg.itemNo || '', text: sg.lineText || '', price: sg.price ?? null};
  };
  /** Lagrer koblingene for de gitte varene og fjerner dem fra lista. */
  const saveLinks = async (ids, m) => {
    if (saving) return; saving = true;
    try {
      const set = SET(); const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov: {}})); cfg.ov = cfg.ov || {}; const ok = [];
      ids.forEach(id => { const i = all.find(x => x.id === id); const c = pick[id]; if (!i || !c || !set.suppliers[c]) return;
        const o = cfg.ov[id] || {...i}; const a = artFor(i); const curNo = o.no || i.no || '';
        cfg.ov[id] = {...o, sup: c, ...(a && a.no && (!curNo || /^RE-/i.test(curNo)) ? {no: String(a.no).trim()} : {}), ...(a && a.price && !(o.price ?? i.price) ? {price: Math.round(a.price * 100) / 100} : {})};
        ok.push(id); });
      if (!ok.length) return;
      await saveItemCfg(cfg);
      nDone += ok.length; all = all.filter(i => !ok.includes(i.id));
      if (!all.length){ if (SET().suppliers[NO_SUP]){ const s2 = JSON.parse(JSON.stringify(SET())); delete s2.suppliers[NO_SUP]; await saveSettings(s2); } closeModal(); toast(`Alle varer er koblet til leverandør (${nDone}).`); render(); return; }
      render(); toast(ok.length === 1 ? 'Koblet.' : `${ok.length} varer er koblet til leverandør.`);
    } catch(e){ toast(e.message || 'Kunne ikke lagre.'); }
    finally { saving = false; if (all.length && document.getElementById('smBody')) draw(m); }
  };
  /** Spør Claude om varene som ikke har et sikkert forslag fra fakturaene, 150 om gangen. */
  const runAi = async m => {
    const todo = all.filter(i => !(sug[i.id] && sug[i.id].sure));
    if (!todo.length){ toast('Alle varene har allerede forslag med samme varenr.'); return; }
    if (!basis.suppliers.length){ toast('Legg til minst én leverandør først.'); return; }
    Object.assign(ai, {busy: true, done: 0, total: todo.length, err: ''}); draw(m);
    const byLine = new Map(basis.lines.map(l => [l.i, l]));
    try {
      for (let k = 0; k < todo.length; k += 150){
        const chunk = todo.slice(k, k + 150);
        const r = await apiWithRecovery('POST', '/api/import/ai-suppliers', {items: chunk.map(i => ({id: i.id, no: /^RE-/i.test(i.no || '') ? '' : (i.no || ''), name: i.name, unit: i.unit || '', cat: [i.group, i.cat].filter(Boolean).join(' › ')})), suppliers: basis.suppliers, lines: basis.lines}, note => toast(note));
        (r.matches || []).forEach(x => {
          if (!x.sup){ ai.none.add(x.itemId); return; }
          if (sug[x.itemId] && sug[x.itemId].sure) return;
          const l = x.line != null ? byLine.get(x.line) : null;
          sug[x.itemId] = {sup: x.sup, itemNo: l ? l.no : '', price: l ? l.price : null, lineText: l ? l.text : '', date: l ? l.date : '', ai: true, conf: x.confidence, reason: x.reason, unitNote: x.unitNote, sure: false};
          if (!pick[x.itemId] && x.confidence !== 'lav') pick[x.itemId] = x.sup;
        });
        ai.done = Math.min(todo.length, k + chunk.length); draw(m);
      }
      ai.ran = true;
    } catch(e){ ai.err = e.message || 'AI-hjelpen feilet.'; if (e.status === 402) setCreditRetry(() => supMatchModal()); }
    finally { ai.busy = false; if (document.getElementById('smBody')) draw(m); }
  };
  const draw = m => {
    const set = SET(); const codes = realSupCodes(set);
    const list = all.filter(i => (!q || (i.name + ' ' + (i.no || '')).toLowerCase().includes(q)) && (!onlyOpen || !pick[i.id]));
    const n = all.filter(i => pick[i.id]).length;
    const nAi = Object.values(sug).filter(x => x.ai).length;
    const sugCell = (i, sg) => {
      if (!sg) return ai.none.has(i.id) ? '<span class="muted">AI: ingen forslag</span>' : '<span class="muted">–</span>';
      const pill = sg.ai ? `<span class="pill ${CONF[sg.conf]?.[0] || ''}">${CONF[sg.conf]?.[1] || 'AI'}</span>` : `<span class="pill ${sg.sure ? 'p-ok' : 'p-tell'}">${sg.sure ? 'samme varenr' : 'likt navn'}</span>`;
      return `<span translate="no">${esc(set.suppliers[sg.sup]?.name || sg.sup)}</span> ${pill}`
        + (sg.ai && sg.reason ? `<div class="isub">${esc(sg.reason)}</div>` : '')
        + (sg.unitNote ? `<div class="isub" style="color:var(--red)">${esc(sg.unitNote)}</div>` : '');
    };
    const artCell = i => {
      const c = pick[i.id]; if (!c) return '<span class="muted small">Velg leverandør først</span>';
      const ls = linesBySup[c] || []; const a = artFor(i);
      if (!ls.length) return `<span class="muted small">Ingen fakturalinjer fra leverandøren</span>`;
      return `<input type="text" data-smart="${esc(i.id)}" list="smArt${codes.indexOf(c)}" value="${esc(a ? lineLabel(a) : '')}" placeholder="Søk artikkel (${ls.length})" style="min-width:220px" translate="no">`;
    };
    m.querySelector('#smBody').innerHTML = `
      <div class="small muted"><span>Disse varene ble importert uten leverandør. Velg leverandør og eventuelt artikkel fra leverandørens fakturaer for hver vare, og trykk «Bekreft» – raden lagres med en gang.</span></div>
      <div class="sm-count" aria-live="polite" style="background:var(--surface2);border:1px solid var(--line);border-radius:var(--r);padding:10px 12px"><div class="row between" style="align-items:baseline"><div><b style="font-size:22px">${all.length}</b> <span>uten leverandør</span></div><div class="small muted"><b>${nDone}</b> <span>av</span> ${all.length + nDone} <span>koblet</span>${ai.busy ? '' : ` · <b>${n}</b> <span>valgt, ikke bekreftet</span>`}</div></div><div class="bar" style="height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:6px"><div style="height:100%;width:${Math.round(100 * nDone / (all.length + nDone))}%;background:var(--green);transition:width .3s"></div></div></div>
      ${codes.length ? '' : '<div class="note warn small"><div>Det finnes ingen leverandører ennå. Legg til en leverandør først.</div></div>'}
      ${aiOn && codes.length ? `<div class="note small"><div><b>Foreslå med AI.</b> <span>Claude sammenligner varene med fakturalinjene dere har registrert og varene hver leverandør allerede har. Sikre og trolige forslag blir valgt – se over før du lagrer.</span>${(S.invoices || []).length ? '' : ' <span>Det er ingen fakturaer registrert ennå, så forslagene blir svakere. Hent fakturaer fra Tripletex eller last dem opp først.</span>'}${ai.err ? `<div style="color:var(--red)">${esc(ai.err)}</div>` : ''}${ai.ran && !ai.busy ? `<div>${nAi} <span>varer fikk forslag fra AI.</span></div>` : ''}</div><button class="btn sm primary" id="smAi" ${ai.busy ? 'disabled' : ''}>${ai.busy ? `<span class="spin"></span> ${ai.done} / ${ai.total}` : ai.ran ? 'Kjør AI på nytt' : 'Foreslå med AI'}</button></div>` : ''}
      <div class="row" style="gap:8px"><input type="search" id="smQ" placeholder="Søk vare" value="${esc(q)}" style="flex:1;min-width:160px"><label class="row small" style="gap:6px;flex-wrap:nowrap"><input type="checkbox" id="smOpen" ${onlyOpen ? 'checked' : ''}> <span>Bare uten valgt leverandør</span></label><select id="smAllSup" style="width:auto"><option value="">Sett leverandør for viste varer …</option>${codes.map(c => `<option value="${esc(c)}" translate="no">${esc(set.suppliers[c].name)}</option>`).join('')}</select><button class="btn sm" id="smNew">+ Ny leverandør</button></div>
      ${codes.map((c, k) => linesBySup[c] ? `<datalist id="smArt${k}">${linesBySup[c].map(l => `<option value="${esc(lineLabel(l))}"></option>`).join('')}</datalist>` : '').join('')}
      <div class="tblwrap" style="max-height:440px"><table><thead><tr><th>Vare</th><th>Forslag</th><th>Leverandør</th><th>Artikkel hos leverandør</th><th></th></tr></thead><tbody>${list.map(i => `<tr><td><div class="iname">${esc(i.name)}</div><div class="isub">${esc(/^RE-/i.test(i.no || '') ? '' : (i.no || ''))} · ${esc(i.unit || '')}</div></td><td class="small">${sugCell(i, sug[i.id])}</td><td><select data-smsup="${esc(i.id)}"><option value="">– velg –</option>${codes.map(c => `<option value="${esc(c)}" translate="no" ${pick[i.id] === c ? 'selected' : ''}>${esc(set.suppliers[c].name)}</option>`).join('')}</select></td><td>${artCell(i)}</td><td><button class="btn sm primary" data-smok="${esc(i.id)}" ${pick[i.id] && !saving && !ai.busy ? '' : 'disabled'}>Bekreft</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Ingen varer å vise.</td></tr>'}</tbody></table></div>
      <div class="row between"><span class="small"><b>${n}</b> <span>av</span> ${all.length} <span>varer har valgt leverandør</span></span><div class="row"><button class="btn" data-close>Lukk</button><button class="btn" id="smSave" ${n && !ai.busy && !saving ? '' : 'disabled'}>Bekreft alle valgte (${n})</button></div></div>`;
    m.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
    const qi = m.querySelector('#smQ'); qi.oninput = () => { q = qi.value.trim().toLowerCase(); const pos = qi.selectionStart; draw(m); const n2 = m.querySelector('#smQ'); n2.focus(); n2.setSelectionRange(pos, pos); };
    m.querySelector('#smOpen').onchange = e => { onlyOpen = e.target.checked; draw(m); };
    const ab = m.querySelector('#smAi'); if (ab) ab.onclick = () => runAi(m);
    m.querySelectorAll('[data-smsup]').forEach(sel => sel.onchange = () => { pick[sel.dataset.smsup] = sel.value; delete art[sel.dataset.smsup]; draw(m); });
    // Artikkel: et treff i lista velger fakturalinjen; tomt felt = ingen artikkel; annen tekst ignoreres
    m.querySelectorAll('[data-smart]').forEach(inp => inp.onchange = () => { const id = inp.dataset.smart; const v = inp.value.trim(); const l = (labelMap[pick[id]] || new Map()).get(v);
      if (!v) art[id] = null; else if (l) art[id] = l; else { toast('Velg en artikkel fra lista, eller la feltet stå tomt.'); const a = artFor(all.find(x => x.id === id) || {}); inp.value = a ? lineLabel(a) : ''; } });
    m.querySelectorAll('[data-smok]').forEach(b => b.onclick = () => { b.disabled = true; saveLinks([b.dataset.smok], m); });
    m.querySelector('#smAllSup').onchange = e => { const c = e.target.value; if (!c) return; list.forEach(i => { pick[i.id] = c; delete art[i.id]; }); draw(m); };
    m.querySelector('#smNew').onclick = () => { closeModal(); supplierEditModal(null, {}, () => supMatchModal()); };
    // To trykk: første gang spør knappen «Sikker?», andre gang lagres alle valgte rader
    const sb = m.querySelector('#smSave'); sb.onclick = () => { if (!sb.dataset.arm){ sb.dataset.arm = '1'; sb.classList.add('primary'); sb.textContent = `Sikker? Lagre ${n} koblinger`; setTimeout(() => { if (sb.isConnected && sb.dataset.arm){ delete sb.dataset.arm; sb.classList.remove('primary'); sb.textContent = `Bekreft alle valgte (${n})`; } }, 5000); return; } sb.disabled = true; saveLinks(all.filter(i => pick[i.id]).map(i => i.id), m); };
  };
  modal(`<h3>Koble varer til leverandør</h3><div id="smBody" class="grid" style="gap:12px"></div>`, m => { m.style.width = 'min(1120px, 100%)'; draw(m); });
}
/* ---- Import av lagerbeholdning fra Excel (.xlsx/.xlsm), OpenDocument (.ods) eller CSV ---- */
const CI_FIELDS = [['', '– Ikke bruk –'], ['no', 'Varenummer'], ['name', 'Varenavn'], ['sup', 'Leverandør'], ['qty', 'Antall på lager (må velges)'], ['unit', 'Enhet'], ['exp', 'Utløpsdato']];
/** Dato fra cellen: 2026-12-24, 24.12.2026 eller 24.12.26. */
const ciDate = v => { const t = String(v || '').trim(); if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10); const m = t.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})$/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
/** Tall fra cellen: tåler «12,5», «1 200», «12 stk». */
const ciNum = v => { let t = String(v ?? '').replace(/[\s\u00a0]/g, '').replace(/[^0-9,.\-]/g, ''); if (!t || !/\d/.test(t)) return null; if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(',', '.'); const n = Number(t); return isFinite(n) ? n : null; };
/** Finn varen en rad gjelder: varenummer (og leverandør hvis oppgitt), ellers navn. */
function ciMatch(items, r){
  const set = SET();
  const supOk = i => { if (!r.sup) return true; const v = r.sup.trim().toUpperCase(); return i.sup === v || sameSupName(set.suppliers[i.sup]?.name || '', r.sup); };
  if (r.no){ const hits = items.filter(i => normNo(i.no) && normNo(i.no) === normNo(r.no)); const h = hits.filter(supOk); if (h.length === 1) return h[0]; if (hits.length === 1 && !r.sup) return hits[0]; }
  if (r.name){ const n = normName(r.name); const ex = items.filter(i => normName(i.name) === n && supOk(i)); if (ex.length === 1) return ex[0]; if (n.length > 4){ const c = items.filter(i => supOk(i) && (normName(i.name).includes(n) || n.includes(normName(i.name)))); if (c.length === 1) return c[0]; } }
  return null;
}
function countImportModal(draft){
  const items = getItems();
  const aiOn = !!S.features?.readInvoice;
  // create: rader uten treff blir nye varer (uten leverandør – kobles etterpå). Standard når kunden ikke har varer ennå.
  const st = {sheet: null, idx: 0, headRow: 0, map: {}, overwrite: true, date: '', file: '', ai: null, create: !items.length};
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  const itemLabel = it => `${it.name} · ${supNm(it.sup)} ${it.no || ''} · ${it.unit}`.trim();
  const rowsOf = () => { if (!st.sheet) return []; const m = st.map; const g = (r, k) => m[k] != null && m[k] !== '' ? String(r[m[k]] ?? '').trim() : '';
    return st.sheet[st.idx].rows.slice(st.headRow + 1).map(r => ({no: g(r, 'no'), name: g(r, 'name'), sup: g(r, 'sup'), unit: g(r, 'unit'), qtyRaw: g(r, 'qty'), qty: ciNum(g(r, 'qty')), exp: ciDate(g(r, 'exp'))})).filter(r => (r.no || r.name) && !/^EKSEMPEL\b/i.test(r.name) && !/^(sum|totalt?)\b/i.test(r.name)).map((r, i) => ({...r, i})); };
  const mapOk = () => st.map.qty != null && (st.map.no != null || st.map.name != null);
  const guess = () => { const rows = st.sheet[st.idx].rows; for (let r = 0; r < Math.min(rows.length, 15); r++){ const map = {}; rows[r].forEach((hd, i) => { const g = wzFieldFor(hd); if (g && ['no','name','sup','qty','exp','unit'].includes(g[0]) && map[g[0]] == null) map[g[0]] = i; if (!g && /^(antall|talt|beholdning|qty|stock)$/i.test(String(hd).trim()) && map.qty == null) map.qty = i; }); if (map.qty != null && (map.no != null || map.name != null)){ st.headRow = r; st.map = map; return; } } st.headRow = 0; st.map = {}; };
  const catalog = () => items.map(i => ({id: i.id, no: i.no || '', name: i.name, sup: i.sup || '', unit: i.unit || ''}));
  /** Kall AI: kolonner (alltid) og koblinger for radene uten treff. */
  const runAi = async (m, rows) => {
    st.ai = {...(st.ai || {}), busy: true, err: ''}; draw(m);
    try {
      const r = await api('POST', '/api/import/ai', {sample: st.sheet[st.idx].rows.slice(0, 15), rows: rows.map(x => ({i: x.i, no: x.no, name: x.name, sup: x.sup, qty: x.qtyRaw, unit: x.unit})), items: catalog()});
      const c = r.columns; const aiMap = {}; ['no','name','sup','qty','exp','unit'].forEach(k => { if (c[k] != null) aiMap[k] = c[k]; });
      const matches = {}; (r.matches || []).forEach(x => { if (x.itemId) matches[x.row] = {...x, on: x.confidence !== 'lav'}; });
      st.ai = {busy: false, err: '', cols: {headRow: c.headRow, map: aiMap}, matches, notes: r.notes || [], asked: rows.length, mapKey: JSON.stringify([st.idx, st.headRow, st.map])};
      // Manglet kolonnevalget, bruker vi AI sitt med en gang
      if (!mapOk() && aiMap.qty != null && (aiMap.no != null || aiMap.name != null)){ st.headRow = c.headRow; st.map = aiMap; st.ai.matches = {}; st.ai.mapKey = JSON.stringify([st.idx, st.headRow, st.map]); st.ai.appliedCols = true; }
    } catch(e){ st.ai = {...(st.ai || {}), busy: false, err: e.message || 'AI-hjelpen feilet.'}; if (e && e.status === 402) setCreditRetry(() => { if (document.body.contains(m)) runAi(m, rows); else toast('Åpne importen på nytt og trykk på AI-knappen.'); }); }
    draw(m);
  };
  const draw = m => {
    const body = m.querySelector('#ciBody');
    if (!st.sheet){ body.innerHTML = `<div class="small muted">Excel (.xlsx), OpenDocument (.ods fra LibreOffice eller Google Regneark) eller CSV, med én vare per rad. Lista trenger <b>antall</b> og <b>varenummer eller varenavn</b>. Telleliste lastet ned fra Restoq kan fylles ut og importeres direkte.${aiOn ? ' Restoq bruker AI til å finne kolonnene og koble varer som er skrevet annerledes enn i Restoq.' : ''}</div>
      <div class="row"><label class="btn primary" style="cursor:pointer">📄 Velg fil<input type="file" id="ciFile" accept=".xlsx,.xlsm,.ods,.csv,.txt,text/csv" class="hide"></label></div>
      <div class="small muted">Gammel Excel-fil (.xls) eller Numbers? Åpne den og velg <b>Lagre som / Eksporter → Excel-arbeidsbok (.xlsx)</b>, eller CSV.</div>`;
      const fi = body.querySelector('#ciFile'); fi.onchange = async e => { const f = e.target.files[0]; if (!f) return; body.innerHTML = '<div class="small muted"><span class="spin"></span> Leser filen …</div>'; try { if (/\.xls$/i.test(f.name)) throw new Error('Dette er en gammel Excel-fil (.xls). Åpne den i Excel og velg Lagre som → Excel-arbeidsbok (.xlsx), og last opp på nytt.'); const sheets = await readSheetFile(f); if (!sheets.length) throw new Error('Fant ingen rader i filen.'); st.sheet = sheets; st.file = f.name; st.ai = null; st.idx = Math.max(0, sheets.findIndex(x => /lager|telling|beholdning|varer/i.test(x.name))); guess(); } catch(err){ toast(err.message || 'Kunne ikke lese filen.'); draw(m); return; }
        draw(m);
        // Fant vi ikke kolonnene selv, spør AI med en gang
        if (aiOn && !mapOk()) runAi(m, []);
      };
      return;
    }
    // Kolonnevalget er endret siden AI-forslagene: forslagene gjelder ikke lenger
    if (st.ai && st.ai.mapKey && st.ai.mapKey !== JSON.stringify([st.idx, st.headRow, st.map])) st.ai = {...st.ai, matches: {}, asked: 0, mapKey: JSON.stringify([st.idx, st.headRow, st.map])};
    const sh = st.sheet[st.idx]; const head = sh.rows[st.headRow] || []; const R = rowsOf();
    const withQty = R.filter(r => r.qty != null);
    const matched = withQty.map(r => ({r, it: ciMatch(items, r), ai: null}));
    const AM = (st.ai && st.ai.matches) || {};
    matched.forEach(x => { if (!x.it && AM[x.r.i]){ x.ai = AM[x.r.i]; if (x.ai.on) x.it = byId[x.ai.itemId] || null; } });
    const ok = matched.filter(x => x.it); const miss = matched.filter(x => !x.it && !x.ai); const aiRows = matched.filter(x => x.ai);
    const seen = new Map(); ok.forEach(x => seen.set(x.it.id, (seen.get(x.it.id) || 0) + 1));
    const dup = [...seen.values()].filter(n => n > 1).length;
    const newKey = r => r.no ? 'no:' + normNo(r.no) : 'n:' + normName(r.name);
    const newRows = st.create ? miss : []; const nNew = new Set(newRows.map(newKey)).size;
    const nItems = seen.size + nNew;
    const L = draft ? (countWork?.lines || draft.lines || {}) : {};
    const already = ok.filter(x => L[x.it.id] && L[x.it.id].q != null && L[x.it.id].q !== '').length;
    const fieldOf = i => Object.keys(st.map).find(f => st.map[f] === i) || '';
    const ex = i => [...new Set(sh.rows.slice(st.headRow + 1).map(r => String(r[i] ?? '').trim()).filter(Boolean))].slice(0, 3);
    const aiColsDiffer = st.ai && st.ai.cols && st.ai.cols.map.qty != null && JSON.stringify(st.ai.cols.map) !== JSON.stringify(st.map) && !st.ai.appliedCols;
    const headName = i => String(head[i] ?? (st.sheet[st.idx].rows[st.ai?.cols?.headRow || 0] || [])[i] ?? '') || 'kolonne ' + (i + 1);
    const pill = c => `<span class="pill ${c === 'høy' ? 'p-ok' : c === 'middels' ? 'p-tell' : 'p-bestill'}">${c === 'høy' ? 'sikker' : c === 'middels' ? 'trolig' : 'usikker'}</span>`;
    body.innerHTML = `<div class="small"><b translate="no">${esc(st.file)}</b> · ${R.length} <span>rader</span> <button class="btn sm" id="ciOther">Velg annen fil</button></div>
      ${st.sheet.length > 1 ? `<label class="f">Ark<select id="ciIdx">${st.sheet.map((x, i) => `<option value="${i}" ${i === st.idx ? 'selected' : ''} translate="no">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      ${st.ai && st.ai.busy ? '<div class="note info small"><div><span class="spin"></span> AI ser på fila og varelista … (tar vanligvis 10–40 sekunder)</div></div>' : ''}
      ${st.ai && st.ai.err ? `<div class="note warn small"><div>${esc(st.ai.err)}</div></div>` : ''}
      ${st.ai && st.ai.appliedCols ? '<div class="note good small"><div>AI fant kolonnene. Se over valgene under.</div></div>' : ''}
      ${aiColsDiffer ? `<div class="note info small"><div><span>AI foreslår et annet kolonnevalg</span>${st.ai.cols.map.qty !== st.map.qty ? ` (<span>antall i</span> «<span translate="no">${esc(headName(st.ai.cols.map.qty))}</span>»)` : ''}. <button class="btn sm" id="ciAiCols">Bruk AI sitt valg</button></div></div>` : ''}
      ${st.ai && (st.ai.notes || []).length ? `<div class="note info small"><div>${st.ai.notes.map(esc).join('<br>')}</div></div>` : ''}
      <details ${mapOk() ? '' : 'open'}><summary class="small" style="cursor:pointer;font-weight:600">Kolonner i fila</summary><div class="tblwrap" style="max-height:220px;margin-top:6px"><table><thead><tr><th>Kolonne i fila</th><th>Eksempler</th><th>Hva er dette?</th></tr></thead><tbody>${head.map((hd, i) => `<tr class="${fieldOf(i) ? '' : 'off'}"><td><b translate="no">${esc(hd || 'Kolonne ' + (i + 1))}</b></td><td class="small muted" translate="no">${ex(i).map(esc).join(' · ') || '–'}</td><td><select data-cicol="${i}">${CI_FIELDS.map(([k, l]) => `<option value="${k}" ${fieldOf(i) === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div></details>
      ${!mapOk() ? `<div class="note warn small"><div>Velg hvilken kolonne som har <b>antall på lager</b>, og hvilken som har <b>varenummer</b> eller <b>varenavn</b>.${aiOn && !(st.ai && st.ai.busy) ? ' <button class="btn sm" id="ciAiCols2">✨ Finn kolonnene med AI</button>' : ''}</div></div>` : `
      <div class="grid g3" style="gap:8px"><div><b>${nItems}</b> <span class="small muted">varer funnet</span></div><div><b>${miss.length}</b> <span class="small muted">rader uten treff</span></div><div><b>${R.length - withQty.length}</b> <span class="small muted">rader uten antall (hoppes over)</span></div></div>
      ${miss.length ? `<label class="row small" style="gap:8px;align-items:flex-start"><input type="checkbox" id="ciCreate" ${st.create ? 'checked' : ''} style="width:20px;height:20px"> <span><b>Opprett ${nNew || new Set(miss.map(newKey)).size} nye varer</b> <span>for radene uten treff, uten leverandør. Leverandør kobles etterpå – under Varer, eller automatisk når fakturaene leses i Kom i gang.</span></span></label>` : ''}
      ${aiOn && miss.length && items.length && !(st.ai && st.ai.busy) ? `<div class="row"><button class="btn primary" id="ciAi">✨ Finn resten med AI (${miss.length} rader)</button><span class="small muted">AI kobler varer som er skrevet annerledes enn i Restoq (forkortelser, størrelser, varenummer). Du godkjenner hvert forslag.</span></div>` : ''}
      ${aiRows.length ? `<div class="card flush" style="margin:0"><div style="padding:10px 12px 4px"><b>Forslag fra AI</b> <span class="small muted">· ${aiRows.filter(x => x.ai.on).length} av ${aiRows.length} valgt. Sikre og trolige er krysset av; usikre må du velge selv.</span></div><div class="tblwrap" style="max-height:260px"><table><thead><tr><th></th><th>I fila</th><th>Vare i Restoq</th><th></th></tr></thead><tbody>${aiRows.map(x => { const it = byId[x.ai.itemId]; return `<tr class="${x.ai.on ? '' : 'off'}"><td><input type="checkbox" data-ciai="${x.r.i}" ${x.ai.on ? 'checked' : ''} style="width:20px;height:20px"></td><td class="small" translate="no">${esc([x.r.no, x.r.name].filter(Boolean).join(' · '))}<div class="isub">${esc(x.r.qtyRaw)}${x.r.unit ? ' ' + esc(x.r.unit) : ''}</div></td><td class="small"><span translate="no">${esc(it ? itemLabel(it) : '–')}</span><div class="isub">${esc(x.ai.reason || '')}</div>${x.ai.unitNote ? `<div class="isub" style="color:var(--red)">${esc(x.ai.unitNote)}</div>` : ''}${it && seen.get(it.id) > 1 && x.ai.on ? '<div class="isub" style="color:var(--red)">Varen er også koblet til en annen rad – antallene legges sammen</div>' : ''}</td><td>${pill(x.ai.confidence)}</td></tr>`; }).join('')}</tbody></table></div></div>` : ''}
      ${st.ai && st.ai.asked && !st.ai.busy && !aiRows.length && miss.length ? '<div class="small muted">AI fant ingen sikre treff for radene uten treff.</div>' : ''}
      ${dup ? `<div class="note warn small"><div>${dup} <span>varer står på flere rader. Antallene legges sammen.</span></div></div>` : ''}
      ${miss.length ? `<details class="small"><summary style="cursor:pointer">Vis rader uten treff (${miss.length})</summary><div class="muted" style="margin-top:6px">Disse finnes ikke blant varene i Restoq, eller passer med flere varer. Legg dem inn under Varer først, eller rett varenummer/navn i fila.</div><ul style="margin:6px 0 0;padding-left:18px">${miss.slice(0, 30).map(x => `<li translate="no">${esc([x.r.no, x.r.name, x.r.sup].filter(Boolean).join(' · '))} – ${esc(x.r.qtyRaw)}</li>`).join('')}${miss.length > 30 ? `<li>… ${miss.length - 30} til</li>` : ''}</ul></details>` : ''}
      ${draft ? `<div class="small muted"><span>Antallene legges inn i tellingen datert</span> ${fmtDL(draft.date)}. <span>Fakturaer og varemottak på eller før denne datoen regnes ikke inn i beholdningen.</span></div>${already ? `<label class="row small" style="gap:8px"><input type="checkbox" id="ciOver" ${st.overwrite ? 'checked' : ''} style="width:20px;height:20px"> <span>Overskriv</span> ${already} <span>varer som allerede er talt i denne tellingen</span></label>` : ''}` : `<label class="f" style="max-width:260px">Dato for varebeholdningen (må fylles inn)<input type="date" id="ciDate" value="${st.date}" max="${C.today}" required></label><div class="small muted">Datoen lageret ble talt. Leverandørfakturaer og varemottak på eller før denne datoen er allerede med i antallene og regnes ikke inn i beholdningen – bare det som kommer etterpå. Det startes en ny telling med disse antallene; du kan rette og telle resten før du fullfører og signerer.</div>`}`}
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button>${!draft && !st.date && mapOk() ? '<span class="small" style="color:var(--red)">Fyll inn datoen for varebeholdningen.</span>' : ''}<button class="btn primary" id="ciGo" ${(ok.length || nNew) && !(st.ai && st.ai.busy) && (draft || (st.date && st.date <= C.today)) ? '' : 'disabled'}>${draft ? `Fyll inn ${nItems} varer` : `Start telling med ${nItems} varer`}</button></div>`;
    body.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
    body.querySelector('#ciOther').onclick = () => { st.sheet = null; st.ai = null; draw(m); };
    const ix = body.querySelector('#ciIdx'); if (ix) ix.onchange = () => { st.idx = +ix.value; st.ai = null; guess(); draw(m); if (aiOn && !mapOk()) runAi(m, []); };
    body.querySelectorAll('[data-cicol]').forEach(sel => sel.onchange = () => { const i = +sel.dataset.cicol; Object.keys(st.map).forEach(k => { if (st.map[k] === i) delete st.map[k]; }); if (sel.value) st.map[sel.value] = i; draw(m); });
    const ac = body.querySelector('#ciAiCols'); if (ac) ac.onclick = () => { st.headRow = st.ai.cols.headRow; st.map = {...st.ai.cols.map}; st.ai.appliedCols = true; draw(m); };
    const ac2 = body.querySelector('#ciAiCols2'); if (ac2) ac2.onclick = () => runAi(m, []);
    const ab = body.querySelector('#ciAi'); if (ab) ab.onclick = () => runAi(m, miss.map(x => x.r));
    body.querySelectorAll('[data-ciai]').forEach(cb => cb.onchange = () => { const x = st.ai.matches[+cb.dataset.ciai]; if (x) x.on = cb.checked; draw(m); });
    const ov = body.querySelector('#ciOver'); if (ov) ov.onchange = () => { st.overwrite = ov.checked; };
    const cr = body.querySelector('#ciCreate'); if (cr) cr.onchange = () => { st.create = cr.checked; draw(m); };
    const dt = body.querySelector('#ciDate'); if (dt) dt.onchange = () => { st.date = dt.value || ''; if (st.date > C.today){ toast('Datoen for varebeholdningen kan ikke være fram i tid.'); st.date = ''; } draw(m); };
    const go = body.querySelector('#ciGo'); if (go) go.onclick = async () => {
      go.disabled = true;
      const lines = {}; const addLine = (id, r) => { const l = lines[id] || (lines[id] = {}); l.q = Math.round(((l.q || 0) + r.qty) * 1000) / 1000; if (r.exp && (!l.exp || r.exp < l.exp)) l.exp = r.exp; };
      ok.forEach(({r, it}) => addLine(it.id, r));
      const nAi = ok.filter(x => x.ai).length;
      try {
        // Nye varer uten leverandør for radene uten treff
        if (newRows.length){
          const set = JSON.parse(JSON.stringify(SET())); if (!set.suppliers[NO_SUP]){ ensureNoSup(set); await saveSettings(set); }
          const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov: {}})); cfg.ov = cfg.ov || {}; const nextRe = reNoSeq(cfg); const made = {};
          newRows.forEach(({r}) => {
            const k = newKey(r); let id = made[k];
            if (!id){
              const no = itemNoFor(NO_SUP, r.no, r.name, cfg, nextRe); id = itemIdFor(NO_SUP, no, cfg);
              const c = suggestCat(r.name) || {group: '', cat: ''}; const prev = cfg.ov[id] || {};
              cfg.ov[id] = {...prev, id, custom: true, removed: false, sup: NO_SUP, no, name: r.name || r.no, unit: (r.unit || 'stk').toLowerCase(), price: prev.price || 0, stor: suggestStor(r.name, c, ''), group: c.group || '', cat: c.cat || '', area: prev.area || 'Kjøkken', pack: 1, shelf: null, manual: prev.manual ?? null, active: catStocked(c.group), h100: 0, b13: 0, b6: 0, ndel: 0, last: null, gtin: '', source: 'import', priceHist: []};
              made[k] = id;
            }
            addLine(id, r);
          });
          await saveItemCfg(cfg);
        }
        const n = Object.keys(lines).length;
        if (draft){
          if (!countWork || countWork.id !== draft.id) countWork = JSON.parse(JSON.stringify(draft));
          const CL = countWork.lines || (countWork.lines = {}); let set = 0;
          Object.entries(lines).forEach(([id, l]) => { if (!st.overwrite && CL[id] && CL[id].q != null && CL[id].q !== '') return; CL[id] = {...(CL[id] || {}), q: l.q, ...(l.exp ? {exp: l.exp} : {})}; set++; });
          closeModal(); queueCountSave(); await flushCount(); toast(nAi ? `${set} varer er fylt inn fra fila (${nAi} koblet med AI).` : `${set} varer er fylt inn fra fila.`); render();
        } else {
          const id = uid(); await store.put('counts', id, {date: st.date, status: 'pågår', lines, ts: Date.now(), source: {file: st.file, at: new Date().toISOString(), ai: nAi}});
          closeModal(); toast(`Tellingen er startet med ${n} varer fra fila. Se over og fullfør.`);
        }
      } catch(e){ go.disabled = false; toast(e.message || 'Kunne ikke lagre.'); }
    };
  };
  modal(`<h3>Importer lagerbeholdning</h3><div id="ciBody" class="grid" style="gap:12px"></div>`, m => draw(m));
}
function queueCountSave(){ countDirty = true; clearTimeout(countSaveTimer); countSaveTimer = setTimeout(flushCount, 900); }
async function flushCount(){
  clearTimeout(countSaveTimer);
  if (!countWork || !countDirty || countSaving) return;
  countSaving = true; countDirty = false;
  const data = JSON.parse(JSON.stringify(countWork)); const id = data.id; delete data.id;
  try { await store.put('counts', id, data); } catch(e){ countDirty = true; }
  countSaving = false;
  if (countDirty) queueCountSave();
}
function countSummary(lines, items, d){
  let theo = 0, act = 0, hasT = false; const rows = [];
  items.forEach(i => { const l = lines[i.id]; if (!l || l.q == null || l.q === '') return; const t = C.theo(i.id, d); const pr = i.price || 0; act += l.q * pr; if (t != null){ hasT = true; theo += t * pr; rows.push({i, t, q: l.q, dv: (l.q - t) * pr}); } });
  rows.sort((a, b) => Math.abs(b.dv) - Math.abs(a.dv));
  return {theo: hasT ? Math.round(theo) : null, act: Math.round(act), diff: hasT ? Math.round(act - theo) : null, pct: hasT && theo ? (act - theo) / theo * 100 : null, top: rows.filter(r => Math.abs(r.dv) >= 1).slice(0, 8)};
}
function finishCount(draft, prev, items){
  const L = countWork.lines; const n = items.filter(i => L[i.id] && L[i.id].q != null && L[i.id].q !== '').length;
  const sum = countSummary(L, items, countWork.date);
  // foreslå matsalg fra ukesalget i innstillingene
  let suggested = '';
  if (prev){ const ws = (SET().weeks || []).filter(w => w.from >= prev.date && addDays(w.from, 6) <= countWork.date); if (ws.length) suggested = Math.round(ws.reduce((s,w)=>s+w.sales,0)); }
  const meName = (S.me && (S.me.name || S.me.email)) || '';
  modal(`<h3>Fullfør og signer telling ${fmtDL(countWork.date)}</h3>
    <div>${n} av ${items.length} varer er talt.${n < items.length ? ' Varer uten tall regnes som «føres ikke» og får status «Tell».' : ''}</div>
    <div class="grid g3 cvals"><div><div class="small muted">Teoretisk verdi</div><div class="num big2">${sum.theo != null ? kr(sum.theo) : '–'}</div></div><div><div class="small muted">Faktisk verdi</div><div class="num big2">${kr(sum.act)}</div></div><div><div class="small muted">Avvik</div><div class="num big2 ${sum.diff < 0 ? 'neg' : sum.diff > 0 ? 'pos' : ''}">${sum.diff != null ? (sum.diff > 0 ? '+' : '') + kr(sum.diff) : '–'}${sum.pct != null ? ` <span class="small">(${sum.pct > 0 ? '+' : ''}${nf1.format(sum.pct)} %)</span>` : ''}</div></div></div>
    <div class="small muted">Teoretisk verdi er det lageret burde inneholde: forrige telling + mottatte varer − avskrivninger − forventet forbruk fram til tellingsdatoen. Faktisk verdi er det som er talt. Begge regnes med dagens innkjøpspriser.${sum.theo == null ? ' Ved første telling finnes ingen teoretisk verdi.' : ''}</div>
    ${sum.top.length ? `<details><summary class="small"><b>Største avvik</b> (${sum.top.length})</summary><table class="small"><thead><tr><th>Vare</th><th class="n">Teoretisk</th><th class="n">Talt</th><th class="n">Avvik kr</th></tr></thead><tbody>${sum.top.map(r => `<tr><td translate="no">${esc(r.i.name)}</td><td class="n">${q(Math.round(r.t*10)/10)} ${esc(r.i.unit)}</td><td class="n">${q(r.q)}</td><td class="n ${r.dv < 0 ? 'neg' : 'pos'}">${r.dv > 0 ? '+' : ''}${kr(r.dv)}</td></tr>`).join('')}</tbody></table></details>` : ''}
    ${prev ? `<label class="f">Matsalg mellom ${fmtD(prev.date)} og ${fmtD(countWork.date)} (kr eks. mva)<input type="text" inputmode="numeric" id="fSales" value="${suggested}" placeholder="Regnskap, konto 3000 + 3005"></label><div class="small muted">Hentes fra regnskapet, konto 3000 + 3005 for perioden. Brukes til å regne ut faktisk forbruk per 100 000 kr i matsalg. Kan stå tomt.</div>` : ''}
    <div class="card grid" style="gap:10px;background:var(--surface2)"><h3 style="margin:0">Signatur fra ansvarlig</h3>
      <div class="grid g2"><label class="f">Navn på ansvarlig<input type="text" id="sgName" value="${esc(meName)}" autocomplete="name"></label><label class="f">Rolle (valgfritt)<input type="text" id="sgRole" placeholder="f.eks. kjøkkensjef"></label></div>
      <div class="f" style="display:flex;flex-direction:column;gap:6px"><span style="font-size:14px;font-weight:600;color:var(--muted)">Signer her med finger eller mus</span><canvas id="sgPad" class="sigpad" width="600" height="160"></canvas><div class="row between"><span class="small muted">Signaturen lagres sammen med navn, innlogget bruker og tidspunkt.</span><button class="btn sm" id="sgClear" type="button">Tøm</button></div></div>
      <label class="row small" style="gap:8px;align-items:flex-start"><input type="checkbox" id="sgOk" style="width:20px;height:20px;flex:none"> <span>Jeg bekrefter at varetellingen er utført og at tallene er riktige så langt jeg kjenner til.</span></label>
    </div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Fortsett å telle</button><button class="btn primary" id="fOk" disabled>Signer og fullfør</button></div>`, m => {
    const pad = sigPad(m.querySelector('#sgPad'));
    const okBtn = m.querySelector('#fOk');
    const check = () => { okBtn.disabled = !(m.querySelector('#sgName').value.trim() && m.querySelector('#sgOk').checked && pad.signed()); };
    pad.onchange = check; m.querySelector('#sgName').oninput = check; m.querySelector('#sgOk').onchange = check;
    m.querySelector('#sgClear').onclick = () => { pad.clear(); check(); };
    okBtn.onclick = async () => {
      if (okBtn.disabled) return; okBtn.disabled = true;
      const sales = prev ? num((m.querySelector('#fSales').value||'').replace(/\s/g,'')) : null; clearTimeout(countSaveTimer); countDirty = false;
      const data = JSON.parse(JSON.stringify(countWork)); const id = data.id; delete data.id;
      // lagre teoretisk antall og pris per vare, så rapporten står seg selv om priser endres senere
      items.forEach(i => { const l = data.lines[i.id]; if (l && l.q != null && l.q !== ''){ const t = C.theo(i.id, data.date); if (t != null) l.t = Math.round(t * 100) / 100; l.p = i.price || 0; } });
      data.status = 'fullført'; data.sales = sales; data.doneTs = Date.now(); data.elapsedMs = countElapsed(data); data.runStart = null; clearInterval(countTick);
      data.signed = {name: m.querySelector('#sgName').value.trim(), role: m.querySelector('#sgRole').value.trim(), by: (S.me && S.me.email) || '', at: new Date().toISOString(), signature: pad.dataUrl(), theoValue: sum.theo, actualValue: sum.act, diff: sum.diff, counted: n, items: items.length};
      closeModal(); await store.put('counts', id, data); countWork = null; toast('Tellingen er signert og fullført. Beholdning og forslag er oppdatert.'); UI.vTab = 'telling'; go('varer');
    };
  });
}
/** Enkel signaturflate (mus, finger, penn). */
function sigPad(cv){
  const ctx = cv.getContext('2d'); let drawing = false, strokes = 0, last = null; const api = {onchange: null};
  const ratio = () => cv.width / cv.getBoundingClientRect().width;
  const pos = e => { const r = cv.getBoundingClientRect(); const k = ratio(); return {x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k}; };
  ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#141a18';
  cv.style.touchAction = 'none';
  cv.addEventListener('pointerdown', e => { drawing = true; last = pos(e); cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.arc(last.x, last.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#141a18'; ctx.fill(); });
  cv.addEventListener('pointermove', e => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; });
  const end = () => { if (!drawing) return; drawing = false; strokes++; api.onchange && api.onchange(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end); cv.addEventListener('pointerleave', end);
  api.clear = () => { ctx.clearRect(0, 0, cv.width, cv.height); strokes = 0; };
  api.signed = () => strokes > 0;
  api.dataUrl = () => cv.toDataURL('image/png');
  return api;
}
function countSignatureModal(c){
  if (!c || !c.signed) return; const sg = c.signed;
  modal(`<h3>Varetelling ${fmtDL(c.date)}</h3>
    <div class="grid g3 cvals"><div><div class="small muted">Teoretisk verdi</div><div class="num big2">${sg.theoValue != null ? kr(sg.theoValue) : '–'}</div></div><div><div class="small muted">Faktisk verdi</div><div class="num big2">${kr(sg.actualValue)}</div></div><div><div class="small muted">Avvik</div><div class="num big2 ${sg.diff < 0 ? 'neg' : sg.diff > 0 ? 'pos' : ''}">${sg.diff != null ? (sg.diff > 0 ? '+' : '') + kr(sg.diff) : '–'}</div></div></div>
    <div class="small">${sg.counted} av ${sg.items} varer talt.</div>
    <div class="card" style="text-align:center"><img src="${sg.signature}" alt="Signatur" style="max-width:100%;height:auto;max-height:140px"></div>
    <div><b translate="no">${esc(sg.name)}</b>${sg.role ? ` · <span translate="no">${esc(sg.role)}</span>` : ''}</div>
    <div class="small muted">Signert ${new Date(sg.at).toLocaleString('nb-NO')} · innlogget som <span translate="no">${esc(sg.by || '–')}</span></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`);
}

/* ================= SVINN ================= */
const W_PERIODS = [['30','Siste 30 dager'],['mnd','Denne måneden'],['fmnd','Forrige måned'],['90','Siste 3 måneder'],['aar','I år'],['alle','Alt']];
function wRange(p){
  const t = C.today, m1 = t.slice(0,7) + '-01';
  if (p === '30') return [addDays(t,-29), t];
  if (p === '90') return [addDays(t,-89), t];
  if (p === 'mnd') return [m1, t];
  if (p === 'fmnd'){ const e = addDays(m1,-1); return [e.slice(0,7) + '-01', e]; }
  if (p === 'aar') return [t.slice(0,4) + '-01-01', t];
  return ['0000-01-01', t];
}
const isoMon = d => { const x = new Date(d + 'T12:00:00'); const wd = (x.getDay() + 6) % 7; return addDays(d, -wd); };
const wbar = (label, v, max, right, cls='') => `<div class="wbar ${cls}"><span class="wbar-l">${label}</span><span class="wbar-t"><i style="width:${max > 0 ? Math.max(2, v / max * 100) : 0}%"></i></span><span class="wbar-v">${right}</span></div>`;
const pct = (a, b) => b > 0 ? nf1.format(a / b * 100) + ' %' : '–';

/* ---- Varesøk: små/store bokstaver, æøå, flertall og vanlige engelske ord ---- */
const SEARCH_EN = {apple:'eple',milk:'melk',butter:'smør',cheese:'ost',cream:'fløte',egg:'egg',chicken:'kylling',beef:'storfe',pork:'svin',salmon:'laks',cod:'torsk',shrimp:'reke',prawn:'reke',potato:'potet',tomato:'tomat',onion:'løk',garlic:'hvitløk',lemon:'sitron',lime:'lime',orange:'appelsin',bread:'brød',flour:'mel',sugar:'sukker',salt:'salt',pepper:'pepper',oil:'olje',rice:'ris',pasta:'pasta',wine:'vin',beer:'øl',coffee:'kaffe',tea:'te',juice:'juice',water:'vann',glass:'glass',napkin:'serviett',lettuce:'salat',salad:'salat',carrot:'gulrot',cucumber:'agurk',mushroom:'sopp',strawberry:'jordbær',berry:'bær',ice:'is',chocolate:'sjokolade',yogurt:'yoghurt',ham:'skinke',bacon:'bacon',lamb:'lam',fish:'fisk',sauce:'saus',vinegar:'eddik',herb:'urt',basil:'basilikum',bun:'brød',syrup:'sirup',soda:'brus',spirit:'brennevin',vodka:'vodka',gin:'gin',rum:'rom'};
const searchNorm = t => String(t || '').toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
function searchWords(q){
  return searchNorm(q).split(/\s+/).filter(Boolean).map(w => {
    const base = w.length > 4 ? w.replace(/(ies|es|er|s|e)$/, '') : w;
    const en = SEARCH_EN[w] || SEARCH_EN[w.replace(/s$/, '')] || SEARCH_EN[w.replace(/es$/, '')] || SEARCH_EN[base];
    return [base, ...(en ? [searchNorm(en).replace(/(er|e)$/, '') || searchNorm(en)] : [])];
  });
}
function itemMatches(i, words){
  const hay = searchNorm([i.name, i.no, i.gtin, i.cat, i.group, SET().suppliers[i.sup]?.name].join(' '));
  return words.every(alts => alts.some(a => hay.includes(a)));
}
function vSvinn(){
  const items = getItems(); if (!UI.wDate) UI.wDate = C.today;
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  const sel = UI.wItem ? byId[UI.wItem] : null;
  const sq = UI.wSearch.trim().toLowerCase();
  const hits = sq && !sel ? (w => items.filter(i => itemMatches(i, w)))(searchWords(sq)).slice(0,8) : [];
  const list = [...S.waste].sort((a,b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts||0)-(a.ts||0));
  const ri = reasonInfo(UI.wReason);

  let h = `<div><h2>Avskrivning</h2><div class="muted">Registrer alt som kastes eller tas ut av lageret, samme dag: brekkasje, utgått dato, bedervet vare, feil i produksjon, R&amp;D (menytesting), personalmat og representasjon. Det trekkes fra lageret og viser hva som avskrives mest – og hvorfor.</div></div>` + roNote();
  h += `<div class="card grid" style="gap:14px" data-dtour="wnew"><h3>Ny avskrivning</h3>`;
  h += sel ? `<div class="row between note good" style="margin:0"><div><div class="iname">${esc(sel.name)}</div><div class="isub">${esc(supNm(sel.sup))} · ${esc(sel.no)} · ${esc(sel.unit)} · ${kr(sel.price)}/${esc(sel.unit)}</div></div><button class="btn sm" id="wClear">Bytt vare</button></div>`
    : `<label class="f">Hvilken vare?<input type="search" id="wSearch" placeholder="Skriv navn, f.eks. «melk» eller «vinglass»" value="${esc(UI.wSearch)}" autocomplete="off"></label>${hits.length?`<div class="card flush">${hits.map(i=>`<div class="countrow click" data-pick="${esc(i.id)}" style="grid-template-columns:1fr auto;cursor:pointer"><div><div class="iname">${esc(i.name)}</div><div class="isub">${esc(supNm(i.sup))} · ${esc(i.no)} · ${esc(i.stor)}</div></div><span class="muted">${esc(i.unit)}</span></div>`).join('')}</div>`:sq?`<div class="note warn small" style="margin:0"><div>${items.length ? `Fant ingen vare som passer «<span translate="no">${esc(UI.wSearch.trim())}</span>». Varenavnene står slik de er registrert, ofte på norsk som på fakturaen (f.eks. «EPLE» eller «MELK»). Prøv et annet ord eller varenummeret.` : 'Dere har ingen varer ennå. Legg inn varer under Varer eller med Kom i gang-veiviseren.'}${S.canManage || !MODE_API ? `<div class="row" style="margin-top:8px"><button class="btn sm" id="wNewItem">+ Legg til «<span translate="no">${esc(UI.wSearch.trim())}</span>» som ny vare</button>${items.length ? '' : '<button class="btn sm" data-go="komigang">Kom i gang</button>'}</div>` : ''}</div></div>`:''}`;
  h += `<div class="grid g2"><label class="f">Antall${sel?' ('+esc(sel.unit)+')':''}<input type="text" inputmode="decimal" id="wQty" value="${esc(UI.wQty)}" placeholder="f.eks. 2 eller 0,5"></label><label class="f">Dato<input type="date" id="wDate" value="${UI.wDate}"></label></div>
    <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Årsak<div class="chips">${WASTE_REASONS.map(r=>`<button class="chip ${reasonOf(UI.wReason)===r.k?'on':''}" data-reason="${esc(r.k)}">${esc(r.k)}</button>`).join('')}</div>${ri.t==='uttak'?'<span class="small" style="font-weight:400">Føres som uttak, ikke svinn (se merknad i oversikten).</span>':ri.t==='utvikling'?'<span class="small" style="font-weight:400">Føres som R&amp;D (produktutvikling), ikke svinn (se merknad i oversikten).</span>':''}</div>
    <label class="f">Kommentar${ri.k==='Annet'||ri.k==='Brekkasje'?' (hva skjedde?)':' (valgfritt)'}<input type="text" id="wComment" value="${esc(UI.wComment)}" placeholder="${ri.k==='Brekkasje'?'f.eks. mistet kasse ved varemottak':'f.eks. kjøleskap 2 for varmt'}"></label>
    <div class="row between"><span class="muted">${sel && num(UI.wQty) ? 'Verdi: <b>'+kr(num(UI.wQty)*sel.price)+'</b>' : ''}</span><span class="row" style="gap:10px">${!sel ? '<span class="small muted">Velg en vare fra lista først.</span>' : !(num(UI.wQty) > 0) ? '<span class="small muted">Skriv inn antall.</span>' : ''}<button class="btn primary lg" id="wSave" ${sel && num(UI.wQty) > 0 && S.canWrite ? '' : 'disabled'}>Registrer avskrivning</button></span></div></div>`;

  // ---------- oversikt ----------
  const per = UI.wPer || '30'; const [from, to] = wRange(per);
  const inP = S.waste.filter(w => w.date >= from && w.date <= to);
  const val = w => w.value || 0;
  const tot = inP.reduce((s,w) => s + val(w), 0);
  const utt = inP.filter(w => reasonInfo(w.reason).t === 'uttak'); const uttV = utt.reduce((s,w)=>s+val(w),0);
  const rd = inP.filter(w => reasonInfo(w.reason).t === 'utvikling'); const rdV = rd.reduce((s,w)=>s+val(w),0);
  const kassV = tot - uttV - rdV;
  const buy = S.orders.filter(o => o.status === 'mottatt' && o.deliveryDate >= from && o.deliveryDate <= to).reduce((s,o) => s + o.lines.reduce((a,l) => a + (l.recv != null ? l.recv : l.qty) * (l.price ?? byId[l.id]?.price ?? 0), 0), 0);
  const byR = {}; inP.forEach(w => { const k = reasonOf(w.reason); (byR[k] ??= {v:0, n:0}); byR[k].v += val(w); byR[k].n++; });
  const reasons = Object.entries(byR).sort((a,b) => b[1].v - a[1].v);
  const kass = inP.filter(w => reasonInfo(w.reason).t === 'kassert');
  const byI = {}; kass.forEach(w => { const x = (byI[w.itemId] ??= {v:0, q:0, n:0, r:{}}); x.v += val(w); x.q += w.qty || 0; x.n++; const k = reasonOf(w.reason); x.r[k] = (x.r[k]||0) + val(w); });
  const topI = Object.entries(byI).sort((a,b) => b[1].v - a[1].v).slice(0, 10);
  const byS = {}; kass.forEach(w => { const s = byId[w.itemId]?.cat || 'Ukjent'; byS[s] = (byS[s]||0) + val(w); });
  const cats = Object.entries(byS).sort((a,b) => b[1]-a[1]).slice(0, 8);
  const days = Math.round((new Date(to) - new Date(from === '0000-01-01' ? (S.waste.map(w=>w.date).sort()[0] || to) : from)) / 864e5) + 1;
  const monthly = days > 100;
  const bucket = d => monthly ? d.slice(0,7) : isoMon(d);
  const trend = {}; inP.forEach(w => { const b = bucket(w.date); trend[b] = (trend[b]||0) + val(w); });
  const tKeys = Object.keys(trend).sort().slice(-14); const tMax = Math.max(0, ...tKeys.map(k => trend[k]));
  const mainR = r => Object.entries(r).sort((a,b) => b[1]-a[1])[0]?.[0] || '';

  h += `<div class="row between" style="margin-top:6px"><h2 style="font-size:22px">Hva avskrives mest – og hvorfor</h2><button class="btn sm" id="wCsv" ${inP.length?'':'disabled'}>Last ned (CSV)</button></div>
    <div class="chips">${W_PERIODS.map(([k,l]) => `<button class="chip ${per===k?'on':''}" data-wper="${k}">${l}</button>`).join('')}</div>`;
  if (!inP.length){
    h += `<div class="card"><div class="empty">Ingen avskrivninger i perioden.</div></div>`;
  } else {
    const top = topI[0]; const topItem = top && byId[top[0]];
    const rK = reasons.filter(([k]) => reasonInfo(k).t === 'kassert');
    h += `<div class="grid g4">
      <div class="tile amber"><span class="lbl">Avskrevet</span><span class="big">${kr(tot)}</span><span class="small muted">${inP.length} registreringer</span></div>
      <div class="tile"><span class="lbl">Av varekjøp</span><span class="big">${pct(kassV, buy)}</span><span class="small muted">kassert ${kr(kassV)} av ${buy ? kr(buy) : 'ingen'} mottatt</span></div>
      <div class="tile"><span class="lbl">Største årsak</span><span class="big" style="font-size:22px">${rK.length ? esc(rK[0][0]) : '–'}</span><span class="small muted">${rK.length ? kr(rK[0][1].v) + ' · ' + pct(rK[0][1].v, kassV) + ' av kassert' : 'ikke noe kassert i perioden'}</span></div>
      <div class="tile"><span class="lbl">Mest avskrevne vare</span><span class="big" style="font-size:18px;line-height:1.2">${esc(topItem?.name || top?.[0] || '–')}</span><span class="small muted">${top ? kr(top[1].v) + ' · ' + esc(mainR(top[1].r)) : ''}</span></div></div>`;
    // tiltak
    const tips = [];
    const topK = reasons.find(([k]) => reasonInfo(k).t === 'kassert');
    if (topK) tips.push(`<b>${esc(topK[0])}</b> <span>står for ${pct(topK[1].v, kassV)} av det som kastes (${kr(topK[1].v)}).</span> <span>${esc(reasonInfo(topK[0]).tip || '')}</span>`);
    if (top && topItem){ const mr = mainR(top[1].r); tips.push(`<b translate="no">${esc(topItem.name)}</b> <span>er avskrevet ${top[1].n} ${top[1].n === 1 ? 'gang' : 'ganger'} (${q(top[1].q)} ${esc(topItem.unit)}). Hovedårsak:</span> <span>${esc(mr)}</span>.${mr === 'Utgått på dato' ? ` <span>Vurder lavere mållager eller mindre pakning.</span>${topItem.pack > 1 ? ` <span>Bestilles nå i pakninger à ${q(topItem.pack)}.</span>` : ''}` : ''}`); }
    if (buy && kassV / buy > 0.04) tips.push(`Kassert vare er ${pct(kassV, buy)} av varekjøpet i perioden. Mange kjøkken jobber mot under 3–4 %.`);
    h += `<div class="card"><h3 style="margin-bottom:8px">Hva kan gjøres</h3><ul class="wtips">${tips.map(t => `<li>${t}</li>`).join('')}</ul></div>`;
    const rMax = reasons[0][1].v;
    h += `<div class="grid g2" style="align-items:start">
      <div class="card"><h3 style="margin-bottom:10px">Etter årsak</h3>${reasons.map(([k,x]) => wbar(`${esc(k)}${reasonInfo(k).t==='uttak'?' <span class="pill p-tell" style="font-size:11px">uttak</span>':reasonInfo(k).t==='utvikling'?' <span class="pill p-behov" style="font-size:11px">R&amp;D</span>':''}`, x.v, rMax, `${kr(x.v)} <span class="muted">· ${pct(x.v, tot)} · ${x.n}×</span>`, reasonInfo(k).t)).join('')}</div>
      <div class="card"><h3 style="margin-bottom:10px">Kassert etter kategori</h3>${cats.length ? cats.map(([k,v]) => wbar(esc(k), v, cats[0][1], `${kr(v)} <span class="muted">· ${pct(v, kassV)}</span>`)).join('') : '<div class="empty">Ingenting kassert.</div>'}</div></div>`;
    h += `<div class="card"><h3 style="margin-bottom:10px">Utvikling per ${monthly ? 'måned' : 'uke'}</h3><div class="wtrend">${tKeys.map(k => `<div class="wtcol" title="${kr(trend[k])}"><span class="wtv">${trend[k] >= 1000 ? nf0.format(trend[k]/1000) + 'k' : nf0.format(trend[k])}</span><i style="height:${tMax ? Math.max(3, trend[k]/tMax*100) : 0}%"></i><span class="wtl">${monthly ? k.slice(5,7) + '.' + k.slice(2,4) : 'u. ' + fmtD(k)}</span></div>`).join('')}</div></div>`;
    h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Topp 10 kasserte varer</h3><div class="small muted">Sortert etter verdi i perioden. Personalmat, representasjon og R&amp;D er holdt utenfor.</div></div><div class="tblwrap"><table><thead><tr><th>Vare</th><th class="n">Ganger</th><th class="n">Antall</th><th>Hovedårsak</th><th class="n">Verdi</th><th class="n">Andel</th></tr></thead><tbody>${topI.map(([id, x]) => { const i = byId[id] || {name:id, unit:''}; const others = Object.entries(x.r).sort((a,b)=>b[1]-a[1]).slice(1,3).map(([k])=>k).join(', '); return `<tr class="click" data-item="${esc(id)}"><td><div class="iname">${esc(i.name)}</div><div class="isub">${esc(i.cat||'')}${i.stor?' · '+esc(i.stor):''}</div></td><td class="n">${x.n}</td><td class="n">${q(x.q)} ${esc(i.unit)}</td><td>${esc(mainR(x.r))}${others?`<div class="isub">også ${esc(others.toLowerCase())}</div>`:''}</td><td class="n"><b>${kr(x.v)}</b></td><td class="n">${pct(x.v, kassV)}</td></tr>`; }).join('') || '<tr><td colspan="6"><div class="empty">Ingenting kassert i perioden.</div></td></tr>'}</tbody></table></div></div>`;
    if (rdV > 0) h += `<div class="note info small"><div><b>R&amp;D (menytesting)</b> <b>(${kr(rdV)})</b> <span>er planlagt bruk til utvikling av nye retter og drinker, ikke svinn, og er holdt utenfor «av varekjøp». Varer brukt til produktutvikling i egen virksomhet regnes normalt som varekostnad (ikke uttak), men spises testrettene av ansatte, kan det være personalmat. Avklar bokføringen med regnskapsfører – CSV-filen skiller kassert, R&amp;D og uttak.</span></div></div>`;
    if (uttV > 0) h += `<div class="note info small"><div><b>Personalmat og representasjon</b> <b>(${kr(uttV)})</b> <span>er uttak, ikke svinn, og er holdt utenfor «av varekjøp». Det er ikke fradrag for inngående mva på kost til ansatte og representasjon (mval. § 8-3 første ledd bokstav d og e), og varer som tas fra lageret til dette kan utløse uttaksmerverdiavgift (mval. § 3-21). Avklar bokføringen med regnskapsfører – CSV-filen skiller kassert og uttak.</span></div></div>`;
  }
  h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Siste registreringer</h3></div>${list.length?`<div class="tblwrap"><table><thead><tr><th>Dato</th><th>Vare</th><th class="n">Antall</th><th>Årsak</th><th class="n">Verdi</th><th></th></tr></thead><tbody>${list.slice(0,60).map(w=>{ const i = byId[w.itemId]||{name:w.itemId,unit:''}; return `<tr><td>${fmtDL(w.date)}</td><td><div class="iname">${esc(i.name)}</div>${w.comment||w.by?`<div class="isub">${esc(w.comment||'')}${w.comment&&w.by?' · ':''}${w.by?'<span translate="no">'+esc(w.by)+'</span>':''}</div>`:''}</td><td class="n">${q(w.qty)} ${esc(i.unit)}</td><td>${esc(reasonOf(w.reason))}</td><td class="n">${kr(w.value)}</td><td class="n"><button class="btn sm danger" data-wdel="${w.id}" aria-label="Slett" ${ro()}>Slett</button></td></tr>`; }).join('')}</tbody></table></div>`:'<div class="empty">Ingen avskrivninger registrert ennå.</div>'}</div>`;
  $('#view').innerHTML = h;
  const ws = $('#wSearch'); if (ws) ws.oninput = e => { UI.wSearch = e.target.value; render(); };
  document.querySelectorAll('[data-pick]').forEach(d => d.onclick = () => { UI.wItem = d.dataset.pick; UI.wSearch = ''; render(); setTimeout(()=>{ const x=$('#wQty'); x && x.focus(); },0); });
  const wc = $('#wClear'); if (wc) wc.onclick = () => { UI.wItem = null; render(); };
  const wn = $('#wNewItem'); if (wn) wn.onclick = () => newItemModal({name: UI.wSearch.trim()}, id => { UI.wItem = id; UI.wSearch = ''; render(); });
  document.querySelectorAll('#view [data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  $('#wQty').oninput = e => { UI.wQty = e.target.value; render(); };
  $('#wDate').onchange = e => { UI.wDate = e.target.value; };
  $('#wComment').oninput = e => { UI.wComment = e.target.value; };
  document.querySelectorAll('[data-reason]').forEach(b => b.onclick = () => { UI.wReason = b.dataset.reason; render(); });
  document.querySelectorAll('[data-wper]').forEach(b => b.onclick = () => { UI.wPer = b.dataset.wper; render(); });
  $('#wSave').onclick = async () => { const qty = num(UI.wQty); await store.put('waste', uid(), {date:UI.wDate||C.today, itemId:sel.id, qty, reason:reasonOf(UI.wReason), type:reasonInfo(UI.wReason).t, comment:UI.wComment, value:Math.round(qty*sel.price*100)/100, by:S.me?.name||S.me?.email||'', ts:Date.now()}); toast(`Avskrevet: ${nf1.format(qty)} ${sel.unit} ${sel.name}`); UI.wItem=null; UI.wQty=''; UI.wComment=''; render(); };
  const cv = $('#wCsv'); if (cv) cv.onclick = () => download(`avskrivning-${from === '0000-01-01' ? 'alle' : from}-${to}.csv`, csv([['Dato','Leverandør','Varenr','Vare','Kategori','Antall','Enhet','Årsak','Type','Verdi eks. mva','Kommentar','Registrert av'], ...inP.sort((a,b)=>a.date<b.date?-1:1).map(w => { const i = byId[w.itemId]||{}; return [w.date,i.sup,i.no,i.name,i.cat,w.qty,i.unit,reasonOf(w.reason),reasonInfo(w.reason).t==='uttak'?'Uttak':reasonInfo(w.reason).t==='utvikling'?'R&D':'Kassert',w.value,w.comment||'',w.by||'']; })]));
  document.querySelectorAll('[data-wdel]').forEach(b => b.onclick = () => confirmBox('Slette registreringen?', 'Varen legges tilbake i beregnet beholdning.', 'Slett', () => store.del('waste', b.dataset.wdel)));
  bindItemRows();
}

/** Varer: varelisten med beholdning, og varetellingen som egen fane */
function vVarerSide(){
  const tab = UI.vTab === 'telling' ? 'telling' : 'varer';
  if (tab === 'telling') vTelling(); else vVarer();
  const draft = S.counts.find(c => c.status === 'pågår');
  const pausedC = !draft && S.counts.some(c => c.status === 'pause');
  const nav = `<div class="chips vt-nav" role="tablist" aria-label="Varer" style="margin-bottom:4px"><button class="chip ${tab==='varer'?'on':''}" role="tab" aria-selected="${tab==='varer'}" data-vtab="varer">Varer og beholdning</button><button class="chip ${tab==='telling'?'on':''}" role="tab" aria-selected="${tab==='telling'}" data-vtab="telling">Varetelling${draft ? ' <span class="pill p-tell" style="margin-left:4px">pågår</span>' : pausedC ? ' <span class="pill p-snart" style="margin-left:4px">pause</span>' : ''}</button></div>`;
  $('#view').insertAdjacentHTML('afterbegin', nav);
  document.querySelectorAll('[data-vtab]').forEach(b => b.onclick = () => { UI.vTab = b.dataset.vtab; $('#main').scrollTop = 0; render(); });
}
function vVarer(){
  const nOut = C.items.filter(r => r.discontinued).length;
  let rows = UI.vStatus === 'utgatt' ? C.items.filter(r => r.discontinued) : C.items.filter(r => !r.discontinued);
  // Søk: hvert ord må finnes i vare, varenr., leverandør, kategori, lagertype eller enhet
  const setV = SET(); const toksV = SUP_SEARCH_NORM(UI.vSearch).split(/\s+/).filter(Boolean);
  if (toksV.length) rows = rows.filter(r => { const hay = SUP_SEARCH_NORM([r.name, r.no, r.sup, setV.suppliers[r.sup]?.name, catLabel(catOf(r).group, catOf(r).cat), r.stor, r.unit, r.area].join(' ')); return toksV.every(t => hay.includes(t)); });
  if (UI.vAlt === 'flere') rows = rows.filter(r => altsFor(r).length);
  else if (UI.vAlt === 'billigere') rows = rows.filter(r => cheaperAlt(r));
  if (UI.vSup) rows = rows.filter(r => r.sup === UI.vSup);
  if (UI.vStore) rows = rows.filter(r => r.stor === UI.vStore);
  if (UI.vGroup) rows = rows.filter(r => catOf(r).group === UI.vGroup);
  const noCat = r => !catOf(r).cat || !STORES.includes(r.stor);
  if (UI.vStatus === 'svinn') rows = rows.filter(r => r.wasteRisk); else if (UI.vStatus === 'nocat') rows = rows.filter(noCat); else if (UI.vStatus && UI.vStatus !== 'utgatt') rows = rows.filter(r => r.status === UI.vStatus);
  const key = UI.vSort, dir = UI.vDir;
  const get = r => key==='cover' ? (r.cover ?? 1e9) : key==='name' ? r.name : r[key];
  rows = [...rows].sort((a,b) => { const x = get(a), y = get(b); return (typeof x === 'string' ? x.localeCompare(y,'nb') : x - y) * dir; });
  const th = (k,l,n) => `<th class="sort ${n?'n':''}" data-sort="${k}">${l}${UI.vSort===k?(UI.vDir>0?' ▲':' ▼'):''}</th>`;
  const vView = (UI.vView || (innerWidth < 700 ? 'kort' : 'liste')) === 'kort' ? 'kort' : 'liste';
  let h = `<div class="row between"><div><h2>Varer og beholdning</h2><div class="muted">${rows.length} av ${C.items.length} varer · trykk på en vare for detaljer og innstillinger</div></div><div class="row"><button class="btn" id="vNew" ${roM()}>Importer varer</button><button class="btn primary" id="vNew1" ${roM()}>+ Ny vare</button></div></div>`;
  h += itemAddOptionsHtml(C.items.length);
  const nNoSupV = C.items.filter(r => isNoSup(r.sup)).length;
  if (nNoSupV) h += `<div class="note warn"><div><b>${nNoSupV} <span>varer uten leverandør.</span></b> <span>Koble dem til riktig leverandør, så kommer de med i bestillingsforslag og fakturakontroll. Restoq foreslår leverandør ut fra fakturaene dere har registrert.</span></div>${S.canManage || !MODE_API ? '<button class="btn primary" data-supmatch>Koble til leverandør</button>' : ''}</div>`;
  const nNoEan = MODE_API && S.canManage ? getItems().filter(i => !i.gtin && !(i.gtinAlt || []).length && !isNoSup(i.sup)).length : 0;
  if (nNoEan) h += `<div class="note small" data-eansug-note><div>${nNoEan} <span>${nNoEan === 1 ? 'vare mangler strekkode (EAN).' : 'varer mangler strekkode (EAN).'}</span> <span>Restoq kan foreslå strekkoder fra den felles EAN-databasen, ut fra varenavn og størrelse.</span> <button class="btn sm" data-eansug>Finn strekkoder</button></div></div>`;
  h += `<div class="card grid" style="gap:10px" data-dtour="vlist"><input type="search" id="vSearch" placeholder="Søk på vare, varenr., leverandør, kategori eller lagertype" value="${esc(UI.vSearch)}" aria-label="Søk i varekartoteket">
    <div class="row"><div class="chips"><button class="chip ${!UI.vStatus?'on':''}" data-vs="">Alle</button>${['bestill','snart','ok','tell','behov'].map(s=>`<button class="chip ${UI.vStatus===s?'on':''}" data-vs="${s}">${STATUS[s][0]}</button>`).join('')}<button class="chip ${UI.vStatus==='svinn'?'on':''}" data-vs="svinn">Svinnrisiko</button>${nOut ? `<button class="chip ${UI.vStatus==='utgatt'?'on':''}" data-vs="utgatt">Ute av sortiment (${nOut})</button>` : ''}${C.items.some(noCat) ? `<button class="chip need ${UI.vStatus==='nocat'?'on':''}" data-vs="nocat">Mangler kategori/lager (${C.items.filter(noCat).length})</button>` : ''}</div>
    <select id="vSup" style="width:auto"><option value="">Alle leverandører</option>${Object.keys(SET().suppliers).sort((a,b)=>(SET().suppliers[a].name||a).localeCompare(SET().suppliers[b].name||b,'nb')).map(c=>`<option value="${esc(c)}" translate="no" ${UI.vSup===c?'selected':''}>${esc(SET().suppliers[c].name || c)}</option>`).join('')}</select>
    <select id="vGroup" style="width:auto"><option value="">Alle kategorier</option>${CATS().map(g => `<option value="${esc(g.name)}" ${UI.vGroup===g.name?'selected':''}>${esc(g.name)}</option>`).join('')}</select>${S.canManage || !MODE_API ? '<button class="btn sm" id="vCats" title="Hovedkategorier og underkategorier for innkjøp">Kategorier</button>' : ''}
    <select id="vStore" style="width:auto"><option value="">Alle lager</option>${STORES.map(s=>`<option value="${s}" ${UI.vStore===s?'selected':''}>${s}</option>`).join('')}</select>
    <select id="vAlt" style="width:auto" aria-label="Andre leverandører"><option value="">Alle varer</option><option value="flere" ${UI.vAlt==='flere'?'selected':''}>Finnes hos flere leverandører (${C.items.filter(r => !r.discontinued && altsFor(r).length).length})</option><option value="billigere" ${UI.vAlt==='billigere'?'selected':''}>Billigere hos annen leverandør (${C.items.filter(r => !r.discontinued && cheaperAlt(r)).length})</option></select>
    <div class="chips" role="group" aria-label="Visning"><button class="chip ${vView==='liste'?'on':''}" data-vview="liste">Liste</button><button class="chip ${vView==='kort'?'on':''}" data-vview="kort">Kort</button></div></div>
    ${UI.vAlt === 'billigere' ? (() => { const t = altSaveTotals(); return t.month >= 1 ? `<div class="note ok small" style="margin:0"><div><b>Mulig besparelse: ca. ${kr(t.month)} per måned · ${kr(t.year)} per år</b> <span>ved å kjøpe disse varene hos leverandøren som har dem billigst.</span></div></div>` : ''; })() : ''}<div class="small muted"><b>${rows.length}</b> <span>av</span> ${C.items.length} <span>varer</span>${UI.vSearch || UI.vSup || UI.vStore || UI.vGroup || UI.vStatus || UI.vAlt ? ` · <a href="#" id="vClear">Nullstill</a>` : ''}</div></div>`;
  if (vView === 'kort') h += rows.length ? `<div class="grid g3 vcards">${rows.map(itemCardHtml).join('')}</div>` : '<div class="card"><div class="empty">Ingen varer passer filteret.</div></div>';
  else h += `<div class="card flush"><div class="tblwrap" style="max-height:calc(100vh - 330px)"><table><thead><tr>${th('name','Vare')}<th>Status</th>${th('stockNow','Har nå',1)}${th('open','Åpne ordre',1)}${th('usageWeek','Bruk/uke',1)}${th('cover','Holder')}<th>Tom ca.</th>${th('sugg','Forslag',1)}${th('value','Verdi',1)}</tr></thead><tbody>
    ${rows.map(r => `<tr class="click" data-item="${esc(r.id)}"><td><div class="iname">${esc(r.name)}</div><div class="isub"><span translate="no">${esc(supNm(r.sup))}</span> · ${esc(r.no)} · ${catOf(r).cat ? esc(catLabel(catOf(r).group, catOf(r).cat)) : '<span class="need">velg kategori</span>'} · ${STORES.includes(r.stor) ? esc(r.stor) : '<span class="need">velg lager</span>'} · ${esc(r.unit)}${r.wasteRisk?' · <span style="color:var(--amber);font-weight:600">bruk først</span>':''}${r.discontinued?' · <span class="pill p-behov">Ute av sortiment</span>':''}${altHtml(r)}</div></td><td>${pill(r.status)}</td><td class="n">${r.countDate?q(r.stockNow):'–'}</td><td class="n">${r.open?q(r.open):''}</td><td class="n">${q(r.usageWeek)}</td><td><div class="row" style="gap:8px;flex-wrap:nowrap">${r.countDate?coverBar(r):''}<span class="tab">${r.countDate?coverTxt(r):''}</span></div></td><td>${r.countDate&&r.runsOut?fmtD(r.runsOut):''}</td><td class="n">${r.sugg?'<b>'+q(r.sugg)+'</b>':''}</td><td class="n">${r.countDate?kr(r.value):''}</td></tr>`).join('') || '<tr><td colspan="9"><div class="empty">Ingen varer passer filteret.</div></td></tr>'}
  </tbody></table></div></div>`;
  $('#view').innerHTML = h;
  $('#vSearch').oninput = e => { UI.vSearch = e.target.value; const pos = e.target.selectionStart; render(); const n = $('#vSearch'); if (n){ n.focus(); n.setSelectionRange(pos, pos); } };
  document.querySelectorAll('[data-eansug]').forEach(b => b.onclick = () => eanSuggestModal());
  document.querySelectorAll('[data-supmatch]').forEach(b => b.onclick = () => supMatchModal());
  document.querySelectorAll('[data-vs]').forEach(b => b.onclick = () => { UI.vStatus = b.dataset.vs; render(); });
  $('#vSup').onchange = e => { UI.vSup = e.target.value; render(); };
  $('#vStore').onchange = e => { UI.vStore = e.target.value; render(); };
  $('#vGroup').onchange = e => { UI.vGroup = e.target.value; render(); };
  $('#vAlt').onchange = e => { UI.vAlt = e.target.value; render(); };
  document.querySelectorAll('[data-vview]').forEach(b => b.onclick = () => { UI.vView = b.dataset.vview; render(); });
  const vcl = $('#vClear'); if (vcl) vcl.onclick = e => { e.preventDefault(); UI.vSearch = ''; UI.vSup = ''; UI.vStore = ''; UI.vGroup = ''; UI.vStatus = ''; UI.vAlt = ''; render(); };
  bindItemAddOptions();
  const vc = $('#vCats'); if (vc) vc.onclick = () => categoriesModal(() => render());
  document.querySelectorAll('[data-sort]').forEach(t => t.onclick = () => { const k = t.dataset.sort; if (UI.vSort === k) UI.vDir *= -1; else { UI.vSort = k; UI.vDir = k==='name'||k==='cover' ? 1 : -1; } render(); });
  $('#vNew').onclick = addItemsModal;
  $('#vNew1').onclick = () => newItemModal();
  bindItemRows();
}
/** Billigste annen leverandør for samme vare, hvis den er minst 2 % billigere (sammenlignbar pris). */
function cheaperAlt(r){
  if (!r.price) return null; let best = null;
  altsFor(r).forEach(o => { if (!o.price) return; const c = comparePrice(r, r.price, o); if (c.d != null && c.d < -2 && (!best || c.d < best.d)) best = {o, d: c.d, eq: c.eq}; });
  return best;
}
/** Mulig besparelse per måned ved å kjøpe varen hos billigste alternativ (prisforskjell × forbruk per måned) */
function altSaveMonth(r){ const c = cheaperAlt(r); return c ? Math.max(0, r.price - (c.eq || 0)) * (r.usageWeek || 0) * 52 / 12 : 0; }
function altSaveTotals(){ const its = C.items.filter(r => !r.discontinued && r.price && cheaperAlt(r)); const m = its.reduce((a, r) => a + altSaveMonth(r), 0); return {n: its.length, month: m, year: m * 12}; }
function altHtml(r){
  const alts = altsFor(r); if (!alts.length) return '';
  const ch = cheaperAlt(r); const set = SET();
  return ` · <span class="altbadge" title="Samme vare finnes hos ${alts.map(o => esc(set.suppliers[o.sup]?.name || o.sup)).join(', ')}">${alts.length + 1} leverandører</span>`
    + (ch ? ` <span class="pill p-cheap" title="Sammenlignbar pris ${kr(ch.eq)} mot ${kr(r.price)}${altSaveMonth(r) >= 1 ? ' · ca. ' + kr(altSaveMonth(r) * 12) + ' per år' : ''}">Billigere hos <span translate="no">${esc(set.suppliers[ch.o.sup]?.name || ch.o.sup)}</span> ${nf0.format(ch.d)} %${altSaveMonth(r) >= 1 ? ` · sparer ca. ${kr(altSaveMonth(r))}/mnd` : ''}</span>` : '');
}
function itemCardHtml(r){
  const c = catOf(r);
  return `<div class="card grid click vcard" data-item="${esc(r.id)}" style="gap:6px"><div class="row between" style="align-items:flex-start;flex-wrap:nowrap"><div><div class="iname" translate="no">${esc(r.name)}</div><div class="isub" translate="no">${esc(SET().suppliers[r.sup]?.name || r.sup)} · ${esc(r.no)}</div></div>${pill(r.status)}</div>
    <div class="isub">${c.cat ? esc(catLabel(c.group, c.cat)) : '<span class="need">velg kategori</span>'} · ${STORES.includes(r.stor) ? esc(r.stor) : '<span class="need">velg lager</span>'} · ${esc(r.unit)}${r.discontinued ? ' · <span class="pill p-behov">Ute av sortiment</span>' : ''}</div>
    <dl class="kv"><dt>Har nå</dt><dd>${r.countDate ? q(r.stockNow) + ' ' + esc(r.unit) : '–'}${r.countDate && r.cover != null ? ' · <span class="muted">' + coverTxt(r) + '</span>' : ''}</dd>${r.price ? `<dt>Pris</dt><dd>${kr(r.price)}<span translate="no">/${esc(r.unit)}</span></dd>` : ''}${r.sugg ? `<dt>Forslag</dt><dd><b>${q(r.sugg)}</b></dd>` : ''}${r.countDate && r.value ? `<dt>Verdi</dt><dd>${kr(r.value)}</dd>` : ''}</dl>
    ${altsFor(r).length ? `<div class="small">${altHtml(r).replace(/^ · /, '')}</div>` : ''}</div>`;
}
/** «Legg til varer» – samme oppsett som for leverandører */
function itemAddOptionsHtml(nItems){
  if (!S.canManage || PL_ONLY) return '';
  const ai = !!S.features?.readInvoice; const ac = (S.integrations || {}).accounting || {};
  const opt = (icon, title, text, btn) => `<div class="supadd-opt"><div class="supadd-h"><span class="supadd-ic" aria-hidden="true">${icon}</span><b>${title}</b></div><div class="small muted">${text}</div><div class="supadd-btn">${btn}</div></div>`;
  const opts = [
    opt('✍️', 'Skriv inn selv', 'Én vare om gangen: navn, leverandør, pris, enhet, lagertype og kategori.', `<button class="btn primary" id="iaManual">+ Ny vare</button>`),
    opt('📄', 'Les fra faktura', ai ? 'Last opp en faktura (PDF, bilde eller EHF). Claude leser varelinjene og prisene, og du godkjenner før de lagres.' : 'Registrer fakturaen og varelinjene manuelt. Automatisk lesing er ikke slått på.', `<button class="btn" id="iaInv">Velg faktura</button>`),
    ai && ac.available ? opt('🔗', 'Hent fra Tripletex', ac.connected ? 'Henter leverandørfakturaene fra de siste ukene med varelinjer. Du velger hva som skal med.' : 'Koble til Tripletex, så hentes varene fra de bokførte fakturaene.', ac.connected ? `<button class="btn" id="iaTtx">Hent fra Tripletex</button>` : `<button class="btn" data-go="oppsett:integrasjoner">Koble til Tripletex</button>`) : '',
    opt('📊', 'Fra vareliste (Excel/CSV)', 'Importer en hel vareliste. Last ned malen hvis du vil ha riktige kolonner. Leverandører som mangler, opprettes.', `<button class="btn" id="iaSheet">Importer vareliste</button><div class="small" style="text-align:center;margin-top:6px"><a href="/restoq-varemal.xlsx" download>Last ned Excel-mal</a></div>`),
  ].filter(Boolean);
  return `<details class="card supadd" data-dtour="itemadd" ${nItems < 10 ? 'open' : ''}><summary><b>Legg til varer</b> <span class="small muted">· ${opts.length} måter</span></summary><div class="supadd-grid">${opts.join('')}</div><div class="small muted">Varer opprettes også når du registrerer fakturaer under Varemottak og kontroll, og når du teller en vare som ikke finnes fra før.</div></details>`;
}
function bindItemAddOptions(){
  const m = $('#iaManual'); if (m) m.onclick = () => newItemModal();
  const i = $('#iaInv'); if (i) i.onclick = () => S.features?.readInvoice ? itemsFromInvoiceModal() : invoiceModal();
  const t = $('#iaTtx'); if (t) t.onclick = () => { wzOpenAt(1); wzTtxModal(); };
  const sh = $('#iaSheet'); if (sh) sh.onclick = () => importItemsModal();
}
function bindItemRows(){ document.querySelectorAll('[data-item]').forEach(el => el.onclick = e => { if (e.target.closest('button,input')) return; itemDrawer(el.dataset.item); }); }

/* ---- Manuell bestandsendring: bare leder, signeres med passord og logges ---- */
function adjustCardHtml(r){
  const list = (S.adjust || []).filter(a => a.itemId === r.id).sort((a, b) => (b.ts||0) - (a.ts||0));
  if (!S.canManage && !list.length) return '';
  return `<div class="card grid" style="gap:10px"><div class="row between"><h3>Manuell bestand</h3>${S.canManage && S.canWrite ? '<button class="btn" id="iAdj">Endre bestand</button>' : ''}</div>
    <div class="small muted">Brukes når bestanden er feil og det ikke passer å telle hele lageret. Endringen signeres med passordet ditt og logges. Den nye bestanden gjelder fram til neste telling.</div>
    ${list.length ? `<div class="tblwrap" style="max-height:220px"><table><thead><tr><th>Dato</th><th class="n">Fra</th><th class="n">Til</th><th>Hvorfor</th><th>Signert av</th></tr></thead><tbody>${list.map(a => `<tr><td>${fmtDL(a.date)}</td><td class="n">${a.prev != null ? q(a.prev) : '–'}</td><td class="n"><b>${q(a.qty)}</b></td><td>${esc(a.reason)}</td><td class="small" translate="no">${esc(a.byName || a.by)}<div class="isub">${new Date(a.at).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}</div></td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
}
function adjustModal(id){
  const r = C.items.find(x => x.id === id); if (!r) return;
  const cur = r.countDate ? Math.round(r.stockNow * 100) / 100 : null;
  modal(`<h3>Endre bestand</h3>
    <div><b translate="no">${esc(r.name)}</b> <span class="muted small" translate="no">· ${esc(supNm(r.sup))} · ${esc(r.no)}</span></div>
    <div class="small"><span>Beregnet bestand nå:</span> <b>${cur != null ? q(cur) + ' ' + esc(r.unit) : '–'}</b></div>
    <div class="grid g2"><label class="f"><span>Ny bestand</span> (${esc(r.unit)})<input type="text" inputmode="decimal" id="adjQty" autocomplete="off"></label><label class="f">Gjelder fra<input type="date" id="adjDate" value="${C.today}" max="${C.today}"></label></div>
    <label class="f">Hvorfor endres bestanden?<input type="text" id="adjWhy" maxlength="500" placeholder="F.eks. funnet på kjølelager, feil i telling"></label>
    <div class="note small"><div>Når du lagrer, ber Restoq om passordet ditt. Endringen logges med navn, tidspunkt, gammel og ny bestand.</div></div>
    <div id="adjMsg"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="adjOk">Signer og lagre</button></div>`, m => {
    setTimeout(() => m.querySelector('#adjQty').focus(), 50);
    m.querySelector('#adjOk').onclick = async () => {
      const qty = num(m.querySelector('#adjQty').value.replace(/\s/g, '')), why = m.querySelector('#adjWhy').value.trim(), date = m.querySelector('#adjDate').value || C.today;
      const msg = t => m.querySelector('#adjMsg').innerHTML = `<div class="note warn small"><div>${esc(t)}</div></div>`;
      if (qty == null || qty < 0){ msg('Skriv inn ny bestand (0 eller mer).'); return; }
      if (why.length < 3){ msg('Skriv hvorfor bestanden endres.'); return; }
      const b = m.querySelector('#adjOk'); b.disabled = true;
      try {
        const res = await withPassword(password => api('POST', '/api/stock-adjust', {itemId: r.id, name: r.name, unit: r.unit, qty, prev: cur, reason: why, date, password}), {sign: true});
        (S.adjust = S.adjust || []).push(res.adjust); closeModal(); render(); itemDrawer(id); toast('Bestanden er endret og signert.');
      } catch(e){ if (document.body.contains(m)) { msg(e.message || 'Kunne ikke lagre.'); b.disabled = false; } else toast(e.message || 'Kunne ikke lagre.'); }
    };
  });
}
function itemDrawer(id){
  const r = C.items.find(x => x.id === id); if (!r) return;
  const set = SET(); const sp = set.suppliers[r.sup] || {};
  const srcTxt = {manuell:'manuelt satt forbruk', telling:'faktisk forbruk fra siste to tellinger', innkjøp:'innkjøp siste 13 uker (regnskap)'}[r.usageSource];
  const html = `<div class="row between"><div><div class="small muted"><span translate="no">${esc(supNm(r.sup))}</span> · varenr ${esc(r.no)}</div><h2 translate="no">${esc(r.name)}</h2></div><button class="btn" data-close>Lukk</button></div>
    <div class="row">${pill(r.status)}${r.wasteRisk?'<span class="pill p-svinn">Svinnrisiko</span>':''}<span class="muted small">${esc(catLabel(catOf(r).group, catOf(r).cat))} · ${esc(r.stor)} · ${esc(r.area)}</span></div>
    <div class="grid g2"><div class="tile"><span class="lbl">Har nå (beregnet)</span><span class="big">${r.countDate?q(r.stockNow):'–'} <span style="font-size:16px">${esc(r.unit)}</span></span></div><div class="tile"><span class="lbl">Holder</span><span class="big">${r.countDate?coverTxt(r):'–'}</span><span class="small muted">${r.runsOut&&r.countDate?'tom ca. '+fmtDL(r.runsOut):''}</span></div></div>
    <div class="card"><h3 style="margin-bottom:8px">Slik er tallet regnet</h3>${r.countDate ? `<div class="calc">
      ${r.adjusted ? `<span><span>Satt manuelt</span> ${fmtDL(r.countDate)} <span translate="no">(${esc(r.adjusted.byName || r.adjusted.by)})</span></span>` : `<span>Talt ${fmtDL(r.countDate)}</span>`}<span class="num">${q(r.stockAtCount)}</span>
      <span>− Avskrevet siden telling</span><span class="num">${q(r.wasteSince)}</span>
      <span>− Forbruk ${r.daysSince} dager (${q(r.usageWeek)}/uke)</span><span class="num">${q(r.usedSince)}</span>
      <span>+ Mottatt siden telling</span><span class="num">${q(r.rcvSince)}</span>
      <span class="tot">= Har nå</span><span class="tot num">${q(r.stockNow)}</span>
      <span>+ Åpne bestillinger</span><span class="num">${q(r.open)}</span>
      <span class="tot">= Tilgjengelig</span><span class="tot num">${q(r.avail)}</span></div>` : '<div class="muted">Ikke talt ennå. Tell varen for å få beholdning.</div>'}
      <div class="small muted" style="margin-top:10px">Forbruk/uke bygger på ${srcTxt}${r.usageSource!=='manuell'?`, skalert til forventet matsalg ${kr(C.sales)}/uke`:''}. ${esc(r.stor)} fylles opp hver ${q(r.cycle)}. dag (${esc(FREQ_TXT[r.stor]||'')}${r.cycle > r.freq ? ', begrenset av leverandørens leveringsrytme' : ''}). Varen kommer på forslag når tilgjengelig er under ${q(r.reorderPoint)} (forbruk fram til neste levering + sikkerhet). Da bestilles det opp til mållageret: forbruk per dag × ${q(r.horizon)} dager (${q(r.cycle)} syklus + ${sp.lead} ledetid + ${sp.safety} sikkerhet${r.shelf && r.shelf < (r.cycle+sp.lead+sp.safety) ? ', begrenset av holdbarhet '+r.shelf+' d' : ''}) = ${q(r.target)}, rundet opp til pakning ${q(r.pack)}. Forslag nå: <b>${q(r.sugg)}</b>.</div></div>
    <div class="card"><dl class="kv"><dt>Pris</dt><dd>${kr(r.price)} per ${esc(r.unit)} eks. mva</dd><dt>Kjøpt 13 uker</dt><dd>${q(r.b13)} ${esc(r.unit)} · ${r.ndel||0} leveranser</dd><dt>Sist levert</dt><dd>${fmtDL(r.last)}</dd><dt>Tidligste utløp</dt><dd>${r.expiry?fmtDL(r.expiry)+' ('+r.daysToExp+' d)':'–'}</dd></dl></div>
    ${altsFor(r).length ? `<div class="card"><h3 style="margin-bottom:8px">Samme vare hos andre leverandører</h3><table><tbody>${altsFor(r).map(o => { const c = comparePrice(r, r.price, o); const d = c.d; return `<tr><td><div class="iname">${esc(o.name)}</div><div class="isub" translate="no">${esc(set.suppliers[o.sup]?.name||o.sup)} · ${esc(o.no)}</div></td><td class="n"><b>${kr(o.price)}</b>/${esc(o.unit)}${c.note?`<div class="isub">${c.note}</div>`:''}${d!=null&&Math.abs(d)>=0.5?`<div class="isub" style="color:${d<0?'var(--green)':'var(--red)'}">${d>0?'+':''}${nf1.format(d)} %</div>`:''}</td><td class="n"><button class="btn sm" data-notsame="${esc(o.id)}" ${roM()}>Ikke samme vare</button></td></tr>`; }).join('')}</tbody></table><div class="small muted" style="margin-top:6px">Funnet automatisk ut fra varenavn, størrelse og strekkode.</div></div>` : ''}
    ${adjustCardHtml(r)}
    <div class="card grid" style="gap:12px"><h3>Innstillinger for varen</h3>
      <div class="grid g2"><label class="f">Pakningsstørrelse (minste bestilling)<input type="text" inputmode="decimal" id="iPack" value="${String(r.pack).replace('.',',')}"></label><label class="f">Holdbarhet (dager)<input type="text" inputmode="numeric" id="iShelf" value="${r.shelf??''}"></label></div>
      <label class="f">Manuelt forbruk per uke (${esc(r.unit)}) – tomt = automatisk<input type="text" inputmode="decimal" id="iMan" value="${r.manual!=null&&r.manual!==''?String(r.manual).replace('.',','):''}" placeholder="Bruk ved ny rett, event o.l."></label>
      <div class="grid g2"><label class="f">Kategori<select id="iCat" class="sug">${catOptions(catOf(r).group, catOf(r).cat)}</select></label><label class="f">Lager<select id="iStor" class="sug">${storOptions(r.stor)}</select></label></div>
      <label class="row" style="gap:10px;font-weight:600"><input type="checkbox" id="iAct" ${r.active?'checked':''} style="width:22px;height:22px"> Aktiv i planlegging (får bestillingsforslag)</label>
      ${r.discontinued ? `<div class="note warn"><div><b>Ute av sortiment</b>${r.discontinuedAt ? ` <span>siden ${fmtDL(String(r.discontinuedAt).slice(0,10))}</span>` : ''}${r.discontinuedBy ? ` <span translate="no">(${esc(r.discontinuedBy)})</span>` : ''}. <span>Varen telles ikke og får ikke bestillingsforslag.</span></div><button class="btn" id="iIn" ${ro()}>Ta inn i sortimentet igjen</button></div>` : ''}
      <div class="row" style="justify-content:flex-end">${r.discontinued ? '' : `<button class="btn" id="iOut" ${ro()} title="Varen føres ikke lenger">Ta ut av sortimentet</button>`}<button class="btn danger" id="iDel" ${roM()}>Slett vare</button><button class="btn primary" id="iSave" ${roM()}>Lagre endringer</button></div></div>`;
  drawer(html, d => {
    const ab = d.querySelector('#iAdj'); if (ab) ab.onclick = () => adjustModal(id);
    bindCatStor(d, '#iCat', '#iStor');
    d.querySelector('#iSave').onclick = async () => {
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {};
      const o = cfg.ov[id] || (r.custom ? {} : {});
      o.pack = num(d.querySelector('#iPack').value) || 1; o.shelf = num(d.querySelector('#iShelf').value); const m = num(d.querySelector('#iMan').value); o.manual = m == null ? null : m;
      o.active = d.querySelector('#iAct').checked; o.stor = d.querySelector('#iStor').value; Object.assign(o, splitCat(d.querySelector('#iCat').value));
      cfg.ov[id] = {...(cfg.ov[id]||{}), ...o};
      await saveItemCfg(cfg); closeLayer(); toast('Varen er oppdatert.');
    };
    d.querySelectorAll('[data-notsame]').forEach(b => b.onclick = async () => { const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {}; const o = cfg.ov[id] || {}; o.notSame = [...new Set([...(o.notSame||[]), b.dataset.notsame])]; cfg.ov[id] = o; ALT_CACHE = null; await saveItemCfg(cfg); closeLayer(); toast('Koblingen er fjernet.'); });
    const io = d.querySelector('#iOut'); if (io) io.onclick = () => confirmOut(r, () => closeLayer());
    const ii = d.querySelector('#iIn'); if (ii) ii.onclick = async () => { try { await setSortiment(id, false); closeLayer(); toast('Varen er tatt inn i sortimentet igjen.'); render(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
    // Slett varelinjen: den forsvinner fra varer, bestilling og telling. Historikk (tellinger, bestillinger, fakturaer) beholdes.
    const del = d.querySelector('#iDel'); if (del) del.onclick = () => confirmBox('Slette varen?', 'Varen fjernes fra varelisten, bestillingsforslag og varetelling. Tidligere tellinger, bestillinger og fakturaer beholdes. Vil du bare slutte å føre den, bruk «Ta ut av sortimentet» i stedet.', 'Slett', async () => { const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov: {}})); cfg.ov = cfg.ov || {}; cfg.ov[id] = {...(cfg.ov[id] || {id}), removed: true}; await saveItemCfg(cfg); closeLayer(); toast('Varen er slettet.'); render(); });
  });
}
/* ---- Restoq-varenummer: varer uten nummer fra leverandøren får RE-000001, RE-000002 … (unikt hos kunden) ---- */
function reNoSeq(cfg){
  let max = 0;
  [...getItems(), ...Object.values(cfg?.ov || S.itemcfg?.ov || {})].forEach(i => { const m = String(i?.no || '').match(/^RE-(\d{6})$/i); if (m) max = Math.max(max, +m[1]); });
  return () => 'RE-' + String(++max).padStart(6, '0');
}
/** Varenummer for en ny vare: leverandørens nummer, ellers samme vare (samme navn hos samme leverandør) sitt nummer, ellers nytt RE-nummer. */
function itemNoFor(sup, no, name, cfg, next){
  if (String(no || '').trim()) return String(no).trim();
  const nn = normName(name);
  const ex = [...Object.values(cfg?.ov || {}), ...getItems()].find(i => i && !i.removed && i.sup === sup && normName(i.name) === nn && i.no);
  return ex ? ex.no : next();
}
function newItemModal(pre = {}, onAdded){
  const set = SET();
  modal(`<h3>Ny vare</h3><div class="small muted">For nye retter eller nye produkter. Siden varen ikke har innkjøpshistorikk, må du anslå forbruk per uke.</div>
    <div class="grid g2"><label class="f">Leverandør<select id="nSup">${Object.keys(set.suppliers).map(c=>`<option translate="no" value="${esc(c)}">${esc(c)} – ${esc(set.suppliers[c].name)}</option>`).join('') || '<option value="">Legg til leverandør først</option>'}</select></label><label class="f">Varenummer (valgfritt)<input type="text" id="nNo"></label></div>
    <label class="f">Varenavn (som på fakturaen)<input type="text" id="nName" value="${esc(pre.name || '')}"></label>
    <div class="grid g2"><label class="f">Enhet<input type="text" id="nUnit" value="stk"></label><label class="f">Pris per enhet eks. mva<input type="text" inputmode="decimal" id="nPrice"></label></div>
    <div class="grid g2"><label class="f">Lager<select id="nStor" class="sug">${storOptions('')}</select></label><label class="f">Kategori<select id="nCat" class="sug">${catOptions('', '')}</select></label></div>
    <div class="grid g2"><label class="f">Forbruk per uke<input type="text" inputmode="decimal" id="nMan"></label><label class="f">Holdbarhet (dager)<input type="text" inputmode="numeric" id="nShelf" value="14"></label></div>
    <label class="f">Pakningsstørrelse<input type="text" inputmode="decimal" id="nPack" value="1"></label>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="nOk">Legg til</button></div>`, m => {
    bindSuggest(m, '#nName', '#nCat', '#nStor');
    m.querySelector('#nOk').onclick = async () => {
      const g = s => m.querySelector(s).value.trim(); const sup = g('#nSup'), no = g('#nNo'), name = g('#nName');
      if (!sup){ toast('Legg inn en leverandør først (fanen Leverandører).'); return; }
      if (!name){ toast('Fyll inn varenavn.'); return; }
      const no2 = itemNoFor(sup, no, name, S.itemcfg, reNoSeq());
      const id = itemIdFor(sup, no2, S.itemcfg);
      if (getItems().find(i => i.id === id)){ toast('Varen finnes allerede.'); if (onAdded) { closeModal(); onAdded(id); } return; }
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {};
      cfg.ov[id] = {id, custom:true, sup, no: no2, name:name.toUpperCase(), unit:g('#nUnit')||'stk', price:num(g('#nPrice'))||0, stor:g('#nStor'), ...splitCat(g('#nCat')), active: catStocked(splitCat(g('#nCat')).group), area:'Kjøkken', manual:num(g('#nMan')), shelf:num(g('#nShelf')), pack:num(g('#nPack'))||1, h100:0, b13:0, b6:0, ndel:0, last:null};
      await saveItemCfg(cfg); closeModal(); toast('Varen er lagt til.'); if (onAdded) onAdded(id);
    };
  });
}

/* ================= KAPASITET OG REVPASH ================= */
// Kapasitet (seter inne/ute) og åpningstider per ukedag, med unntak per dato. Lagres i config/kapasitet.
// RevPASH = netto salg (Katria) ÷ setetimer, der setetimer = tilgjengelige seter × åpne timer den dagen.
const WD_ISO = ['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag'];
const KAP = () => S.kap || null;
const kapReady = k => !!(k && k.seatsIn > 0 && k.days && Object.values(k.days).some(d => d && !d.closed && d.open && d.close));
const hm = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? Number(m[1]) + Number(m[2]) / 60 : null; };
/** Åpne timer mellom to klokkeslett; 23:59 regnes som midnatt, og stengetid før åpningstid betyr over midnatt */
const openHours = (o, c) => { let a = hm(o), b = hm(c); if (a == null || b == null) return 0; if (c === '23:59') b = 24; if (b <= a) b += 24; return Math.round((b - a) * 100) / 100; };
/** Utesesong som MM-DD fra–til (kan gå over nyttår) */
const inSeason = (k, date) => { if (!k.seatsOut || !k.outFrom || !k.outTo) return false; const md = date.slice(5); return k.outFrom <= k.outTo ? md >= k.outFrom && md <= k.outTo : md >= k.outFrom || md <= k.outTo; };
/** Kapasiteten en gitt dato: åpningstid, timer, seter og setetimer (null = stengt eller ikke satt opp) */
function kapDay(k, date){
  if (!kapReady(k)) return null;
  const ex = (k.exc || []).find(x => x.date === date);
  let o, c, note = '';
  if (ex){ if (ex.closed) return {closed: true, note: ex.note || ''}; o = ex.open; c = ex.close; note = ex.note || ''; }
  else { const d = k.days[String((pd(date).getDay() + 6) % 7 + 1)]; if (!d || d.closed) return {closed: true}; o = d.open; c = d.close; }
  const hours = openHours(o, c); if (!hours) return {closed: true};
  const seats = (k.seatsIn || 0) + (inSeason(k, date) ? (k.seatsOut || 0) : 0);
  return {open: o, close: c, hours, seats, seatHours: Math.round(seats * hours), note};
}
/** RevPASH for en periode (fra–til, begge med): bare dager med både åpningstid og kassetall telles */
function revpash(from, to){
  const k = KAP(), days = (KATRIA && KATRIA.days) || {};
  let net = 0, sh = 0, n = 0, open = 0;
  for (let d = from; d <= to; d = addDays(d, 1)){ const c = kapDay(k, d); if (!c || c.closed) continue; open++; const x = days[d]; if (!x || x.net == null) continue; net += x.net; sh += c.seatHours; n++; }
  return {net, seatHours: sh, days: n, openDays: open, v: sh ? net / sh : null};
}
function revpashCardHtml(){
  const k = KAP();
  if (!KATRIA) loadKatria();
  if (!KATRIA || KATRIA.loading || KATRIA.err || !Object.keys(KATRIA.days || {}).length) return '';
  if (!kapReady(k)) return S.canManage && allowedView('oppsett') ? `<div class="card grid home-card" style="gap:10px"><div class="row between"><h3>RevPASH – omsetning per setetime</h3>${S.canManage && allowedView('oppsett') ? '<button class="btn sm" data-go="oppsett:sted">Legg inn kapasitet</button>' : ''}</div><div class="small muted">Legg inn antall seter og åpningstider under Innstillinger → Kapasitet og åpningstider, så regner Restoq ut omsetning per setetime fra kassetallene.</div></div>` : '';
  const today = C.today, yd = addDays(today, -1);
  const mon = addDays(today, -((pd(today).getDay() + 6) % 7));
  const pMon = addDays(mon, -7), pSun = addDays(mon, -1);
  const f4 = addDays(mon, -28);
  const R = {yd: revpash(yd, yd), wk: revpash(mon, yd), pw: revpash(pMon, pSun), w4: revpash(f4, pSun)};
  const v = r => r.v == null ? '–' : `${nf0.format(Math.round(r.v))} kr`;
  const sub = r => r.v == null ? (r.openDays ? '<span>mangler kassetall</span>' : '<span>stengt</span>') : `${kr(r.net)} · ${nf0.format(r.seatHours)} <span>setetimer</span>${r.days < r.openDays ? ` · ${r.days}/${r.openDays} <span>dager med kassetall</span>` : ''}`;
  const per = (a, b) => `<span class="notranslate">${fmtD(a)}–${fmtD(b)}</span>`;
  const tile = (lbl, perTxt, r) => `<div class="tile"><span class="lbl">${lbl}</span><span class="tile-per">${perTxt}</span><span class="big">${v(r)}</span><span class="small muted">${sub(r)}</span></div>`;
  // Per ukedag siste 4 hele uker
  const wd = WD_ISO.map((name, i) => { let net = 0, sh = 0; for (let w = 0; w < 4; w++){ const d = addDays(f4, w * 7 + i); const c = kapDay(k, d), x = (KATRIA.days || {})[d]; if (c && !c.closed && x && x.net != null){ net += x.net; sh += c.seatHours; } } return {name, v: sh ? net / sh : null}; });
  const mx = Math.max(1, ...wd.map(x => x.v || 0));
  const bars = wd.some(x => x.v != null) ? `<div class="rp-bars">${wd.map(x => `<div class="rp-bar" title="${x.v == null ? '' : nf0.format(Math.round(x.v)) + ' kr'}"><span class="rp-v">${x.v == null ? '–' : nf0.format(Math.round(x.v))}</span><span class="rp-col"><span style="height:${x.v == null ? 0 : Math.max(4, Math.round(x.v / mx * 100))}%"></span></span><span class="rp-l">${x.name.slice(0, 3)}</span></div>`).join('')}</div>` : '';
  const out = k.seatsOut ? ` <span>Uteseter (${k.seatsOut}) regnes med</span> ${k.outFrom && k.outTo ? `<span class="notranslate">${k.outFrom.slice(3)}.${k.outFrom.slice(0, 2)}.–${k.outTo.slice(3)}.${k.outTo.slice(0, 2)}</span>` : '<span>ikke (sesong ikke satt)</span>'}.` : '';
  return `<div class="card grid home-card" style="gap:12px" data-pltour="revpash"><div class="row between"><div class="row" style="gap:10px;align-items:baseline"><h3>RevPASH – omsetning per setetime</h3><span class="small muted card-per"><span>Uke ${isoWeek(pd(mon))}</span></span></div>${S.canManage && allowedView('oppsett') ? '<button class="btn sm" data-go="oppsett:sted">Kapasitet</button>' : ''}</div>
    <div class="grid g4 home-tiles">${tile('I går', `${cap(WDL[pd(yd).getDay()])} ${fmtD(yd)}`, R.yd)}${tile('Denne uka hittil', `<span>Uke ${isoWeek(pd(mon))}</span> ${per(mon, yd)}`, R.wk)}${tile('Forrige uke', `<span>Uke ${isoWeek(pd(pMon))}</span> ${per(pMon, pSun)}`, R.pw)}${tile('Snitt siste 4 uker', per(f4, pSun), R.w4)}</div>
    ${bars ? `<div class="small" style="font-weight:600">Per ukedag, siste 4 hele uker <span class="muted" style="font-weight:400">(kr per setetime)</span></div>${bars}` : ''}
    <div class="small muted"><span>Netto salg fra kassen (Katria) delt på setetimer (seter × åpne timer).</span> <span>${k.seatsIn} seter inne.</span>${out} <span>Dagens salg er ikke med før dagen er over.</span></div></div>`;
}
/** Innstillinger → Kapasitet og åpningstider */
function drawKap(){
  const el = $('#kapCard'); if (!el) return;
  const k = JSON.parse(JSON.stringify(S.kap || {}));
  k.days = k.days || {}; k.exc = (k.exc || []).filter(x => x.date >= addDays(C.today, -400)).sort((a, b) => a.date < b.date ? -1 : 1);
  const md = v => v ? `${v.slice(3)}.${v.slice(0, 2)}` : '';
  const total = Object.keys(k.days).length ? WD_ISO.reduce((a, _, i) => { const d = k.days[i + 1]; return a + (d && !d.closed ? openHours(d.open, d.close) : 0); }, 0) : 0;
  el.innerHTML = `<h3>Kapasitet og åpningstider</h3><div class="small muted">Brukes til RevPASH (omsetning per setetime) på Økonomi: netto salg fra kassen delt på seter × åpne timer. Uteseter regnes bare med i utesesongen.</div>
    <div class="grid g4"><label class="f">Seter inne<input type="text" inputmode="numeric" id="kIn" value="${k.seatsIn || ''}" placeholder="f.eks. 77"></label><label class="f">Seter ute<input type="text" inputmode="numeric" id="kOut" value="${k.seatsOut || ''}" placeholder="0"></label><label class="f">Utesesong fra (dd.mm)<input type="text" id="kOf" value="${md(k.outFrom)}" placeholder="15.04"></label><label class="f">Utesesong til (dd.mm)<input type="text" id="kOt" value="${md(k.outTo)}" placeholder="30.09"></label></div>
    <div class="tblwrap"><table><thead><tr><th>Ukedag</th><th>Stengt</th><th>Åpner</th><th>Stenger</th><th class="n">Timer</th></tr></thead><tbody>${WD_ISO.map((n, i) => { const d = k.days[i + 1] || {}; return `<tr><td>${n}</td><td><input type="checkbox" data-kc="${i + 1}" ${d.closed ? 'checked' : ''}></td><td><input type="time" data-ko="${i + 1}" value="${d.open || ''}" ${d.closed ? 'disabled' : ''}></td><td><input type="time" data-kz="${i + 1}" value="${d.close || ''}" ${d.closed ? 'disabled' : ''}></td><td class="n">${d.closed || !d.open || !d.close ? '–' : nf1.format(openHours(d.open, d.close))}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="small muted">${total ? `<span>Sum</span> ${nf1.format(total)} <span>timer i uka</span>${k.seatsIn ? ` · ${nf0.format(Math.round(total * k.seatsIn))} <span>setetimer inne</span>` : ''}. ` : ''}<span>Stenger kl. 23:59 regnes som midnatt; stengetid før åpningstid betyr over midnatt.</span></div>
    <div><b>Unntak</b> <span class="small muted">(helligdager, ferie, selskap og andre dager med andre åpningstider)</span></div>
    ${k.exc.length ? `<div class="tblwrap" style="max-height:240px"><table><thead><tr><th>Dato</th><th>Åpningstid</th><th>Merknad</th><th></th></tr></thead><tbody>${k.exc.map(x => `<tr><td>${fmtDL(x.date)}</td><td>${x.closed ? 'Stengt' : `${esc(x.open)}–${esc(x.close)}`}</td><td>${esc(x.note || '')}</td><td><button class="btn sm" data-kdel="${x.date}">Fjern</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="grid g4" style="align-items:end"><label class="f">Dato<input type="date" id="keD"></label><label class="f">Åpner<input type="time" id="keO"></label><label class="f">Stenger<input type="time" id="keZ"></label><label class="f">Merknad<input type="text" id="keN" placeholder="f.eks. Julaften" maxlength="60"></label></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><label class="row small" style="gap:6px"><input type="checkbox" id="keC"> <span>Stengt hele dagen</span></label><button class="btn sm" id="keAdd">+ Legg til unntak</button><span style="flex:1"></span><button class="btn primary" id="kSave">Lagre kapasitet og åpningstider</button></div>`;
  const pmd = v => { const m = /^(\d{1,2})[.\/-](\d{1,2})\.?$/.exec(String(v || '').trim()); if (!m) return null; const dd = Number(m[1]), mm = Number(m[2]); if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null; return `${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; };
  const read = () => {
    const r = {...k, seatsIn: Math.max(0, Math.round(num($('#kIn').value) || 0)), seatsOut: Math.max(0, Math.round(num($('#kOut').value) || 0)), days: {}};
    const of = $('#kOf').value.trim(), ot = $('#kOt').value.trim();
    r.outFrom = of ? pmd(of) : null; r.outTo = ot ? pmd(ot) : null;
    if ((of && !r.outFrom) || (ot && !r.outTo)) throw new Error('Skriv utesesongen som dd.mm, f.eks. 15.04.');
    for (let i = 1; i <= 7; i++){ const c = el.querySelector(`[data-kc="${i}"]`).checked, o = el.querySelector(`[data-ko="${i}"]`).value, z = el.querySelector(`[data-kz="${i}"]`).value; r.days[i] = c ? {closed: true} : {open: o, close: z}; if (!c && (!o || !z)) r.days[i] = {closed: true}; }
    return r;
  };
  const save = async (r, msg) => { await store.put('config', 'kapasitet', r); S.kap = r; toast(msg); drawKap(); };
  el.querySelectorAll('[data-kc]').forEach(c => c.onchange = () => { const i = c.dataset.kc; el.querySelector(`[data-ko="${i}"]`).disabled = c.checked; el.querySelector(`[data-kz="${i}"]`).disabled = c.checked; });
  $('#keC').onchange = () => { $('#keO').disabled = $('#keZ').disabled = $('#keC').checked; };
  $('#kSave').onclick = async () => { try { const r = read(); if (!r.seatsIn) { toast('Fyll inn antall seter inne.'); return; } await save(r, 'Kapasitet og åpningstider er lagret.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
  $('#keAdd').onclick = async () => { try { const d = $('#keD').value, c = $('#keC').checked, o = $('#keO').value, z = $('#keZ').value, n = $('#keN').value.trim(); if (!d){ toast('Velg dato.'); return; } if (!c && (!o || !z)){ toast('Fyll inn åpningstid eller kryss av for stengt.'); return; } const r = read(); r.exc = (r.exc || []).filter(x => x.date !== d); r.exc.push(c ? {date: d, closed: true, note: n} : {date: d, open: o, close: z, note: n}); await save(r, 'Unntaket er lagt til.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
  el.querySelectorAll('[data-kdel]').forEach(b => b.onclick = async () => { try { const r = read(); r.exc = (r.exc || []).filter(x => x.date !== b.dataset.kdel); await save(r, 'Unntaket er fjernet.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } });
}

/* ================= INNSTILLINGER ================= */
function vOppsett(){
  const set = JSON.parse(JSON.stringify(SET()));
  const avg4 = (() => { const s = {...set, expectedSales:null}; return expectedSales(s); })();
  const a13 = avg13(set);
  const weeks = [...set.weeks].sort((a,b) => a.from < b.from ? 1 : -1);
  if (SETTAB0){ UI.setTab = SETTAB0; SETTAB0 = null; }
  const SECS = [
    ['sted', 'Stedet', 'Logo, firmafarger, seter og åpningstider for restauranten eller baren.'],
    ['innkjop', 'Innkjøp og prognoser', 'Hvor ofte varene bestilles, og salget som forbruksprognosene bygger på.'],
    ...(MODE_API && S.canManage ? [['brukere', 'Brukere og tilganger', 'Hvem som har tilgang til hva i Restoq.']] : []),
    ...(MODE_API && S.canManage ? [['integrasjoner', 'Integrasjoner', 'Planday, regnskap, kassesystem, bookingsystem og API-nøkler.']] : []),
    ['system', 'System og data', 'Utseende (lys/mørk modus), sikkerhetskopi, eksport og nullstilling.'],
  ];
  if (!SECS.some(x => x[0] === UI.setTab)) UI.setTab = 'sted';
  const SEC = SECS.find(x => x[0] === UI.setTab);
  let h = `<div class="row between"><div><h2>Innstillinger</h2><div class="muted">${S.canManage ? 'Endringer gjelder for alle ansatte.' : 'Bare leder kan endre innstillingene.'}</div></div><button class="btn" data-go="oversikt">Tilbake</button></div>
    <nav class="chips set-tabs" role="tablist" aria-label="Innstillinger">${SECS.map(([k, t]) => `<button class="chip ${UI.setTab === k ? 'on' : ''}" role="tab" aria-selected="${UI.setTab === k}" data-settab="${k}">${esc(t)}</button>`).join('')}</nav>
    <div class="small muted" style="margin-top:-4px">${esc(SEC[2])}</div>` + roNote();
  h += `<div class="card grid" style="gap:12px" data-sec="innkjop"><h3>Bestillingsfrekvens per lagertype</h3><div class="small muted">Hvor ofte hver varetype bør fylles opp. Sjeldnere bestilling gir færre, større ordre (mindre frakt og gebyrer); ferskvare bestilles ofte for å holde den fersk. Appen bestiller aldri oftere enn leverandøren leverer, og aldri mer enn holdbarheten tåler.</div>
    <div class="grid g4">${STORES.map(st => `<label class="f">${esc(st)} – dager mellom bestillinger<input type="text" inputmode="decimal" data-freq="${esc(st)}" value="${String(freqFor(set, st)).replace('.',',')}" ${roM()}><span class="small" style="font-weight:400">Anbefalt: ${esc(FREQ_TXT[st])} (${String(FREQ_DEFAULT[st]).replace('.',',')} d)</span></label>`).join('')}</div>
    <div class="row"><button class="btn sm" id="fDef" ${roM()}>Bruk anbefalte frekvenser</button></div></div>`;
  h += `<div class="card grid" style="gap:12px" data-sec="innkjop"><h3>Forventet matsalg</h3><div class="small muted">Alle forbruksprognoser skaleres med dette tallet. Øk før travle uker (ferie, eventer), senk i stille perioder.</div>
    <div class="grid g3" style="align-items:end"><label class="f">Forventet matsalg per uke (kr eks. mva)<input type="text" inputmode="numeric" id="sExp" value="${set.expectedSales||''}" placeholder="Auto: ${nf0.format(avg4)}"></label>
    <div class="small"><div class="muted">Snitt siste 4 uker</div><b>${kr(avg4)}</b></div><div class="small"><div class="muted">Snitt 13 uker · faktor nå</div><b>${kr(a13)} · ${nf1.format(expectedSales(set)/(a13||1)*100)} %</b></div></div></div>`;
  // Salg totalt: lagt inn for hånd, ellers faktisk omsetning fra Planday for uka (hvis koblet til)
  const pdWeek = from => { const days = (S.planday && S.planday.days) || {}; let sum = 0, n = 0; for (let i = 0; i < 7; i++){ const d = days[addDays(from, i)]; if (d && d.actual != null){ sum += d.actual; n++; } } return n ? Math.round(sum) : null; };
  h += `<div class="card grid" style="gap:12px" data-sec="innkjop"><h3>Salg per uke</h3><div class="small muted">Legg inn ny uke hver mandag (kr eks. mva, fra regnskapet: mat på konto 3000 + 3005). Snittet av salg mat de siste 4 ukene blir forventet salg når feltet over står tomt. Salg totalt hentes fra Planday når det ikke er lagt inn.</div>
    <div class="grid g4" style="align-items:end"><label class="f">Uke starter (mandag)<input type="date" id="wkFrom" value="${addDays(C.today, -((pd(C.today).getDay()+6)%7) - 7)}"></label><label class="f">Salg mat (kr eks. mva)<input type="text" inputmode="numeric" id="wkSales"></label><label class="f">Salg totalt (kr eks. mva)<input type="text" inputmode="numeric" id="wkTotal" placeholder="valgfritt"></label><button class="btn" id="wkAdd">Legg til uke</button></div>
    <div class="tblwrap" style="max-height:300px"><table><thead><tr><th>Uke</th><th>Fra</th><th class="n">Salg mat</th><th class="n">Salg totalt</th><th class="n">Andel mat</th><th></th></tr></thead><tbody>${weeks.map(w => { const pt = w.total == null ? pdWeek(w.from) : null; const tot = w.total ?? pt; return `<tr><td>${w.wk}</td><td>${fmtDL(w.from)}</td><td class="n">${kr(w.sales)}</td><td class="n">${tot != null ? kr(tot) + (pt != null ? ' <span class="isub">Planday</span>' : '') : '–'}</td><td class="n">${tot ? nf0.format(Math.round(w.sales / tot * 100)) + ' %' : '–'}</td><td class="n"><button class="btn sm danger" data-wkdel="${w.from}">Slett</button></td></tr>`; }).join('')}</tbody></table></div></div>`;
  if (MODE_API && S.canManage) h += `<div class="card grid" style="gap:10px" data-sec="innkjop"><h3>Felles EAN-database</h3><div class="small muted">Restoq bygger en felles database over strekkoder (EAN) for alle stedene som bruker Restoq. Når dere kobler en strekkode til en vare, deles bare produktopplysningene: navn, størrelse, enhet, lagertype, kategori og holdbarhet. Pris, leverandør, varenummer, beholdning og hvem dere er deles aldri. Til gjengjeld får dere forslag når dere skanner en strekkode andre steder allerede kjenner. Vektvarer og butikkens egne koder deles ikke.</div><label class="row" style="gap:8px;align-items:center"><input type="checkbox" id="sShareEan" ${SET().shareEan === false ? '' : 'checked'} style="width:20px;height:20px"> <span>Del strekkodene våre med de andre stedene</span></label></div>`;
  h += `<div class="row" style="justify-content:flex-end" data-sec="innkjop"><button class="btn primary lg" id="sSave" ${roM()}>Lagre innstillinger</button></div>`;
  // Hvelv: innlogginger (f.eks. til kassasystemet) som Restoq bruker til automatisk henting – bare administrator
  if (MODE_API && PERMS.admin) h += `<div class="card grid" style="gap:10px" id="vaultCard" data-sec="integrasjoner"><h3 class="row" style="gap:8px">🔒 <span>Hvelv (innlogginger)</span></h3><div class="small muted">Lagre innlogginger Restoq skal bruke til å hente tall automatisk, f.eks. fra kassasystemet. Brukernavn og passord krypteres og vises aldri igjen etter at de er lagret – heller ikke for administrator. Bruk gjerne en egen bruker med bare lesetilgang i kassasystemet.</div><div id="vaultBox"><span class="spin"></span></div></div>`;
  if (MODE_API && S.canManage && (S.integrations || {}).easytable) h += `<div class="card grid" style="gap:10px" id="etCard" data-sec="integrasjoner"><h3 class="row" style="gap:8px">${dotHtml(S.integrations.easytable.connected ? (S.integrations.easytable.error ? 'err' : 'ok') : 'off')}<span>Easytable (bookingsystem)</span></h3><div id="etBox"></div></div>`;
  if (MODE_API && S.canManage) h += `<div class="card grid" style="gap:12px" id="pdCard" data-sec="integrasjoner"><h3 class="row" style="gap:8px">${(x => dotHtml(x.state) + '<span>Planday</span> <span class="small muted" style="font-weight:400">' + esc(STATE_TXT[x.state]) + '</span>')(integrationList().find(x => x.key === 'planday'))}</h3><div class="small muted">Omsetningsplan (budsjett) og faktisk omsetning per dag hentes fra Planday og vises i kalenderen på Oversikt.</div><div id="pdBody" class="muted small">Henter status …</div></div>`;
  if (MODE_API && S.canManage) h += `<div class="card grid" style="gap:12px" id="ttxCard" data-sec="integrasjoner"><h3 class="row" style="gap:8px">${(x => dotHtml(x.state) + '<span>Regnskap</span> <span class="small muted" style="font-weight:400">' + esc(STATE_TXT[x.state]) + '</span>')(integrationList().find(x => x.key === 'accounting'))}</h3><div class="small muted">Regnskapssystem: Tripletex</div><div id="ttxBody" class="muted small">Henter status …</div></div>
    <div class="card grid" style="gap:12px" id="keysCard" data-sec="integrasjoner"><div class="row between"><h3>API-nøkler</h3><button class="btn sm" id="kAdd">+ Ny API-nøkkel</button></div><div class="small muted">For skannere, EDI og andre systemer som skal registrere fakturaer og pakksedler i Restoq. Se <a href="/api-dokumentasjon" target="_blank" rel="noopener">API-dokumentasjonen</a>.</div><div id="keysList" class="muted small">Henter …</div></div>`;
  if (MODE_API && S.canManage) h += `<div class="card grid" style="gap:12px" id="usersCard" data-sec="brukere"><div class="row between"><h3>Brukere</h3><button class="btn sm" id="uAdd">+ Ny bruker</button></div><div id="usersList" class="muted small">Henter brukere …</div></div>`;
  if (MODE_API && S.canManage) h += '<div class="card grid" style="gap:12px" id="kapCard" data-sec="sted"></div>';
  const B = BRAND();
  h += `<div class="card grid" style="gap:14px" data-sec="sted" id="brandCard"><h3>Logo og firmafarger</h3><div class="small muted">Last opp logoen til baren eller restauranten. Appen foreslår firmafargene fra logoen, og du kan justere dem selv. Da ser appen ut som stedets egen, med «powered by Restoq» ved siden av logoen.</div>
    <div class="row"><img id="bLogoPrev" class="logoprev ${B.logo?'':'hide'}" src="${B.logo||''}" alt="Logo"><label class="btn primary" style="cursor:pointer">${B.logo?'Bytt logo':'Last opp logo'}<input type="file" id="bLogo" accept="image/png,image/jpeg,image/svg+xml,image/webp" class="hide" ${roM()}></label>${B.logo?'<button class="btn danger" id="bLogoDel">Fjern logo</button>':''}<span class="small muted">PNG eller SVG med gjennomsiktig bakgrunn ser best ut.</span></div>
    <div class="grid g2">
      <div class="f" style="display:flex;flex-direction:column;gap:5px;font-size:14px;font-weight:600;color:var(--muted)">Hovedfarge<div class="swatch"><input type="color" id="bHead" value="${B.head}"><span class="small">toppfelt og knapper</span></div></div>
      <div class="f" style="display:flex;flex-direction:column;gap:5px;font-size:14px;font-weight:600;color:var(--muted)">Aksentfarge<div class="swatch"><input type="color" id="bAccent" value="${B.accent}"><span class="small">streker og markering</span></div></div></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" id="bReset" ${roM()}>Tilbakestill</button><button class="btn primary" id="bSave" ${roM()}>Lagre logo og farger</button></div></div>`;
  h += `<div class="card grid" style="gap:10px" data-sec="system"><h3>Utseende</h3><div class="small muted">Velg lys eller mørk modus. «Automatisk» følger innstillingen på enheten. Valget gjelder deg på denne enheten.</div>
    <div class="seg-mini chips" role="radiogroup" aria-label="Utseende">${[['auto','Automatisk'],['light','Lys'],['dark','Mørk']].map(([k, l]) => `<button class="chip ${getTheme() === k ? 'on' : ''}" role="radio" aria-checked="${getTheme() === k}" data-theme-set="${k}">${l}</button>`).join('')}</div></div>`;
  h += `<div class="card grid" style="gap:10px" data-sec="system"><h3>Data</h3><div class="small muted">Sikkerhetskopi av alle tellinger, bestillinger, svinn og innstillinger.</div><div class="row"><button class="btn" id="dExp">Last ned sikkerhetskopi</button><button class="btn" id="dWaste">Svinnrapport (Excel)</button><label class="btn" style="cursor:pointer">Gjenopprett fra fil<input type="file" id="dImp" accept=".json" class="hide" ${roM()}></label></div></div>`;
  if (MODE_API) h += `<div class="card grid" style="gap:10px" data-sec="system" id="mfaCard"><h3>Tofaktorinnlogging</h3><div class="small muted">Sjekker …</div></div>`;
  if (MODE_API && S.canManage) h += `<div class="card grid" style="gap:10px;border-color:var(--red)" data-sec="system"><h3>Nullstill kontoen</h3><div class="small muted">Sletter alle leverandører, varer, tellinger, bestillinger, avskrivninger, fakturaer, pakksedler, innstillinger og opplastede filer, så dere kan starte på nytt med Kom i gang. Brukere, logo og farger og stedets side beholdes. Kan ikke angres – last gjerne ned en sikkerhetskopi først.</div><div><button class="btn danger" id="resetAcc">Nullstill kontoen …</button></div></div>`;
  $('#view').innerHTML = h;
  // Rekkefølge innen seksjonene: logo før kapasitet; tilkoblinger før hvelv og API-nøkler
  { const bc = $('#brandCard'), kc = $('#kapCard'); if (bc && kc) kc.before(bc); const vc = $('#vaultCard'), kk = $('#keysCard'); if (vc && kk) kk.before(vc); }
  // Vis bare kortene i valgt seksjon (alle bygges, så knappene virker som før)
  document.querySelectorAll('#view [data-sec]').forEach(el => { el.hidden = el.dataset.sec !== UI.setTab; });
  document.querySelectorAll('[data-settab]').forEach(b => b.onclick = () => { UI.setTab = b.dataset.settab; render(); });
  document.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => { const t = b.dataset.themeSet; try { if (t === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, t); } catch(e){} applyTheme(t); render(); });
  if (!S.canManage) document.querySelectorAll('#view input, #view .chip[data-wd], #view button[data-wkdel], #wkAdd, #wkTotal').forEach(el => el.disabled = true);
  const read = () => { const s = set; s.expectedSales = num($('#sExp').value.replace(/\s/g,'')); s.freq = s.freq || {}; document.querySelectorAll('[data-freq]').forEach(inp => { const v = num(inp.value); s.freq[inp.dataset.freq] = v > 0 ? v : FREQ_DEFAULT[inp.dataset.freq]; }); document.querySelectorAll('[data-sp]').forEach(inp => { const [c,k] = inp.dataset.sp.split(':'); s.suppliers[c][k] = ['days','notes','orgnr'].includes(k) ? inp.value.trim() : (num(inp.value) ?? 0); }); return s; };
  $('#sSave').onclick = async () => { const r = read(); const cur = SET(); r.planday = cur.planday; r.categories = cur.categories ?? r.categories; await saveSettings(r); toast('Innstillingene er lagret.'); };
  const se = $('#sShareEan'); if (se) se.onchange = async () => { const s = SET(); s.shareEan = se.checked; await saveSettings(s); toast(se.checked ? 'Strekkodene deles med de andre stedene.' : 'Strekkodene deles ikke lenger, og det dere har delt er fjernet.'); };
  $('#fDef').onclick = () => { document.querySelectorAll('[data-freq]').forEach(inp => inp.value = String(FREQ_DEFAULT[inp.dataset.freq]).replace('.',',')); toast('Anbefalte frekvenser er fylt inn. Trykk «Lagre innstillinger».'); };
  if ($('#usersCard')) loadUsers();
  if ($('#ttxCard')) loadTtx();
  if ($('#pdCard')) loadPlanday();
  if ($('#etCard')) drawEasytable();
  if ($('#vaultCard')) drawVault();
  if ($('#keysCard')) loadKeys();
  if ($('#kapCard')) drawKap();
  $('#wkAdd').onclick = async () => { const f = $('#wkFrom').value, v = num($('#wkSales').value.replace(/\s/g,'')), t = num(($('#wkTotal').value || '').replace(/\s/g,'')); if (!f || !v){ toast('Fyll inn dato og salg mat.'); return; } if (t != null && t < v){ toast('Salg totalt kan ikke være lavere enn salg mat.'); return; } const s = read(); s.weeks = s.weeks.filter(w => w.from !== f); s.weeks.push({wk:isoWeek(pd(f)), from:f, sales:v, ...(t != null ? {total:t} : {})}); await saveSettings(s); toast('Uka er lagt til.'); };
  document.querySelectorAll('[data-wkdel]').forEach(b => b.onclick = async () => { const s = read(); s.weeks = s.weeks.filter(w => w.from !== b.dataset.wkdel); await saveSettings(s); });
  const ra = $('#resetAcc'); if (ra) ra.onclick = resetAccountModal;
  if ($('#mfaCard')) mfaCard();
  bindBrand();
  $('#dExp').onclick = () => download(`restoq-backup-${C.today}.json`, JSON.stringify({exported:new Date().toISOString(), waste:S.waste, orders:S.orders, counts:S.counts, settings:SET(), itemcfg:S.itemcfg, brand:S.brand}, null, 1));
  $('#dWaste').onclick = () => { const its = getItems(); download(`svinn-${C.today}.csv`, csv([['Dato','Leverandør','Varenr','Vare','Antall','Enhet','Årsak','Verdi','Kommentar'], ...[...S.waste].sort((a,b)=>a.date<b.date?-1:1).map(w => { const i = its.find(x=>x.id===w.itemId)||{}; return [w.date,i.sup,i.no,i.name,w.qty,i.unit,w.reason,w.value,w.comment||'']; })])); };
  $('#dImp').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => { let d; try { d = JSON.parse(t); } catch(x){ toast('Filen kunne ikke leses.'); return; }
    confirmBox('Gjenopprette fra sikkerhetskopi?', `Filen har ${d.counts?.length||0} tellinger, ${d.orders?.length||0} bestillinger og ${d.waste?.length||0} svinnlinjer. De legges inn i tillegg til eller over eksisterende data med samme ID.`, 'Gjenopprett', async () => {
      for (const col of ['counts','orders','waste']) for (const x of (d[col]||[])){ const c = {...x}; const id = c.id; delete c.id; await store.put(col, id, c); }
      if (d.settings) await saveSettings(d.settings); if (d.itemcfg) await saveItemCfg(d.itemcfg); if (d.brand) await store.put('config','brand', d.brand); toast('Data er gjenopprettet.'); }); }); };
}
function bindBrand(){
  let logo = BRAND().logo;
  const cur = () => ({...(S.brand||{}), accent:$('#bAccent').value, head:$('#bHead').value, logo});
  const live = () => { const keep = S.brand; S.brand = cur(); applyBrand(); S.brand = keep; };
  ['#bAccent','#bHead'].forEach(s => $(s).addEventListener('input', live));
  $('#bLogo').onchange = e => { const f = e.target.files[0]; if (!f) return;
    const img = new Image(); const url = URL.createObjectURL(f);
    img.onload = () => { const max = 320; const w = img.naturalWidth || max, h = img.naturalHeight || max; const sc = Math.min(1, max / Math.max(w, h)) || 1; const c = document.createElement('canvas'); c.width = Math.round(w*sc); c.height = Math.round(h*sc); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); const data = c.toDataURL('image/png'); URL.revokeObjectURL(url);
      if (data.length > 180000){ toast('Logoen er for stor. Bruk en enklere eller mindre fil.'); return; }
      logo = data; const p = $('#bLogoPrev'); p.src = logo; p.classList.remove('hide');
      const col = colorsFromImage(c); if (col.head) $('#bHead').value = col.head; if (col.accent) $('#bAccent').value = col.accent;
      live(); toast('Fargene er hentet fra logoen. Juster om du vil, og trykk Lagre.'); };
    img.onerror = () => toast('Kunne ikke lese bildet.'); img.src = url; };
  const del = $('#bLogoDel'); if (del) del.onclick = () => { logo = null; $('#bLogoPrev').classList.add('hide'); live(); };
  $('#bSave').onclick = async () => { await store.put('config','brand', cur()); toast('Logo og farger er lagret for alle.'); };
  $('#bReset').onclick = () => confirmBox('Tilbakestille utseendet?', 'Logoen fjernes og fargene settes tilbake til standard.', 'Tilbakestill', async () => { await store.put('config','brand', {...(S.brand||{}), ...BRAND_DEFAULT}); render(); });
}
function supplierModal(set){
  modal(`<h3>Ny leverandør</h3>
    <div class="grid g2"><label class="f">Kode (2–4 tegn)<input type="text" id="sCode" maxlength="4" placeholder="f.eks. ASKO"></label><label class="f">Navn<input type="text" id="sName" placeholder="Leverandørens navn"></label></div>
    <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Leveringsdager<div class="chips" id="sWd">${[1,2,3,4,5,6,0].map(d=>`<button class="chip" data-d="${d}">${WD[d]}</button>`).join('')}</div></div>
    <div class="grid g3"><label class="f">Ledetid (dager)<input type="text" inputmode="decimal" id="sLead" value="1"></label><label class="f">Sikkerhetsdager<input type="text" inputmode="decimal" id="sSafe" value="2"></label><label class="f">Minste ordre / gebyr (notat)<input type="text" id="sNote"></label></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="sOk">Legg til</button></div>`, m => {
    const wd = new Set();
    m.querySelectorAll('#sWd .chip').forEach(b => b.onclick = () => { const d = +b.dataset.d; wd.has(d) ? wd.delete(d) : wd.add(d); b.classList.toggle('on'); });
    m.querySelector('#sOk').onclick = async () => {
      const code = m.querySelector('#sCode').value.trim().toUpperCase().replace(/[^A-ZÆØÅ0-9]/g,''); const name = m.querySelector('#sName').value.trim();
      if (code.length < 2 || !name){ toast('Fyll inn kode og navn.'); return; }
      if (set.suppliers[code]){ toast('Koden er allerede i bruk.'); return; }
      const days = [...wd].sort((a,b)=>((a+6)%7)-((b+6)%7));
      const interval = days.length ? Math.round(7 / days.length * 10) / 10 : 7;
      set.suppliers[code] = {name, wd:days, days: days.length ? days.map(d => WDL[d]).join(', ') : 'Etter avtale', interval, lead: num(m.querySelector('#sLead').value) ?? 1, safety: num(m.querySelector('#sSafe').value) ?? 2, notes: m.querySelector('#sNote').value.trim(), fees:''};
      await saveSettings(set); closeModal(); toast('Leverandøren er lagt til.'); render();
    };
  });
}
/* Import av vareliste fra Excel (lagret som CSV) */
const IMPORT_COLS = [['sup',['leverandør','leverandor','lev','supplier']],['no',['varenr','varenummer','artikkelnr','item no','item no.']],['name',['navn','varenavn','vare','item name']],['unit',['enhet','unit']],['price',['pris','pris/enhet','pris per enhet','price']],['stor',['lager','lagertype','storage']],['cat',['kategori','category']],['pack',['pakning','pakningsstørrelse','pack size']],['shelf',['holdbarhet','holdbarhet (dager)','shelf life']],['manual',['forbruk per uke','forbruk/uke','usage/week']]];
function parseCsv(text){
  text = text.replace(/^\uFEFF/, ''); const first = text.split(/\r?\n/)[0] || ''; const sep = (first.match(/;/g)||[]).length >= (first.match(/,/g)||[]).length ? ';' : (first.includes('\t') ? '\t' : ',');
  const rows = []; let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++){ const c = text[i];
    if (inQ){ if (c === '"'){ if (text[i+1] === '"'){ cell += '"'; i++; } else inQ = false; } else cell += c; }
    else if (c === '"') inQ = true; else if (c === sep){ row.push(cell); cell = ''; } else if (c === '\n'){ row.push(cell.replace(/\r$/,'')); rows.push(row); row = []; cell = ''; } else cell += c; }
  if (cell || row.length){ row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
function normStore(s){ s = (s||'').toLowerCase(); if (/frys|frozen/.test(s)) return 'Frys'; if (/kjøl|kjol|fersk|chill/.test(s)) return 'Kjøl'; if (/rom|ambient/.test(s)) return 'Romtemp.'; return 'Tørr'; }
function importItemsModal(){
  modal(`<h3>Importer varer</h3><div class="small muted">Bruk Excel-malen, eller en Excel- eller CSV-fil med kolonnenavn i første rad. Kolonner: <b>Leverandør, Navn</b> (påkrevd), Varenr, Enhet, Lager (kjøl/frys/tørr/romtemp), Kategori, Pakning, Holdbarhet, Forbruk per uke. Varer uten varenummer fra leverandøren får et eget Restoq-nummer (RE-000001, RE-000002 …). Finnes varen fra før (samme leverandør og varenr, eller samme navn), oppdateres den. Priser hentes fra leverandørfakturaene, ikke fra lista.</div>
    <div class="row"><label class="btn primary" style="cursor:pointer">Velg fil<input type="file" id="impFile" accept=".xlsx,.xlsm,.xls,.ods,.numbers,.csv,.txt,text/csv" class="hide"></label><a class="btn" href="/restoq-varemal.xlsx" download>Last ned mal (Excel)</a></div><div id="impRes"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary hide" id="impOk">Importer</button></div>`, m => {
    let parsed = [];
    m.querySelector('#impFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; let rows; try { const sh = await readSheetFile(f); rows = (sh.find(s => s.name === 'Varer') || sh[0] || {rows:[]}).rows; } catch(err){ m.querySelector('#impRes').innerHTML = `<div class="note bad">${esc(err.message)}</div>`; return; } const g0 = wzGuess(rows); rows = rows.slice(g0.headRow); if (rows.length < 2){ m.querySelector('#impRes').innerHTML = '<div class="note bad">Fant ingen rader.</div>'; return; }
      const head = rows[0].map(h => h.trim().toLowerCase()); const idx = {}; IMPORT_COLS.forEach(([k, names]) => { const i = head.findIndex(h => names.includes(h)); if (i >= 0) idx[k] = i; });
      if (idx.sup == null || idx.no == null || idx.name == null){ m.querySelector('#impRes').innerHTML = '<div class="note bad">Fant ikke kolonnene Leverandør, Varenr og Navn i første rad.</div>'; return; }
      const g = (r,k) => idx[k] != null ? (r[idx[k]]||'').trim() : '';
      parsed = rows.slice(1).map(r => ({sup:g(r,'sup').toUpperCase(), no:g(r,'no'), name:g(r,'name'), unit:g(r,'unit')||'stk', ...(c => ({...c, stor: storStrict(g(r,'stor')) || suggestStor(g(r,'name') + ' ' + g(r,'cat'), c, g(r,'cat'))}))(wzCatFrom(g(r,'cat'), g(r,'name'), g(r,'stor'))), pack:num(g(r,'pack'))||1, shelf:num(g(r,'shelf')), manual:num(g(r,'manual'))})).filter(x => x.sup && x.name && !/^EKSEMPEL\b/i.test(x.name));
      const sups = [...new Set(parsed.map(x => x.sup))]; const missing = sups.filter(s => !SET().suppliers[s]);
      m.querySelector('#impRes').innerHTML = `<div class="note good">${parsed.length} varer klare fra ${sups.length} leverandør${sups.length>1?'er':''}.${missing.length ? ' Nye leverandører opprettes: '+esc(missing.join(', '))+' (sjekk leveringsdager under Innstillinger etterpå).' : ''}</div>`;
      m.querySelector('#impOk').classList.toggle('hide', !parsed.length); };
    m.querySelector('#impOk').onclick = async () => {
      const set = JSON.parse(JSON.stringify(SET())); let newSup = false;
      parsed.forEach(x => { if (!set.suppliers[x.sup]){ set.suppliers[x.sup] = {name:x.sup, wd:[], days:'Etter avtale', interval:7, lead:1, safety:2, notes:'', fees:''}; newSup = true; } });
      if (newSup) await saveSettings(set);
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {};
      const nextRe = reNoSeq(cfg);
      parsed.forEach(x => { x.no = itemNoFor(x.sup, x.no, x.name, cfg, nextRe); const id = itemIdFor(x.sup, x.no, cfg); const prev = cfg.ov[id] || {}; cfg.ov[id] = {...prev, id, custom:true, removed:false, sup:x.sup, no:x.no, name:x.name, unit:x.unit, price: prev.price ?? 0, stor:x.stor, group:x.group, cat:x.cat, area:prev.area||'Kjøkken', pack:x.pack, shelf:x.shelf, manual: x.manual ?? prev.manual ?? null, active: prev.active ?? true, h100: prev.h100 || 0, b13: prev.b13 || 0, b6: prev.b6 || 0}; });
      await saveItemCfg(cfg); closeModal(); toast(`${parsed.length} varer er importert.`);
    };
  });
}
let WZ_EDITS = {}; let WZ_CHG = {};
/* ===== Kom i gang-veiviser ===== */
const WZ_COLS = [...IMPORT_COLS, ['qty',['beholdning (antall)','antall','beholdning','på lager','telling','talt','lagerbeholdning','qty','quantity','stock','antall på lager']], ['exp',['utløp','utløpsdato','best før','holdbar til','expiry']]];
const WZ_FIELDS = [['', '– Ikke bruk –'], ['name','Varenavn (må velges)'], ['no','Varenummer hos leverandøren'], ['sup','Leverandør (navn eller kode)'], ['unit','Enhet (stk, kg, l, kartong …)'], ['qty','Antall på lager nå – blir første telling'], ['bought','Kjøpt antall i perioden – gir forbruk per uke'], ['date','Dato (levering eller faktura)'], ['stor','Lager (kjøl, frys, tørr)'], ['cat','Kategori'], ['pack','Pakningsstørrelse'], ['shelf','Holdbarhet (dager)'], ['manual','Forbruk per uke'], ['exp','Utløpsdato']];
/** Hjelpetekst som vises under valget */
const WZ_HELP = {name:'Navnet slik det står på fakturaen.', qty:'Det dere har på lager i dag. Brukes som første varetelling i steg 3.', bought:'Hvor mye som er kjøpt inn i perioden lista gjelder. Restoq deler på antall uker og får forbruk per uke.', date:'Brukes til å finne hvor lang perioden er.'};
let WZ = null;
function wzReset(clear){ if (clear) wzClearDraft(); WZ_EDITS = {}; WZ_CHG = {}; WZ = {step: 1, sheet: null, map: {}, defSup: '', newSups: [], invoices: [], rows: [], countMode: 'sheet', countDate: '', regInvoices: false, result: null, supF: '', manual: []}; }
async function readSheetFile(f){
  if (/\.(xlsx|xlsm|xls|ods|numbers)$/i.test(f.name) || /spreadsheet|excel/i.test(f.type)){
    const fd = new FormData(); fd.append('file', f);
    const res = await fetch('/api/import/sheet', {method:'POST', body:fd, credentials:'same-origin'}); const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Kunne ikke lese filen.');
    return j.sheets;
  }
  return [{name: f.name, rows: parseCsv(await f.text())}];
}
/** Finn overskriftsraden (første rad med en navnekolonne) og foreslå kolonner. */
const wzIsPriceHead = hd => /pris|price|beløp|belop|amount|kr\b|nok\b/i.test(String(hd || ''));
/** Gjett hva en kolonne inneholder ut fra overskriften. Returnerer felt og poeng (høyest vinner). */
function wzFieldFor(head){
  const h = searchNorm(head).replace(/\s+/g, ' ').trim(); if (!h) return null;
  const has = (...w) => w.some(x => new RegExp(`(^| )${x}( |$)`).test(h) || h.includes(x));
  const isSum = has('sum', 'summer', 'totalt', 'total');
  if (has('utlop', 'best for', 'holdbar til', 'expiry')) return ['exp', 9];
  if (has('holdbarhet', 'shelf')) return ['shelf', 8];
  if (has('forbruk', 'usage')) return ['manual', 8];
  if (has('pakning', 'pack')) return ['pack', 7];
  if (has('kategori', 'category', 'varegruppe')) return ['cat', 7];
  if (has('lagertype', 'storage', 'oppbevaring')) return ['stor', 7];
  if (has('belop', 'amount', 'linjesum', 'sum kr', 'nok')) return null; // priser kommer fra fakturaene
  if (has('antall', 'qty', 'quantity', 'mengde', 'stk antall')){
    if (has('kjopt', 'levert', 'fakturert', 'solgt', 'bestilt', 'innkjop') || isSum) return ['bought', 8];
    return ['qty', 7];
  }
  if (has('beholdning', 'pa lager', 'telling', 'talt', 'stock', 'lagerbeholdning')) return ['qty', 9];
  if (has('pris', 'price', 'a pris', 'enhetspris', 'nettopris')) return null; // priser kommer fra fakturaene
  if (has('dato', 'date')) return ['date', 6];
  if (has('enhet', 'unit', 'enh')) return ['unit', 7];
  if (has('varenr', 'vare nr', 'varenummer', 'artikkelnr', 'art nr', 'artnr', 'item no', 'sku', 'produktnr')) return ['no', 9];
  if (has('varenavn', 'navn', 'beskrivelse', 'description', 'produkt', 'item name', 'artikkel', 'tekst')) return ['name', 8];
  if (h === 'vare' || h === 'item' || h === 'product') return ['name', 7];
  if (has('leverandor', 'supplier', 'lev navn')) return ['sup', 8];
  if (h === 'lev' ) return ['sup', 5];
  if (h === 'nr' || h === 'no') return ['no', 4];
  return null;
}
function wzGuess(rows){
  for (let r = 0; r < Math.min(rows.length, 15); r++){
    const cand = rows[r].map((hd, i) => { const g = wzFieldFor(hd); return g ? {f: g[0], score: g[1], i} : null; }).filter(Boolean).sort((a, b) => b.score - a.score);
    const map = {}; cand.forEach(c => { if (map[c.f] == null) map[c.f] = c.i; });
    if (map.name != null){ return {headRow: r, map, weeks: wzWeeksGuess(rows, r, map)}; }
  }
  return {headRow: 0, map: {}};
}
/** Periodelengde i uker: fra datokolonnen, eller fra arknavn som «07-09.26» (juli–sept.). */
function wzWeeksGuess(rows, headRow, map, sheetName){
  if (map.date != null){
    const ds = rows.slice(headRow + 1).map(r => String(r[map.date] || '')).map(v => /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0,10) : (v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/) ? (m => `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`)(v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/)) : '')).filter(Boolean).sort();
    if (ds.length > 1){ const d = (new Date(ds[ds.length-1]) - new Date(ds[0])) / 86400000; if (d >= 6) return Math.max(1, Math.round((d + 1) / 7)); }
  }
  const m = String(sheetName || '').match(/\b(\d{1,2})\s*[-–]\s*(\d{1,2})[.\/](\d{2,4})\b/);
  if (m && +m[1] >= 1 && +m[2] <= 12 && +m[2] >= +m[1]) return Math.round((+m[2] - +m[1] + 1) * 4.345);
  return null;
}
const supNorm = s => normName(s).replace(/\b(AS|ASA|AB|DA|ANS|NORGE|NORWAY)\b/g,'').replace(/\s+/g,' ').trim();
const sameSupName = (a, b) => { const x = supNorm(a), y = supNorm(b); return !!x && !!y && (x === y || (Math.min(x.length, y.length) > 3 && (x.includes(y) || y.includes(x)))); };
/** Leverandør i lista: kode (SG) eller navn. Ukjent navn blir ny leverandør. */
function wzSupFor(val){
  const v = String(val || '').trim(); if (!v) return '';
  const set = SET(); if (set.suppliers[v.toUpperCase()]) return v.toUpperCase();
  const nv = normName(v).replace(/\b(AS|ASA|AB|DA|ANS)\b/g,'').trim();
  const c = Object.keys(set.suppliers).find(c => { const s = normName(set.suppliers[c].name).replace(/\b(AS|ASA|AB|DA|ANS)\b/g,'').trim(); return s === nv || (nv.length > 3 && (s.includes(nv) || nv.includes(s))); }); if (c) return c;
  const n = WZ.newSups.find(n => sameSupName(n.sup.name, v)); if (n) return n.code;
  let code = suggestCode(v); while (WZ.newSups.some(n => n.code === code)) code = code.slice(0,3) + (WZ.newSups.length + 1);
  WZ.newSups.push({code, sup: {name: v, orgnr:'', wd:[], days:'Etter avtale', interval:7, lead:1, safety:2, notes:'', fees:'', contacts:[]}, fromSheet: true}); return code;
}
/** Kategori fra lista: «Mat › Fryst», «Mat/Fryst», «Fryst» eller fritekst. */
function wzCatFrom(cat, name, stor){
  const parts = String(cat || '').split(/\s*[›>\/]\s*/).filter(Boolean);
  if (parts.length === 2){ const g = CATS().find(x => x.name.toLowerCase() === parts[0].toLowerCase()); const x = g && g.subs.find(y => y.name.toLowerCase() === parts[1].toLowerCase()); if (x) return {group: g.name, cat: x.name}; }
  const c = suggestCat((cat || '') + ' ' + (name || '')); return c || {group: '', cat: ''};
}
function wzSheetRows(){
  const s = WZ.sheet; if (!s) return [];
  const rows = s.sheets[s.idx].rows.slice(s.headRow + 1); const m = WZ.map;
  const g = (r, k) => m[k] != null && m[k] !== '' ? String(r[m[k]] ?? '').trim() : '';
  const weeks = WZ.weeks > 0 ? WZ.weeks : null;
  return rows.map(r => { const qty = num(g(r,'qty')), bought = num(g(r,'bought'));
    return {src:'liste', sup: wzSupFor(g(r,'sup')) || WZ.defSup || NO_SUP, no: g(r,'no'), name: g(r,'name'), unit: g(r,'unit') || 'stk', price: 0, bought, srcDate: /^\d{4}-\d{2}-\d{2}/.test(g(r,'date')) ? g(r,'date').slice(0,10) : null, ...(c => ({...c, stor: storStrict(g(r,'stor')) || suggestStor(g(r,'name') + ' ' + g(r,'cat'), c, g(r,'cat'))}))(wzCatFrom(g(r,'cat'), g(r,'name'), g(r,'stor'))), pack: num(g(r,'pack')) || 1, shelf: num(g(r,'shelf')), manual: num(g(r,'manual')) ?? (bought != null && weeks ? Math.round(bought / weeks * 10) / 10 : null), qty, exp: /^\d{4}-\d{2}-\d{2}$/.test(g(r,'exp')) ? g(r,'exp') : null}; }).filter(x => x.name && !/^EKSEMPEL\b/i.test(x.name) && !/^(sum|totalt?|grand total|totalsum)\b/i.test(x.name));
}
/** Slår sammen kandidater fra liste og fakturaer, og markerer varer som finnes. */
function wzBuildRows(){
  const items = getItems(); const out = []; const seen = new Map(); WZ.charges = [];
  const byName = new Map();
  const add = x => {
    const supCode = x.sup;
    // Frakt, gebyrer, pant og avgifter fra fakturaene: egne linjer på leverandøren, ikke varer
    if (x.src === 'faktura' && FEE_RE.test(x.name || '')){ const kind = chargeKind(x.name); const k = [supCode, chargeKey(kind, x.name), x.srcName || '', WZ.charges.length].join('|'); WZ.charges.push({k, sup: supCode, name: x.name, no: x.no, kind, amount: x.amount ?? x.price, date: x.srcDate, src: x.srcName}); return; }
    let key = supCode + '|' + (x.no ? normNo(x.no) : 'N:' + normName(x.name));
    // Samme vare i lista (uten varenr.) og på fakturaen (med varenr.), eller omvendt: slå sammen på navn
    const nk = supCode + '|' + normName(x.name);
    if (!seen.has(key) && byName.has(nk)){ const o = byName.get(nk); if (!x.no || !o.no || normNo(x.no) === normNo(o.no)){ key = o._key; if (x.no && !o.no) o.no = x.no; } }
    let ex = items.find(i => i.sup === supCode && ((x.no && normNo(i.no) === normNo(x.no)) || normName(i.name) === normName(x.name)));
    // Varen finnes uten leverandør (importert fra liste): fakturalinjen fra en ekte leverandør kobler den
    let link = false;
    if (!ex && supCode && !isNoSup(supCode)){ const ns = items.filter(i => isNoSup(i.sup) && ((x.no && normNo(i.no) === normNo(x.no)) || normName(i.name) === normName(x.name))); if (ns.length === 1){ ex = ns[0]; link = true; } }
    if (seen.has(key)){ const o = seen.get(key); if (x.qty != null) o.qty = (o.qty || 0) + x.qty; if (x.src !== o.src) o.src = 'begge'; if (x.price && x.srcDate >= (o.srcDate || '')) { o.price = x.price; o.srcDate = x.srcDate; o.srcName = x.srcName; } return; }
    const fee = FEE_RE.test(x.name || '') || (x.price || 0) < 0;
    // varer som finnes: vis lagertype og kategori slik de er lagret, så bare brukerens egne endringer lagres
    const row = {...x, ...(ex ? {stor: ex.stor || '', group: catOf(ex).group, cat: catOf(ex).cat} : {}), id: out.length, ex: ex || null, link, on: (link || !ex) && !fee && !!supCode, fee, _key: key};
    seen.set(key, row); if (!byName.has(nk)) byName.set(nk, row); out.push(row);
  };
  wzSheetRows().forEach(add);
  (WZ.manual || []).forEach(add);
  WZ.invoices.filter(v => v.inv && !v.dup).forEach(v => { const sup = v.supCode; v.inv.lines.forEach(l => add({src:'faktura', srcDate: v.inv.invoiceDate || '', srcName: v.inv.invoiceNo, sup, amount: chargeAmount(l), no: l.itemNo || '', name: (l.description || '').toUpperCase(), unit: (l.unit || 'stk').toLowerCase(), price: l.unitPrice ?? (l.qty ? (l.lineTotal || 0) / l.qty : 0), ...(c => ({...c, stor: suggestStor((l.description || '') + ' ' + (l.category || ''), c, l.storage)}))(suggestCat((l.category || '') + ' ' + (l.description || '')) || {group: '', cat: ''}), pack: 1, shelf: l.shelfDays ?? null, gtin: l.gtin || '', qty: null})); });
  WZ.rows = out;
}
/** Samme faktura: samme fil (navn + størrelse) eller samme fakturanummer hos samme leverandør. */
const wzSameInv = (a, b) => (a.name === b.name && a.size && a.size === b.size) || (!!a.inv?.invoiceNo && a.inv?.invoiceNo === b.inv?.invoiceNo && (a.supCode === b.supCode || sameSupName(a.inv.supplierName, b.inv.supplierName)));
function wzMarkDups(){ WZ.invoices.forEach((v, i) => { v.dup = !!v.inv && WZ.invoices.slice(0, i).some(o => o.inv && !o.dup && wzSameInv(o, v)); }); }
const wzSupName = c => SET().suppliers[c]?.name || WZ.newSups.find(n => n.code === c)?.sup.name || (isNoSup(c) ? 'Uten leverandør' : c);
/** Legg til en artikkel for hånd i lista i Kom i gang. Uten varenummer får den et RE-nummer når den lagres. */
function wzAddItemModal(){
  const set = SET();
  const sups = [...Object.keys(set.suppliers).map(c => [c, set.suppliers[c].name]), ...WZ.newSups.filter(n => !set.suppliers[n.code]).map(n => [n.code, n.sup.name + ' (ny)'])];
  const defSup = WZ.supF || WZ.defSup || (sups[0] || [''])[0];
  modal(`<h3>Legg til artikkel</h3><div class="small muted">Artikkelen legges til lista og opprettes når du fullfører veiviseren. Pris hentes fra leverandørfakturaen.</div>
    ${sups.length ? '' : '<div class="note warn small"><div>Legg inn minst én leverandør i steg 1 først.</div></div>'}
    <div class="grid g2"><label class="f">Leverandør<select id="waSup">${sups.map(([c, n]) => `<option value="${esc(c)}" translate="no" ${c === defSup ? 'selected' : ''}>${esc(c)} – ${esc(n)}</option>`).join('')}</select></label>
      <label class="f">Varenummer hos leverandøren (valgfritt)<input type="text" id="waNo" placeholder="Tomt = RE-nummer fra Restoq"></label></div>
    <label class="f">Varenavn<input type="text" id="waName" placeholder="f.eks. SMØR USALTET 500G"></label>
    <div class="grid g2"><label class="f">Enhet<input type="text" id="waUnit" value="stk"></label><label class="f">Antall på lager nå (valgfritt)<input type="text" inputmode="decimal" id="waQty" placeholder="Blir første telling"></label></div>
    <div class="grid g2"><label class="f">Kategori<select id="waCat" class="sug">${catOptions('', '')}</select></label><label class="f">Lager<select id="waStor" class="sug">${storOptions('')}</select></label></div>
    <div class="small muted">Har varen ikke eget nummer hos leverandøren, lager Restoq et unikt nummer automatisk (RE-000001, RE-000002 …).</div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn" id="waMore" ${sups.length ? '' : 'disabled'}>Legg til og ny</button><button class="btn primary" id="waOk" ${sups.length ? '' : 'disabled'}>Legg til</button></div>`, m => {
    const nameEl = m.querySelector('#waName'); setTimeout(() => nameEl.focus(), 0);
    bindSuggest(m, '#waName', '#waCat', '#waStor');
    const save = again => {
      const g = sel => m.querySelector(sel).value.trim();
      const name = g('#waName').toUpperCase(); if (!name){ toast('Skriv inn varenavn.'); return; }
      const sup = g('#waSup'), no = g('#waNo');
      if ((WZ.manual || []).some(x => x.sup === sup && normName(x.name) === normName(name))){ toast('Artikkelen er allerede lagt til.'); return; }
      WZ.manual = WZ.manual || [];
      WZ.manual.push({src:'manuell', sup, no, name, unit: (g('#waUnit') || 'stk').toLowerCase(), price: 0, stor: g('#waStor'), ...splitCat(g('#waCat')), pack: 1, shelf: null, manual: null, qty: num(g('#waQty')), exp: null});
      toast(`Lagt til: ${name}`);
      if (again){ ['#waNo', '#waName', '#waQty'].forEach(x => m.querySelector(x).value = ''); ['#waCat', '#waStor'].forEach(x => { const el = m.querySelector(x); el.value = ''; delete el.dataset.touched; }); nameEl.focus(); render(); return; }
      closeModal(); render();
    };
    m.querySelector('#waOk').onclick = () => save(false);
    m.querySelector('#waMore').onclick = () => save(true);
    nameEl.onkeydown = e => { if (e.key === 'Enter') save(true); };
  });
}
function wzDelInv(idx){
  const del = new Set(idx); WZ.invoices = WZ.invoices.filter((v, i) => !del.has(i));
  WZ.newSups = WZ.newSups.filter(n => n.fromSheet || WZ.invoices.some(v => v.supCode === n.code));
  wzMarkDups();
  if (WZ.supF && !WZ.invoices.some(v => v.supCode === WZ.supF) && !wzSheetRows().some(r => r.sup === WZ.supF)) WZ.supF = '';
  render();
}
async function wzReadInvoices(files){
      let noCredit = false;
      for (const f of files){
        const v = {name: f.name, size: f.size, busy: true};
        const same = WZ.invoices.find(o => o.inv && o.name === f.name && o.size === f.size);
        if (same){ Object.assign(v, {busy: false, inv: same.inv, fileId: same.fileId, supCode: same.supCode}); WZ.invoices.push(v); wzMarkDups(); render(); continue; }
        WZ.invoices.push(v); render();
        try {
          if (f.size > 10*1024*1024) throw new Error('Større enn 10 MB');
          const fd = new FormData(); fd.append('file', f);
          const up = await fetch('/api/files', {method:'POST', body:fd, credentials:'same-origin'}); const uj = await up.json().catch(() => ({})); if (!up.ok) throw new Error(uj.error || 'Opplasting feilet');
          v.fileId = uj.id;
          if (noCredit) throw {status: 402};
          v.inv = await readInvoiceFile(uj.id);
          wzAttachSup(v);
        } catch(err){ if (err && err.status === 402){ noCredit = true; v.err = CREDIT_ERR; } else v.err = err.message || 'Kunne ikke lese'; }
        v.busy = false; wzMarkDups(); render();
      }
      if (noCredit) setCreditRetry(() => wzRetryCredit());
}
/** Etter påfylling: les fakturaene som stoppet på tom kreditt (fra Tripletex og opplastede). */
async function wzRetryCredit(){
  if (!WZ) return;
  const stuck = WZ.invoices.filter(isCreditStuck);
  const docs = stuck.filter(v => v.ttx).map(ttxDocOf).filter(Boolean);
  const files = stuck.filter(v => !v.ttx && v.fileId);
  if (!docs.length && !files.length){ toast('Ingen fakturaer står og venter på kreditt. Hent eller last opp fakturaene på nytt.'); return; }
  if (view !== 'komigang') go('komigang');
  let noCredit = false, ok = 0;
  for (const v of files){
    if (noCredit) break;
    v.err = null; v.busy = true; render();
    try { v.inv = await readInvoiceFile(v.fileId); wzAttachSup(v); ok++; }
    catch(e){ if (e && e.status === 402){ noCredit = true; v.err = CREDIT_ERR; } else v.err = e.message || 'Kunne ikke lese'; }
    v.busy = false; wzMarkDups(); render();
  }
  if (noCredit){ setCreditRetry(() => wzRetryCredit()); return; }
  if (docs.length) await wzReadTtx(docs);
  else toast(`${ok} av ${files.length} fakturaer er lest.`);
}
/** Etter lesing: koble fakturaen til en registrert leverandør, eller foreslå en ny (samles på org.nr./navn). */
function wzAttachSup(v){
  const m = matchSupplier(SET(), v.inv);
  if (m) { v.supCode = m; return; }
  const same = WZ.newSups.find(n => (v.inv.supplierOrgNo && n.sup.orgnr === v.inv.supplierOrgNo.replace(/\D/g,'')) || sameSupName(n.sup.name, v.inv.supplierName));
  if (same){ v.supCode = same.code; const fi = supFromInvoice(v.inv); Object.keys(fi).forEach(k => { if (!same.sup[k] || (Array.isArray(same.sup[k]) && !same.sup[k].length)) same.sup[k] = fi[k]; }); if (same.fromSheet) same.sup.name = v.inv.supplierName || same.sup.name; }
  else if (v.inv.supplierName){ const sup = {...supFromInvoice(v.inv), wd:[], days:'Etter avtale', interval:7, lead:1, safety:2, notes:'', fees:''}; let code = suggestCode(sup.name); while (WZ.newSups.some(n => n.code === code)) code = code.slice(0,3) + Math.floor(Math.random()*9+1); WZ.newSups.push({code, sup}); v.supCode = code; }
  else v.supCode = '';
}
/* ---- Kom i gang fra Tripletex: fakturaer for de siste ukene, velg leverandører, les dem ---- */
let TTXO = null;
/** Fakturaer som stoppet fordi Claude-kontoen var tom: påminnelse med «Fyll på» og «Fortsett» (også etter at siden er lastet på nytt). */
function wzCreditNote(){
  const n = WZ.invoices.filter(isCreditStuck).length;
  return n ? `<div class="note warn"><div>${n} <span>fakturaer stoppet fordi Claude-kontoen var tom for kreditt.</span></div><div class="row" style="gap:8px"><a class="btn sm" href="${CREDIT_URL}" target="_blank" rel="noopener noreferrer">Fyll på kreditt</a><button class="btn primary sm" id="wzCredit">Fortsett lesingen</button></div></div>` : '';
}
function wzTtxCard(where){
  const ac = (S.integrations || {}).accounting || {};
  if (!S.features?.readInvoice || !ac.available) return '';
  if (!ac.connected) return where === 1 ? `<div class="note info"><div><b>Bruker dere Tripletex?</b> Koble til først. Da henter Restoq leverandørfakturaene for de siste ukene, og du velger hvilke leverandører som skal med.</div><button class="btn" data-go="oppsett">Koble til Tripletex</button></div>` : '';
  const busy = WZ.invoices.some(v => v.ttx && v.busy);
  const failed = WZ.invoices.filter(v => v.ttx && v.err && !v.inv && !isCreditStuck(v));
  return `<div class="card grid" style="gap:8px;border-color:var(--ink)"><h3>Hent fakturaer fra Tripletex</h3><div class="small muted">Restoq henter leverandørfakturaene for de siste ukene, gruppert per leverandør. Du krysser av for leverandørene som skal med, og Restoq leser leverandøropplysninger, varer og priser fra fakturaene.</div><div class="row"><button class="btn primary" id="wzTtx" ${busy ? 'disabled' : ''}>${busy ? '<span class="spin"></span> Leser fakturaer …' : 'Hent fra Tripletex'}</button>${failed.length && !busy ? `<button class="btn" id="wzTtxRetry">Prøv de ${failed.length} som feilet på nytt</button>` : ''}${WZ.invoices.some(v => v.ttx) ? `<span class="small muted">${WZ.invoices.filter(v => v.ttx && v.inv).length} av ${WZ.invoices.filter(v => v.ttx).length} fakturaer fra Tripletex er lest</span>` : ''}</div></div>`;
}
function wzTtxModal(weeks){
  weeks = weeks || TTXO?.weeks || 8;
  modal(`<h3>Hent fakturaer fra Tripletex</h3><div id="ttxoBody" class="grid" style="gap:12px"><div class="small muted"><span class="spin"></span> <span>Henter leverandørfakturaer for de siste ${weeks} ukene …</span></div></div>`, async m => {
    try {
      const d = await api('GET', '/api/tripletex/oppstart?uker=' + weeks);
      const pre = g => g.goods === true || (g.goods === null && g.key !== 'ukjent' && !!matchSupplier(SET(), {supplierName: g.name, supplierOrgNo: g.orgnr}));
      TTXO = {weeks, data: d, sel: new Set(d.groups.filter(pre).map(g => g.key))};
      if (document.body.contains(m)) ttxoDraw(m);
    } catch(e){
      const b = m.querySelector('#ttxoBody'); if (!b) return;
      b.innerHTML = `<div class="note warn"><div>${esc(e.message || 'Kunne ikke hente fra Tripletex.')}</div></div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`;
      b.querySelectorAll('[data-close]').forEach(x => x.onclick = closeModal);
    }
  });
}
function ttxoDraw(m){
  const {data, sel, weeks} = TTXO; const G = data.groups;
  const chosen = G.filter(g => sel.has(g.key));
  const done = new Set(WZ.invoices.filter(v => v.ttx && !v.err).map(v => v.ttx));
  const docsOf = g => g.docs.filter(d => !done.has(d.kind + ':' + d.id));
  const n = chosen.reduce((s, g) => s + docsOf(g).length, 0);
  const total = G.reduce((s, g) => s + g.count, 0);
  m.querySelector('#ttxoBody').innerHTML = `
    <div class="row" style="gap:6px"><span class="small">Periode:</span>${[4, 6, 8, 12].map(w => `<button class="btn sm ${w === weeks ? 'primary' : ''}" data-ttxw="${w}">${w} uker</button>`).join('')}</div>
    ${G.length ? `<div class="small muted"><span>Fant</span> ${total} <span>fakturaer fra</span> ${G.length} <span>leverandører</span> (${fmtDL(data.from)} – ${fmtDL(data.to)}). <span>Leverandører som er bokført som varekjøp (kontoklasse 4), eller som allerede er registrert i Restoq, er krysset av. Strøm, husleie, regnskap og lignende lar du stå uten kryss.</span></div>
    <div class="row" style="gap:6px"><button class="btn sm" id="ttxoAll">Velg alle</button><button class="btn sm" id="ttxoNone">Fjern alle</button></div>
    <div class="tblwrap" style="max-height:380px"><table><thead><tr><th></th><th>Leverandør</th><th>Bokført på</th><th class="n">Fakturaer</th><th class="n">Sum</th><th>Siste</th></tr></thead><tbody>
    ${G.map(g => `<tr class="${sel.has(g.key) ? '' : 'off'}"><td><input type="checkbox" data-ttxg="${esc(g.key)}" ${sel.has(g.key) ? 'checked' : ''} style="width:20px;height:20px" aria-label="Ta med"></td><td><b translate="no">${esc(g.name)}</b>${g.orgnr ? `<div class="isub" translate="no">${esc(fmtOrg(g.orgnr))}</div>` : ''}${matchSupplier(SET(), {supplierName: g.name, supplierOrgNo: g.orgnr}) ? '<div class="isub">Registrert i Restoq</div>' : ''}</td><td class="small">${g.accounts.length ? g.accounts.slice(0, 3).map(a => `<div translate="no">${a.number} ${esc(a.name)}</div>`).join('') + (g.goods ? '<span class="pill p-ok">varekjøp</span>' : '') : '<span class="muted">Ikke bokført ennå</span>'}</td><td class="n">${g.count}${g.count !== docsOf(g).length ? `<div class="isub">${g.count - docsOf(g).length} lest</div>` : ''}</td><td class="n small">${g.sum ? kr(g.sum) : '–'}</td><td class="small">${g.last ? fmtDL(g.last) : '–'}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">Fant ingen leverandørfakturaer i Tripletex for de siste ${weeks} ukene. Velg en lengre periode, eller last opp fakturaer selv.</div>`}
    ${data.noFile ? `<div class="small muted">${data.noFile} <span>bilag i bilagsmottaket har ikke vedlegg og tas ikke med.</span></div>` : ''}
    <div class="row between"><div class="small"><b>${chosen.length} <span>leverandører</span> · ${n} <span>fakturaer</span></b> <span class="muted">${n > 150 ? '– over grensen på 150 lesinger per døgn. Velg kortere periode eller færre leverandører.' : 'leses med Claude.'}</span></div><div class="row"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="ttxoGo" ${n ? '' : 'disabled'}>Hent og les ${n} fakturaer</button></div></div>`;
  m.querySelectorAll('[data-close]').forEach(x => x.onclick = closeModal);
  m.querySelectorAll('[data-ttxw]').forEach(b => b.onclick = () => wzTtxModal(+b.dataset.ttxw));
  m.querySelectorAll('[data-ttxg]').forEach(cb => cb.onchange = () => { cb.checked ? sel.add(cb.dataset.ttxg) : sel.delete(cb.dataset.ttxg); ttxoDraw(m); });
  const a = m.querySelector('#ttxoAll'); if (a) a.onclick = () => { G.forEach(g => sel.add(g.key)); ttxoDraw(m); };
  const no = m.querySelector('#ttxoNone'); if (no) no.onclick = () => { sel.clear(); ttxoDraw(m); };
  const go = m.querySelector('#ttxoGo'); if (go) go.onclick = () => { closeModal(); wzReadTtx(chosen.flatMap(g => docsOf(g).map(d => ({...d, supName: g.name})))); };
}
async function wzReadTtx(docs){
  WZ.invoices = WZ.invoices.filter(v => !(v.ttx && v.err && docs.some(d => d.kind + ':' + d.id === v.ttx)));
  const jobs = docs.map(d => { const v = {name: `Tripletex: ${d.supName}${d.invoiceNo ? ' · ' + d.invoiceNo : ''}`, size: 0, busy: true, ttx: d.kind + ':' + d.id, doc: d}; WZ.invoices.push(v); return [v, d]; });
  render();
  let i = 0, stop = false, ok = 0, creditMsg = '', stopMsg = '';
  const worker = async () => {
    while (i < jobs.length && !stop){
      const [v, d] = jobs[i++];
      try {
        // Blir lesingen avbrutt av en omstart, venter vi til serveren er oppe, forklarer hvorfor og prøver én gang til
        const r = await apiWithRecovery('POST', '/api/tripletex/oppstart/les', {kind: d.kind, id: d.id}, note => { v.note = note; render(); toast(note); });
        v.note = ''; v.fileId = r.fileId; v.inv = r.invoice; wzAttachSup(v); ok++;
      }
      catch(e){ v.note = ''; v.err = e.status === 402 ? CREDIT_ERR : (e.message && e.message !== 'Kunne ikke lagre.' ? e.message : `Serveren svarte ikke som forventet${e.status ? ' (HTTP ' + e.status + ')' : ''}. Prøv igjen.`); if (e.status === 402){ stop = true; creditMsg = e.message; } else if (e.status === 429){ stop = true; stopMsg = 'Ikke lest – døgngrensen er nådd. Prøv igjen i morgen.'; } else if (e.outage === 'down' || (e.status === 503 && !e.outage)){ stop = true; stopMsg = 'Ikke lest – stoppet fordi: ' + (e.message || 'serveren svarer ikke'); } }
      v.busy = false; wzMarkDups(); render();
    }
  };
  // Én om gangen: store PDF-er samtidig kan gå tom for minne på Render (gratis- og Starter-planen har 512 MB)
  await worker();
  jobs.forEach(([v]) => { if (v.busy){ v.busy = false; v.err = creditMsg ? CREDIT_ERR : (stopMsg || 'Ikke lest.'); } });
  wzMarkDups(); render();
  if (creditMsg){ setCreditRetry(() => wzRetryCredit()); toast('Fyll på kreditt, og trykk «Fortsett» – da leses resten.'); }
  else toast(`${ok} av ${jobs.length} fakturaer fra Tripletex er lest.`);
}
/* ---- Oppstart: sjekkliste over det som må være på plass, og lagring av påbegynt veiviser ---- */
function setupTasks(){
  const set = SET(); const sups = realSupCodes(set).map(c => set.suppliers[c]); const nNoSup = getItems().filter(i => isNoSup(i.sup)).length; const acc = (S.integrations || {}).accounting || {}; const pd = (S.integrations || {}).planday || {};
  return [
    {k: 'sup', req: true, label: 'Leverandører', why: 'Hvem dere handler fra. Raskest: last opp en faktura, så leser Restoq leverandøren.', done: sups.length > 0, go: 'komigang', btn: 'Legg inn'},
    {k: 'items', req: true, label: 'Varer', why: 'Fra vareliste (Excel/CSV) eller fakturaer. Prisene hentes fra fakturaene.', done: getItems().length > 0, go: 'komigang', btn: 'Legg inn'},
    {k: 'nosup', req: true, label: 'Koble varer til leverandør', why: `${nNoSup} varer ble importert uten leverandør. De må kobles til leverandør før Restoq kan foreslå bestillinger.`, done: false, go: 'varer', btn: 'Koble', hide: !nNoSup},
    {k: 'count', req: true, label: 'Første varetelling', why: 'Uten telling vet ikke Restoq hva som står på lager, og kan ikke foreslå bestillinger.', done: !!C.cur, go: 'telling', btn: 'Tell'},
    {k: 'days', req: true, label: 'Leveringsdager per leverandør', why: 'Brukes til å regne ut når dere må bestille og hvor mye som må holde til neste levering.', done: sups.length > 0 && sups.every(s => String(s.days || '').trim() || (s.wd && s.wd.length)), go: 'leverandorer', btn: 'Sett opp'},
    {k: 'sales', req: true, label: 'Forventet salg', why: 'Forbruket skaleres med salget. Legg inn salg per uke, eller koble Planday.', done: !!set.expectedSales || (set.weeks || []).length > 0 || !!pd.connected, go: 'oppsett:innkjop', btn: 'Legg inn'},
    {k: 'acc', req: false, label: 'Regnskap (Tripletex)', why: 'Henter fakturaer fra bilagsmottaket og sender dem tilbake med kontoforslag.', done: !!acc.connected, go: 'oppsett:integrasjoner', btn: 'Koble til', hide: !acc.available},
    {k: 'pd', req: false, label: 'Planday', why: 'Henter omsetningsplan og faktisk omsetning to ganger om dagen.', done: !!pd.connected, go: 'oppsett:integrasjoner', btn: 'Koble til', hide: !pd.available},
  ].filter(t => !t.hide);
}
function setupChecklistHtml(opts = {}){
  const t = setupTasks(); const req = t.filter(x => x.req); const nDone = req.filter(x => x.done).length; const pct = Math.round(nDone / req.length * 100);
  const next = req.find(x => !x.done);
  return `<div class="card grid setupcard" style="gap:12px"><div class="row between"><div><h3>${opts.title || 'Oppstart'}</h3><div class="small muted"><span>${nDone} av ${req.length} på plass</span>${next ? ` · <span>Neste:</span> <b>${esc(next.label)}</b>` : ''}</div></div>${opts.hideBtn ? '<button class="btn sm" id="setupHide">Skjul</button>' : ''}</div>
    <div class="setupbar"><i style="width:${pct}%"></i></div>
    <ol class="setuplist">${t.map(x => `<li class="${x.done ? 'done' : ''}${x === next ? ' next' : ''}"><span class="ck">${x.done ? '✓' : ''}</span><div><b>${esc(x.label)}</b>${x.req ? '' : ' <span class="pill p-ok">valgfritt</span>'}<div class="small muted">${esc(x.why)}</div></div>${x.done ? '' : `<button class="btn sm ${x === next ? 'primary' : ''}" data-go="${x.go}">${esc(x.btn)}</button>`}</li>`).join('')}</ol>
    <div class="small muted"><span>Står du fast?</span> <a href="#" class="setuphelp">Send oss en melding</a> <span>– vi hjelper deg i gang.</span></div></div>`;
}
function bindSetupChecklist(root){
  root.querySelectorAll('.setuphelp').forEach(a => a.onclick = e => { e.preventDefault(); feedbackModal(); });
  const hb = root.querySelector('#setupHide'); if (hb) hb.onclick = async () => { const s = JSON.parse(JSON.stringify(SET())); s.setupHidden = C.today; await saveSettings(s); toast('Sjekklisten finner du igjen under Kom i gang.'); };
}
const WZ_LS = () => 'restoq-wz-' + ((S.me && S.me.org) || 'lokal');
let wzSaveT = null;
function wzSave(){ clearTimeout(wzSaveT); wzSaveT = setTimeout(() => { if (!WZ) return; const busy = WZ.invoices.some(v => v.busy); if (busy) return;
  const empty = WZ.step === 1 && !WZ.sheet && !WZ.invoices.length && !(WZ.manual || []).length && !WZ.newSups.length;
  try { if (empty || WZ.step === 4){ localStorage.removeItem(WZ_LS()); return; } const d = {at: Date.now(), WZ: {...WZ, rows: []}, WZ_EDITS, WZ_CHG};
    try { localStorage.setItem(WZ_LS(), JSON.stringify(d)); } catch(e){ d.WZ = {...d.WZ, sheet: null, map: {}}; d.noSheet = true; localStorage.setItem(WZ_LS(), JSON.stringify(d)); } } catch(e){} }, 400); }
function wzLoadDraft(){ try { const d = JSON.parse(localStorage.getItem(WZ_LS())); if (!d || !d.WZ || Date.now() - d.at > 14 * 864e5) return null; return d; } catch(e){ return null; } }
function wzClearDraft(){ try { localStorage.removeItem(WZ_LS()); } catch(e){} }
function vKomigang(){
  if (!WZ){ const d = S.canManage ? wzLoadDraft() : null; if (d){ wzReset(); Object.assign(WZ, d.WZ); WZ_EDITS = d.WZ_EDITS || {}; WZ_CHG = d.WZ_CHG || {}; WZ.restored = {at: d.at, noSheet: !!d.noSheet}; (WZ.invoices || []).forEach(v => { if (v.busy){ v.busy = false; v.err = 'Lesingen ble avbrutt – fjern og hent på nytt.'; } }); if (WZ.step > 3) WZ.step = 3; } else wzReset(); }
  if (!S.canManage){ $('#view').innerHTML = `<div class="card"><h2>Kom i gang</h2><div class="muted">Det er administrator hos dere som legger inn leverandører og varer. Når det er gjort, kan du telle og bestille.</div></div>`; return; }
  const set = SET(); const steps = ['Leverandører', 'Varer', 'Beholdning', 'Ferdig'];
  const fresh = !Object.keys(set.suppliers).length && !getItems().length && !WZ.invoices.length && !WZ.sheet;
  let h = `<div class="row between" style="flex-wrap:nowrap;align-items:flex-start"><div style="flex:1;min-width:0"><h2>Kom i gang</h2><div class="muted">Legg inn leverandører og varer fra vareliste og/eller fakturaer. Du velger selv hvilke varer som tas med, og om beholdningen skal legges inn nå. Det tar vanligvis 10–20 minutter, og ingenting lagres før du trykker «Legg inn» i steg 3.</div></div><button class="btn" data-go="oversikt">Lukk</button></div>
    <ol class="wzsteps">${steps.map((s, i) => `<li class="${WZ.step === i+1 ? 'on' : WZ.step > i+1 ? 'done' : ''}" ${WZ.step > i+1 && WZ.step < 4 ? `data-wzstep="${i+1}" role="button" tabindex="0" title="Gå tilbake til ${s}"` : ''}><span>${WZ.step > i+1 ? '✓' : i+1}</span>${s}</li>`).join('')}</ol>`;
  if (WZ.restored && WZ.step < 4) h += `<div class="note info small"><div><span>Du fortsetter der du slapp</span> <span translate="no">(${new Date(WZ.restored.at).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})})</span>. ${WZ.restored.noSheet ? '<span>Vareliste-fila var for stor til å huskes – velg den på nytt i steg 2.</span> ' : ''}<button class="btn sm" id="wzRestart">Start på nytt</button></div></div>`;
  if (WZ.step === 1 && fresh) h += `<div class="card grid wzintro" style="gap:10px"><h3>Slik kommer du raskest i gang</h3>
    <div class="grid g3">
      <div><b>1. Ha klar</b><ul class="wtips small"><li>Noen ferske leverandørfakturaer (PDF, bilde eller EHF)</li><li>Gjerne en vareliste eller lagerliste i Excel – <a href="/restoq-varemal.xlsx" download>last ned mal</a></li></ul></div>
      <div><b>2. Anbefalt rekkefølge</b><ul class="wtips small"><li>Last opp fakturaene først – da får du leverandører, varer og priser på én gang</li><li>Legg til varelista for varer som ikke står på fakturaene</li></ul></div>
      <div><b>3. Etterpå</b><ul class="wtips small"><li>Tell varelageret (eller bruk antall fra lista)</li><li>Sett leveringsdager og forventet salg – så foreslår Restoq bestillinger</li></ul></div>
    </div><div class="small muted"><span>Du kan gå fram og tilbake mellom stegene. Det du har gjort så langt huskes på denne enheten i 14 dager, også om du lukker siden.</span> <a href="#" class="setuphelp">Trenger du hjelp?</a></div></div>`;
  if (WZ.step === 1){
    const codes = Object.keys(set.suppliers);
    h += wzCreditNote() + wzTtxCard(1);
    h += `<div class="card grid" style="gap:12px"><h3>1. Leverandører</h3><div class="small muted">Legg inn leverandørene dere handler fra. Laster du opp fakturaer i neste steg, kan nye leverandører opprettes derfra med kontonummer og kontaktinfo – da kan du hoppe over dette.</div>
      ${codes.length ? `<div class="chips">${codes.map(c => `<button class="chip" data-supedit="${esc(c)}" translate="no">${esc(set.suppliers[c].name)}</button>`).join('')}</div>` : '<div class="empty" style="padding:10px">Ingen leverandører ennå.</div>'}
      <div class="row"><button class="btn" id="wzSupNew">+ Ny leverandør</button>${S.features?.readInvoice ? `<label class="btn" style="cursor:pointer">📎 Les leverandør fra faktura<input type="file" id="wzInv1" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.xml" multiple class="hide"></label>` : ''}</div>
      <div class="small muted">${S.features?.readInvoice ? 'Last opp en eller flere fakturaer, så leser Restoq navn, org.nr., adresse, kontonummer og kontaktperson. Varelinjene fra fakturaene følger med til neste steg.' : ''}</div>
      ${(() => { const pend = WZ.newSups.filter(n => !n.fromSheet); const known = WZ.invoices.filter(v => v.inv && !v.dup && SET().suppliers[v.supCode]); return (pend.length || known.length || WZ.invoices.some(v => v.busy || v.err)) ? `<div class="grid" style="gap:8px">${WZ.invoices.filter(v => v.busy || v.err).map(v => `<div class="wzinv small"><b translate="no">${esc(v.name)}</b> – ${v.busy ? `<span class="spin"></span> <span>${v.note ? esc(v.note) : 'leser …'}</span>` : `<span style="color:var(--red)">${esc(v.err)}</span>`}</div>`).join('')}${pend.map(n => `<div class="wzinv"><div class="row between"><div><b translate="no">${esc(n.sup.name)}</b> <span class="pill p-tell">ny</span><div class="small muted" translate="no">${[n.sup.orgnr && 'org.nr. ' + fmtOrg(n.sup.orgnr), n.sup.bank && 'konto ' + fmtKonto(n.sup.bank), [n.sup.address, n.sup.city].filter(Boolean).join(', '), n.sup.email].filter(Boolean).map(esc).join(' · ') || 'Ingen detaljer funnet'}</div></div><button class="btn sm" data-wzsupreview="${esc(n.code)}">Se over og opprett</button></div></div>`).join('')}${known.map(v => `<div class="wzinv small"><b translate="no">${esc(SET().suppliers[v.supCode].name)}</b> – finnes allerede <span class="muted" translate="no">(${esc(v.name)})</span></div>`).join('')}${pend.length > 1 ? '<div><button class="btn sm primary" id="wzSupAll">Opprett alle nye</button></div>' : ''}</div>` : ''; })()}</div>
      <div class="row" style="justify-content:flex-end"><button class="btn primary lg" id="wzNext">Neste: varer</button></div>`;
  }
  if (WZ.step === 2){
    const s = WZ.sheet;
    h += wzCreditNote() + wzTtxCard(2);
    h += `<div class="grid g2" style="align-items:start">
      <div class="card grid" style="gap:10px"><h3>Vareliste eller lagerliste</h3><div class="small muted">Excel (.xlsx) eller CSV med én vare per rad. Har lista antall på lager, kan de brukes som første telling i neste steg. <a href="/restoq-varemal.xlsx" download>Last ned Excel-mal</a></div>
        <div class="row"><label class="btn ${s ? '' : 'primary'}" style="cursor:pointer">📄 Velg fil<input type="file" id="wzSheet" accept=".xlsx,.xlsm,.xls,.ods,.numbers,.csv,.txt" class="hide"></label><span class="small muted" translate="no">${s ? esc(s.file) : ''}</span>${s ? '<button class="btn sm" id="wzSheetDel">Fjern</button>' : ''}</div>
        ${s ? `${s.sheets.length > 1 ? `<label class="f">Ark<select id="wzSheetIdx">${s.sheets.map((x, i) => `<option value="${i}" ${i === s.idx ? 'selected' : ''} translate="no">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
          <div class="small muted">${wzSheetRows().length} varer funnet – velg hva kolonnene inneholder under.</div>` : ''}
      </div>
      <div class="card grid" style="gap:10px"><h3>Leverandørfakturaer</h3><div class="small muted">${S.features?.readInvoice ? 'Last opp én eller flere fakturaer (PDF, bilde eller EHF). Restoq leser varelinjer og priser, og finner leverandøren – eller foreslår å opprette den.' : 'Automatisk lesing av fakturaer er ikke satt opp (ANTHROPIC_API_KEY). Bruk varelista, eller legg inn varer manuelt.'}</div>
        ${S.features?.readInvoice ? `<div class="row"><label class="btn ${WZ.invoices.length ? '' : 'primary'}" style="cursor:pointer">📎 Velg fakturaer<input type="file" id="wzInv" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.xml" multiple class="hide"></label></div>` : ''}
        ${WZ.invoices.length ? `<div class="small muted">${WZ.invoices.length} ${WZ.invoices.length === 1 ? 'faktura' : 'fakturaer'} lastet opp – se oversikten under.</div>` : ''}
      </div></div>`;
    if (s){
      const head = s.sheets[s.idx].rows[s.headRow] || []; const data = s.sheets[s.idx].rows.slice(s.headRow + 1);
      const fieldOf = i => Object.keys(WZ.map).find(f => WZ.map[f] === i) || '';
      const ex = i => [...new Set(data.map(r => String(r[i] ?? '').trim()).filter(Boolean))].slice(0, 3);
      const SR = wzSheetRows(); const m = WZ.map;
      const warn = [];
      if (m.name == null) warn.push('Velg hvilken kolonne som har <b>varenavnet</b>.');
      if (m.qty != null && /sum|summer|totalt|total|kjøpt|levert|fakturert/i.test(head[m.qty] || '')) warn.push(`Kolonnen «<span translate="no">${esc(head[m.qty])}</span>» ser ut som kjøpt mengde, ikke det som står på lager nå. Velg i så fall «Kjøpt antall i perioden».`);
      if (m.bought != null && !(WZ.weeks > 0) && m.manual == null) warn.push('Skriv inn hvor mange uker lista gjelder, så Restoq kan regne ut forbruk per uke.');
      h += `<div class="card grid" style="gap:12px"><div><h3>Hva inneholder kolonnene i lista?</h3>
        <div class="small muted">Restoq har gjettet ut fra overskriftene. Se på eksemplene og rett der det er feil. Bare <b>varenavn</b> må være med – resten er valgfritt.</div></div>
        <ul class="wtips small" style="margin:0">
          <li><b>Antall på lager nå</b> blir første varetelling. Er lista en innkjøpsoversikt (f.eks. «Totalt antall» for en periode), velg heller <b>Kjøpt antall i perioden</b> – da regner Restoq ut forbruk per uke.</li>
          <li><b>Priser</b> hentes fra leverandørfakturaene, ikke fra lista. Kolonner med pris eller beløp lar du stå på <b>Ikke bruk</b> – last opp fakturaene til høyre i stedet.</li>
          <li>Kolonner du ikke trenger, lar du stå på <b>Ikke bruk</b>.</li></ul>
        <div class="tblwrap"><table class="wzmaptbl"><thead><tr><th>Kolonne i fila</th><th>Eksempler fra fila</th><th>Hva er dette?</th></tr></thead><tbody>
        ${head.map((hd, i) => { const f = fieldOf(i); return `<tr class="${f ? '' : 'off'}"><td><b translate="no">${esc(hd || 'Kolonne ' + (i + 1))}</b></td><td class="small muted" translate="no">${ex(i).map(esc).join(' · ') || '–'}</td><td><select data-wzcol="${i}">${WZ_FIELDS.map(([k, l]) => `<option value="${k}" ${f === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${WZ_HELP[f] ? `<div class="isub">${WZ_HELP[f]}</div>` : !f && wzIsPriceHead(hd) ? '<div class="isub">Priser hentes fra fakturaene.</div>' : ''}</td></tr>`; }).join('')}
        </tbody></table></div>
        ${m.bought != null && m.manual == null ? `<label class="f" style="max-width:340px">Hvor mange uker gjelder lista?<input type="text" inputmode="numeric" id="wzWeeks" value="${WZ.weeks > 0 ? WZ.weeks : ''}" placeholder="f.eks. 13 for et kvartal"><span class="small" style="font-weight:400">${WZ.weeksGuessed ? 'Foreslått ut fra datoer eller arknavn – rett om det er feil.' : 'Kjøpt antall deles på antall uker.'}</span></label>` : ''}
        ${m.sup == null ? `<label class="f" style="max-width:520px">Leverandør for alle varene i lista<select id="wzDefSup"><option value="">Uten leverandør – kobles senere</option>${realSupCodes(set).map(c => `<option value="${esc(c)}" translate="no" ${WZ.defSup === c ? 'selected' : ''}>${esc(c)} – ${esc(set.suppliers[c].name)}</option>`).join('')}</select><span class="small" style="font-weight:400">Lista har ingen leverandørkolonne. Velg leverandøren hvis alle varene kommer fra samme sted. Ellers legges varene inn uten leverandør, og du kobler dem til leverandør etterpå (under Varer, eller automatisk når fakturaene leses).</span></label>` : ''}
        ${warn.length ? `<div class="note warn small" style="margin:0"><div>${warn.join('<br>')}</div></div>` : ''}
        <div class="small"><b>${SR.length}</b> varer funnet${SR.some(r => r.qty != null) ? ` · ${SR.filter(r => r.qty != null).length} med antall på lager` : ''}${SR.some(r => r.manual != null) ? ` · ${SR.filter(r => r.manual != null).length} med forbruk per uke` : ''}</div>
      </div>`;
    }
    if (WZ.invoices.length){
      const dupN = WZ.invoices.filter(v => v.dup).length, errN = WZ.invoices.filter(v => v.err).length;
      const vis = WZ.invoices.map((v, i) => ({v, i})).filter(({v}) => !WZ.supF || v.supCode === WZ.supF);
      h += `<div class="card flush"><div class="row between" style="padding:14px 16px 6px"><div><h3>Opplastede fakturaer</h3><div class="small muted">${WZ.invoices.length} filer${dupN ? ` · ${dupN} duplikat${dupN > 1 ? 'er' : ''} (tas ikke med)` : ''}${errN ? ` · ${errN} kunne ikke leses` : ''}${WZ.supF ? ` · viser <span translate="no">${esc(wzSupName(WZ.supF))}</span>` : ''}</div></div><div class="row">${dupN ? `<button class="btn sm" id="wzDupDel">Fjern duplikater</button>` : ''}${errN ? `<button class="btn sm" id="wzErrDel">Fjern de som feilet</button>` : ''}</div></div>
        <div class="tblwrap" style="max-height:360px"><table class="wzinvtbl"><thead><tr><th>Fil</th><th>Leverandør</th><th>Fakturanr.</th><th>Dato</th><th class="n">Linjer</th><th class="n">Beløp</th><th></th></tr></thead><tbody>${vis.map(({v, i}) => `<tr class="${v.dup || v.err ? 'off' : ''}"><td><b translate="no" class="small">${esc(v.name)}</b>${v.dup ? ' <span class="pill p-bestill">duplikat</span>' : ''}${v.inv?.supplierName ? `<div class="isub">På fakturaen: <span translate="no">${esc(v.inv.supplierName)}</span>${v.inv.supplierOrgNo ? ' · ' + esc(fmtOrg(v.inv.supplierOrgNo)) : ''}</div>` : ''}</td>${v.busy ? `<td colspan="5" class="small"><span class="spin"></span> <span>${v.note ? esc(v.note) : 'Leser …'}</span></td>` : v.err ? `<td colspan="5" class="small" style="color:var(--red)">${esc(v.err)}</td>` : `<td><select data-wzsup="${i}" style="min-width:200px">${!matchSupplier(set, v.inv) && v.inv.supplierName ? `<option value="__new" ${v.supCode === '__new' ? 'selected' : ''}>+ Opprett ny: ${esc(v.inv.supplierName)}</option>` : ''}${Object.keys(set.suppliers).map(c => `<option value="${esc(c)}" translate="no" ${v.supCode === c ? 'selected' : ''}>${esc(c)} – ${esc(set.suppliers[c].name)}</option>`).join('')}${WZ.newSups.map(n => `<option value="${esc(n.code)}" translate="no" ${v.supCode === n.code ? 'selected' : ''}>${esc(n.code)} – ${esc(n.sup.name)} (ny)</option>`).join('')}</select></td><td class="small" translate="no">${esc(v.inv.invoiceNo || '–')}</td><td class="small">${v.inv.invoiceDate ? fmtDL(v.inv.invoiceDate) : '–'}</td><td class="n">${v.inv.lines.length}</td><td class="n small">${v.inv.amount != null ? kr(v.inv.amount) : v.inv.amountExVat != null ? kr(v.inv.amountExVat) : '–'}</td>`}<td class="n">${v.busy ? '' : `<button class="btn sm danger" data-wzdel="${i}" title="Fjern fakturaen fra veiviseren">Fjern</button>`}</td></tr>`).join('')}</tbody></table></div></div>`;
    }
    h += `<div class="card grid" style="gap:10px"><div class="row between"><div><h3>Kategorier for innkjøp</h3></div><button class="btn sm" id="wzCats">Tilpass kategorier</button></div><div class="small muted">Varene sorteres i hovedkategorier og underkategorier, og Restoq foreslår kategori for hver vare i tabellen under. Underkategorien setter også lagertype. Tilpass gjerne før du går videre:</div>
      <div class="catchips">${CATS().map(g => `<div><b>${esc(g.name)}</b>${g.stocked === false ? ' <span class="pill p-behov">telles ikke</span>' : ''}<div class="small muted">${g.subs.map(s => esc(s.name)).join(' · ')}</div></div>`).join('')}</div></div>`;
    wzBuildRows();
    const R = WZ.rows; const nOn = R.filter(r => r.on).length;
    const RV = WZ.supF ? R.filter(r => r.sup === WZ.supF) : R;
    if (R.length){
      const sups = [...new Set(R.map(r => r.sup))].sort((a, b) => wzSupName(a).localeCompare(wzSupName(b), 'nb'));
      h += `<div class="card flush"><div class="row between" style="padding:14px 16px 6px"><div><h3>Velg varer som skal legges inn</h3><div class="small muted">${R.length} linjer · ${nOn} valgt · ${R.filter(r => r.ex).length} finnes allerede (ikke valgt). Gebyrer og frakt vises for seg under.${R.some(r => r.on && !r.ex && !r.price) ? ` <b>${R.filter(r => r.on && !r.ex && !r.price).length} valgte varer har ingen pris ennå</b> – prisen legges inn fra leverandørfakturaene (last dem opp over, eller under Faktura senere).` : ''}</div></div><div class="row"><button class="btn sm primary" data-wzadd>+ Legg til artikkel</button><button class="btn sm" id="wzAll">Velg alle nye</button><button class="btn sm" id="wzNone">Fjern alle</button></div></div>
        ${sups.length > 1 ? `<div class="chips" style="padding:4px 16px 10px"><button class="chip ${!WZ.supF ? 'on' : ''}" data-wzsf="">Alle leverandører (${R.length})</button>${sups.map(c => `<button class="chip ${WZ.supF === c ? 'on' : ''}" data-wzsf="${esc(c)}"><span translate="no">${esc(c ? wzSupName(c) : 'Uten leverandør')}</span> (${R.filter(r => r.sup === c).length}${R.some(r => r.sup === c && r.on) ? ` · ${R.filter(r => r.sup === c && r.on).length} valgt` : ''})</button>`).join('')}</div>` : ''}
        <div class="tblwrap" style="max-height:480px"><table class="rvtbl"><thead><tr><th></th><th>Kilde</th><th>Lev.</th><th>Varenr</th><th>Navn</th><th>Enhet</th><th class="n">Pris</th><th>Lager</th><th>Kategori</th><th class="n">Antall</th></tr></thead><tbody>${RV.map(r => `<tr data-wzr="${r.id}" class="${r.on ? '' : 'off'}"><td><input type="checkbox" class="wz-on" ${r.on ? 'checked' : ''} ${r.sup ? '' : 'disabled'} style="width:20px;height:20px"></td><td class="small">${r.src === 'liste' ? 'Liste' : r.src === 'begge' ? 'Liste + faktura' : r.src === 'manuell' ? 'Lagt til' : 'Faktura'}</td><td class="small" translate="no">${esc(r.sup || '–')}${WZ.newSups.some(n => n.code === r.sup) ? ' <span class="pill p-tell">ny</span>' : ''}</td><td><input class="wz-no" value="${esc(r.no)}" placeholder="RE-…" title="Uten varenummer fra leverandøren får varen et eget Restoq-nummer (RE-000001 …)" style="width:86px"></td><td><input class="wz-name" value="${esc(r.name)}" style="min-width:190px">${r.ex ? `<div class="isub">${r.link ? '<span class="pill p-tell">kobles til leverandør</span> ' : ''}Finnes: <span translate="no">${esc(r.ex.name)}</span>${r.price && Math.abs(r.price - r.ex.price) > Math.max(0.01, r.ex.price * 0.005) ? ` · pris ${kr(r.ex.price)} → <b>${kr(r.price)}</b>` : ''}</div>` : ''}</td><td><input class="wz-unit" value="${esc(r.unit)}" style="width:56px"></td><td class="n small">${r.price ? `<span title="Fra faktura ${esc(r.srcName || '')}">${kr2(r.price)}</span>` : '<span class="muted" title="Pris legges inn fra leverandørfakturaen">fra faktura</span>'}</td><td><select class="wz-stor sug">${storOptions(r.stor)}</select></td><td><select class="wz-cat sug">${catOptions(r.group, r.cat)}</select></td><td class="n">${r.qty != null ? q(r.qty) : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    }
    if ((WZ.charges || []).length){
      const CH = WZ.charges.filter(c => !WZ.supF || c.sup === WZ.supF);
      h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Gebyrer og frakt</h3><div class="small muted">Linjer fra fakturaene som frakt, gebyrer, pant og avgifter. De legges på leverandøren (vises under Leverandører) og føres ikke på lager eller i bestand.</div></div>
        <div class="tblwrap"><table class="wzinvtbl"><thead><tr><th></th><th>Leverandør</th><th>Type</th><th>Beskrivelse</th><th class="n">Beløp</th><th>Faktura</th></tr></thead><tbody>${CH.map(c => { const e = WZ_CHG[c.k] || {}; const on = e.on ?? true; return `<tr data-wzch="${esc(c.k)}" class="${on ? '' : 'off'}"><td><input type="checkbox" class="wzch-on" ${on ? 'checked' : ''} style="width:20px;height:20px"></td><td class="small" translate="no">${esc(c.sup ? wzSupName(c.sup) : '–')}</td><td><select class="wzch-kind">${CHARGE_KINDS.map(k => `<option value="${k}" ${(e.kind || c.kind) === k ? 'selected' : ''}>${k}</option>`).join('')}</select></td><td translate="no">${esc(c.name)}</td><td class="n">${c.amount != null ? kr2(c.amount) : '–'}</td><td class="small" translate="no">${esc(c.src || '')}</td></tr>`; }).join('')}</tbody></table></div></div>`;
    }
    if (!R.length) h += `<div class="card row between"><div><h3>Artikler</h3><div class="small muted">Ingen artikler ennå. Last opp en vareliste eller fakturaer over, eller legg til artikler én og én.</div></div><button class="btn primary" data-wzadd>+ Legg til artikkel</button></div>`;
    if (R.length){
      const on = R.filter(r => r.on && !r.ex);
      const chk = [
        [on.length > 0, on.length ? `${on.length} nye varer er valgt` : 'Ingen nye varer er valgt – huk av varene som skal legges inn', true],
        [!R.some(r => !r.sup && !r.ex), `${R.filter(r => !r.sup && !r.ex).length} linjer mangler leverandør og kan ikke velges – velg leverandør for fila eller fakturaen over`, !R.some(r => !r.sup && !r.ex)],
        [!on.some(r => !r.cat), `${on.filter(r => !r.cat).length} valgte varer mangler kategori (lys oransje) – velg kategori, eller rett det senere under Varer`, !on.some(r => !r.cat)],
        [!on.some(r => !r.price), `${on.filter(r => !r.price).length} valgte varer har ingen pris ennå – prisen kommer fra fakturaene, så det kan rettes senere`, !on.some(r => !r.price)],
      ].filter(([ok], i) => i === 0 || !ok);
      h += `<div class="card grid wzready" style="gap:6px"><h3>Klar for neste steg?</h3>${chk.map(([ok, txt]) => `<div class="small ${ok ? 'ok' : 'warn'}"><span class="ck">${ok ? '✓' : '!'}</span> <span>${txt}</span></div>`).join('')}${chk.every(([ok]) => ok) ? '<div class="small muted">Alt ser bra ut.</div>' : '<div class="small muted">Punkter med ! stopper deg ikke, men gjør resultatet bedre.</div>'}</div>`;
    }
    h += `<div class="row between"><button class="btn" id="wzBack">Tilbake</button><div class="row"><span class="small muted">${R.length ? '' : 'Du kan også hoppe over og legge inn varer senere.'}</span><button class="btn primary lg" id="wzNext" ${WZ.invoices.some(v => v.busy) ? 'disabled' : ''}>${R.length ? 'Neste: beholdning' : 'Hopp over'}</button></div></div>`;
  }
  if (WZ.step === 3){
    const sel = WZ.rows.filter(r => r.on || r.ex); const withQty = WZ.rows.filter(r => (r.on || r.ex) && r.qty != null);
    const nNew = WZ.rows.filter(r => r.on && !r.ex).length, nUpd = WZ.rows.filter(r => r.on && r.ex).length;
    h += `<div class="card grid" style="gap:12px"><h3>3. Beholdning</h3>
      <div>${nNew} nye varer${nUpd ? ` og ${nUpd} varer med ny pris` : ''} legges inn${wzNewSupsUsed().length ? `, og ${wzNewSupsUsed().length} nye leverandører opprettes (<span translate="no">${esc(wzNewSupsUsed().map(n => n.sup.name).join(', '))}</span>)` : ''}.</div>
      ${withQty.length ? `<div class="grid" style="gap:8px">
        <label class="wzopt"><input type="radio" name="wzc" value="sheet" ${WZ.countMode === 'sheet' ? 'checked' : ''}><div><b>Bruk antallene fra lista som første varetelling</b><div class="small muted">${withQty.length} varer har antall. Varer uten antall regnes som ikke talt. Appen kan da regne ut beholdning og forslag med en gang.</div><label class="f" style="max-width:260px;margin-top:6px">Dato for varebeholdningen (må fylles inn)<input type="date" id="wzDate" value="${WZ.countDate || ''}" max="${C.today}" required></label><div class="small muted">Datoen lageret ble talt. Leverandørfakturaer og varemottak på eller før denne datoen er allerede med i antallene og regnes ikke inn i beholdningen – bare det som kommer etterpå.</div></div></label>
        <label class="wzopt"><input type="radio" name="wzc" value="none" ${WZ.countMode === 'none' ? 'checked' : ''}><div><b>Ikke legg inn beholdning nå</b><div class="small muted">Bare varene opprettes. Dere teller varelageret senere under Varetelling.</div></div></label></div>`
        : `<div class="note info small"><div>Ingen av varene har antall, så beholdningen legges ikke inn nå. Dere teller varelageret under Varetelling når varene er på plass.</div></div>`}
      ${WZ.invoices.some(v => v.inv && !v.dup) ? `<label class="row small" style="gap:8px"><input type="checkbox" id="wzReg" ${WZ.regInvoices ? 'checked' : ''} style="width:20px;height:20px"> Registrer også fakturaene under Faktura for kontroll og godkjenning (la stå av hvis de allerede er betalt og bokført)</label>` : ''}
    </div>
    <div class="row between"><button class="btn" id="wzBack">Tilbake</button><button class="btn primary lg" id="wzRun">Legg inn</button></div>`;
  }
  if (WZ.step === 4){
    const r = WZ.result || {};
    h += `<div class="card grid" style="gap:10px"><h3>✓ Ferdig</h3><ul class="wtips">${[r.sups ? `${r.sups} nye leverandører` : '', r.items ? `${r.items} nye varer` : '', r.prices ? `${r.prices} varer fikk ny pris` : '', r.changedEx ? `${r.changedEx} varer fikk endret lagertype eller kategori` : '', r.linked ? `${r.linked} varer uten leverandør er koblet til leverandør fra fakturaene` : '', getItems().some(i => isNoSup(i.sup)) ? `${getItems().filter(i => isNoSup(i.sup)).length} varer er lagt inn uten leverandør – koble dem under Varer → «Koble til leverandør»` : '', r.charges ? `${r.charges} linjer med gebyrer og frakt er lagt på leverandørene` : '', r.counted ? `Første telling er lagt inn med ${r.counted} varer` : 'Beholdning er ikke lagt inn', r.invs ? `${r.invs} fakturaer registrert for kontroll` : ''].filter(Boolean).map(x => `<li>${x}</li>`).join('')}</ul>
      <div class="row"><button class="btn" data-go="oversikt">Til oversikten</button></div></div>${setupChecklistHtml({title: 'Dette gjenstår før Restoq kan foreslå bestillinger'})}`;
  }
  if (WZ.step === 1 && !fresh && setupTasks().some(t => t.req && !t.done)) h += setupChecklistHtml({title: 'Oppstart'});
  $('#view').innerHTML = h;
  wzSave(); bindSetupChecklist($('#view'));
  document.querySelectorAll('#view [data-go]').forEach(b => b.onclick = () => { if (WZ.step === 4) wzReset(true); go(b.dataset.go); });
  document.querySelectorAll('#view [data-wzstep]').forEach(li => { const f = () => { if (WZ.step === 2) wzReadTable(); WZ.step = +li.dataset.wzstep; render(); $('#main').scrollTop = 0; }; li.onclick = f; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); f(); } }; });
  const rs = $('#wzRestart'); if (rs) rs.onclick = () => confirmBox('Starte på nytt?', 'Det du har lastet opp og valgt i veiviseren forkastes. Leverandører og varer som allerede er lagt inn, beholdes.', 'Start på nytt', () => { wzReset(true); render(); });
  const nx = $('#wzNext'); if (nx) nx.onclick = () => { if (WZ.step === 2) wzReadTable(); WZ.step++; render(); $('#main').scrollTop = 0; };
  const bk = $('#wzBack'); if (bk) bk.onclick = () => { if (WZ.step === 2) wzReadTable(); WZ.step--; render(); };
  const wt = $('#wzTtx'); if (wt) wt.onclick = () => { if (WZ.step === 2) wzReadTable(); wzTtxModal(); };
  const wtr = $('#wzTtxRetry'); if (wtr) wtr.onclick = () => { if (WZ.step === 2) wzReadTable(); wzReadTtx(WZ.invoices.filter(v => v.ttx && v.err && !v.inv && !isCreditStuck(v)).map(ttxDocOf).filter(Boolean)); };
  const wcr = $('#wzCredit'); if (wcr) wcr.onclick = () => { if (WZ.step === 2) wzReadTable(); const b = document.getElementById('creditbar'); if (b) b.remove(); creditRetry = null; wzRetryCredit(); };
  if (WZ.step === 1){
    $('#wzSupNew').onclick = () => supplierEditModal(null, {}, () => render());
    const f1 = $('#wzInv1'); if (f1) f1.onchange = e => wzReadInvoices([...e.target.files].slice(0, 20));
    const adopt = (oldCode, newCode) => { WZ.newSups = WZ.newSups.filter(n => n.code !== oldCode); WZ.invoices.forEach(v => { if (v.supCode === oldCode) v.supCode = newCode; }); };
    document.querySelectorAll('[data-wzsupreview]').forEach(b => b.onclick = () => { const n = WZ.newSups.find(x => x.code === b.dataset.wzsupreview); supplierEditModal(null, n.sup, code => { adopt(n.code, code); render(); }); });
    const sa = $('#wzSupAll'); if (sa) sa.onclick = async () => { sa.disabled = true; const set = JSON.parse(JSON.stringify(SET())); const map = []; WZ.newSups.filter(n => !n.fromSheet).forEach(n => { let c = n.code; while (set.suppliers[c]) c = c.slice(0,3) + Math.floor(Math.random()*9+1); set.suppliers[c] = n.sup; map.push([n.code, c]); }); await saveSettings(set); map.forEach(([o, c]) => adopt(o, c)); toast(`${map.length} leverandører er opprettet.`); render(); };
    document.querySelectorAll('[data-supedit]').forEach(b => b.onclick = () => supplierEditModal(b.dataset.supedit, null, () => render()));
  }
  if (WZ.step === 2){
    const wc = $('#wzCats'); if (wc) wc.onclick = () => { wzReadTable(); categoriesModal(() => render()); };
    const sf = $('#wzSheet'); if (sf) sf.onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const sheets = await readSheetFile(f); if (!sheets.length) throw new Error('Fant ingen rader i filen.'); const idx = Math.max(0, sheets.findIndex(s => s.name === 'Varer')); const g = wzGuess(sheets[idx].rows); WZ.sheet = {file: f.name, sheets, idx, headRow: g.headRow}; WZ.map = g.map; WZ.weeks = wzWeeksGuess(sheets[idx].rows, g.headRow, g.map, sheets[idx].name); WZ.weeksGuessed = !!WZ.weeks; if (g.map.name == null) toast('Fant ikke kolonnen for varenavn. Velg kolonnene under.'); } catch(err){ toast(err.message || 'Kunne ikke lese filen.'); } render(); };
    const sd = $('#wzSheetDel'); if (sd) sd.onclick = () => { WZ.sheet = null; WZ.map = {}; render(); };
    const si = $('#wzSheetIdx'); if (si) si.onchange = () => { WZ.sheet.idx = +si.value; const sh = WZ.sheet.sheets[WZ.sheet.idx]; const g = wzGuess(sh.rows); WZ.sheet.headRow = g.headRow; WZ.map = g.map; WZ.weeks = wzWeeksGuess(sh.rows, g.headRow, g.map, sh.name); WZ.weeksGuessed = !!WZ.weeks; render(); };
    const wk = $('#wzWeeks'); if (wk) wk.onchange = () => { wzReadTable(); WZ.weeks = num(wk.value) || null; WZ.weeksGuessed = false; render(); };
    document.querySelectorAll('[data-wzcol]').forEach(sel => sel.onchange = () => { const i = +sel.dataset.wzcol; Object.keys(WZ.map).forEach(k => { if (WZ.map[k] === i) delete WZ.map[k]; }); if (sel.value){ WZ.map[sel.value] = i; } wzReadTable(); render(); });
    const ds = $('#wzDefSup'); if (ds) ds.onchange = () => { wzReadTable(); WZ.defSup = ds.value; render(); };
    const fi = $('#wzInv'); if (fi) fi.onchange = e => { wzReadTable(); wzReadInvoices([...e.target.files].slice(0, 20)); };
    document.querySelectorAll('[data-wzsup]').forEach(sel => sel.onchange = () => { wzReadTable(); const v = WZ.invoices[+sel.dataset.wzsup]; if (sel.value === '__new'){ const n = WZ.newSups.find(n => normName(n.sup.name) === normName(v.inv.supplierName)); v.supCode = n ? n.code : ''; } else v.supCode = sel.value; render(); });
    document.querySelectorAll('tr[data-wzr] select, tr[data-wzr] input:not(.wz-on)').forEach(el => el.addEventListener('change', () => wzReadTable()));
    document.querySelectorAll('tr[data-wzr] .wz-on').forEach(cb => cb.onchange = () => { const r = WZ.rows[+cb.closest('tr').dataset.wzr]; r.on = cb.checked; cb.closest('tr').classList.toggle('off', !cb.checked); });
    document.querySelectorAll('[data-wzadd]').forEach(b => b.onclick = () => { wzReadTable(); wzAddItemModal(); });
    document.querySelectorAll('tr[data-wzch]').forEach(tr => { const k = tr.dataset.wzch; const upd = () => { WZ_CHG[k] = {on: tr.querySelector('.wzch-on').checked, kind: tr.querySelector('.wzch-kind').value}; tr.classList.toggle('off', !WZ_CHG[k].on); }; tr.querySelector('.wzch-on').onchange = upd; tr.querySelector('.wzch-kind').onchange = upd; });
    const inF = r => !WZ.supF || r.sup === WZ.supF;
    const all = $('#wzAll'); if (all) all.onclick = () => { wzReadTable(); WZ.rows.forEach(r => { if (inF(r) && !r.ex && !r.fee && r.sup) r.on = true; }); wzKeep(); render(); };
    const none = $('#wzNone'); if (none) none.onclick = () => { wzReadTable(); WZ.rows.forEach(r => { if (inF(r)) r.on = false; }); wzKeep(); render(); };
    document.querySelectorAll('[data-wzsf]').forEach(b => b.onclick = () => { wzReadTable(); WZ.supF = b.dataset.wzsf; render(); });
    document.querySelectorAll('[data-wzdel]').forEach(b => b.onclick = () => { wzReadTable(); wzDelInv([+b.dataset.wzdel]); });
    const dd = $('#wzDupDel'); if (dd) dd.onclick = () => { wzReadTable(); wzDelInv(WZ.invoices.map((v, i) => v.dup ? i : -1).filter(i => i >= 0)); };
    const ed = $('#wzErrDel'); if (ed) ed.onclick = () => { wzReadTable(); wzDelInv(WZ.invoices.map((v, i) => v.err ? i : -1).filter(i => i >= 0)); };
  }
  if (WZ.step === 3){
    document.querySelectorAll('input[name=wzc]').forEach(r => r.onchange = () => { WZ.countMode = r.value; });
    const dt = $('#wzDate'); if (dt) dt.onchange = () => { WZ.countDate = dt.value || ''; };
    const rg = $('#wzReg'); if (rg) rg.onchange = () => { WZ.regInvoices = rg.checked; };
    $('#wzRun').onclick = wzRun;
  }
}
// Rader i tabellen bygges på nytt ved hver visning; brukerens valg og rettelser huskes per nøkkel.

const wzKey = r => r.sup + '|' + (r.no ? normNo(r.no) : 'N:' + normName(r.name));
function wzReadTable(){
  document.querySelectorAll('tr[data-wzr]').forEach(tr => { const r = WZ.rows[+tr.dataset.wzr]; if (!r) return; const g = c => tr.querySelector(c).value.trim();
    const e = {on: tr.querySelector('.wz-on').checked, no: g('.wz-no'), name: g('.wz-name'), unit: g('.wz-unit'), stor: g('.wz-stor'), ...splitCat(tr.querySelector('.wz-cat').value)};
    WZ_EDITS[r.key0 || wzKey(r)] = e; Object.assign(r, e); });
}
function wzKeep(){ WZ.rows.forEach(r => { WZ_EDITS[r.key0 || wzKey(r)] = {...(WZ_EDITS[r.key0 || wzKey(r)] || {}), on: r.on}; }); }
const _wzBuild = wzBuildRows;
wzBuildRows = function(){ _wzBuild(); WZ.rows.forEach(r => { r.key0 = wzKey(r); const e = WZ_EDITS[r.key0]; if (e) Object.assign(r, e); if (!r.sup) r.on = false; }); };
const wzNewSupsUsed = () => WZ.newSups.filter(n => WZ.invoices.some(v => v.supCode === n.code) || WZ.rows.some(r => r.on && r.sup === n.code));
async function wzRun(){
  const b = $('#wzRun');
  if (WZ.countMode === 'sheet' && WZ.rows.some(r => (r.on || r.ex) && r.qty != null)){
    const d = WZ.countDate || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)){ toast('Fyll inn datoen for varebeholdningen først.'); const el = $('#wzDate'); if (el){ el.focus(); el.scrollIntoView({block: 'center'}); } return; }
    if (d > C.today){ toast('Datoen for varebeholdningen kan ikke være fram i tid.'); return; }
  }
  b.disabled = true; b.textContent = 'Legger inn …';
  try {
    const set = JSON.parse(JSON.stringify(SET())); let sups = 0;
    const used = new Set([...WZ.invoices.map(v => v.supCode), ...WZ.rows.filter(r => r.on).map(r => r.sup)]);
    WZ.newSups.forEach(n => { if (used.has(n.code) && !set.suppliers[n.code]){ set.suppliers[n.code] = n.sup; sups++; } });
    const needNoSup = WZ.rows.some(r => r.on && !r.ex && isNoSup(r.sup)) && !set.suppliers[NO_SUP];
    if (needNoSup) ensureNoSup(set);
    if (sups || needNoSup) await saveSettings(set);
    const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {};
    let items = 0, prices = 0, changedEx = 0, linked = 0; const idFor = {}; const nextRe = reNoSeq(cfg);
    WZ.rows.forEach(r => {
      if (r.ex){ const ed = WZ_EDITS[r.key0 || wzKey(r)]; if (ed){ const o = cfg.ov[r.ex.id] || {}; const upd = {}; if (STORES.includes(ed.stor) && ed.stor !== r.ex.stor) upd.stor = ed.stor; if (ed.cat && (ed.cat !== catOf(r.ex).cat || ed.group !== catOf(r.ex).group)){ upd.group = ed.group; upd.cat = ed.cat; } if (Object.keys(upd).length){ cfg.ov[r.ex.id] = {...o, ...(o.id ? {} : {...r.ex}), ...upd}; changedEx++; } }
        if (r.on && r.link && r.sup && !isNoSup(r.sup)){ const o = cfg.ov[r.ex.id] || {...r.ex}; cfg.ov[r.ex.id] = {...o, sup: r.sup, ...(r.no && /^RE-/i.test(o.no || r.ex.no || '') ? {no: r.no} : {}), ...(!(o.price ?? r.ex.price) && r.price ? {price: Math.round(r.price*100)/100} : {})}; linked++; }
        idFor[r.id] = r.ex.id; if (r.on && r.price && Math.abs(r.price - r.ex.price) > Math.max(0.01, r.ex.price * 0.005)){ const o = cfg.ov[r.ex.id] || {}; cfg.ov[r.ex.id] = {...o, price: Math.round(r.price*100)/100, priceHist: [...(o.priceHist || [{d:'', p:r.ex.price}]), {d: r.srcDate || C.today, p: Math.round(r.price*100)/100, inv: r.srcName || ''}].slice(-12)}; prices++; } return; }
      if (!r.on || !r.sup || !r.name) return;
      const no = itemNoFor(r.sup, r.no, r.name, cfg, nextRe);
      const id = itemIdFor(r.sup, no, cfg);
      const prev = cfg.ov[id] || {};
      cfg.ov[id] = {...prev, id, custom:true, removed:false, sup:r.sup, no, name:r.name, unit:r.unit || 'stk', price: Math.round((r.price || 0)*100)/100, stor:r.stor, group: r.group || '', cat:r.cat || '', area: prev.area || 'Kjøkken', pack: r.pack || 1, shelf: r.shelf ?? null, manual: r.manual ?? prev.manual ?? null, active: catStocked(r.group), h100:0, b13:0, b6:0, ndel:0, last: r.srcDate || null, gtin: r.gtin || '', source: r.src === 'liste' ? 'import' : 'faktura', priceHist: r.price ? [{d: r.srcDate || C.today, p: Math.round(r.price*100)/100, inv: r.srcName || ''}] : []};
      idFor[r.id] = id; items++;
    });
    if (items || prices || changedEx || linked) await saveItemCfg(cfg);
    let counted = 0;
    if (WZ.countMode === 'sheet'){
      const lines = {}; WZ.rows.forEach(r => { const id = idFor[r.id]; if (id && r.qty != null && (r.on || r.ex)){ lines[id] = {q: r.qty, ...(r.exp ? {exp: r.exp} : {})}; counted++; } });
      if (counted) await store.put('counts', uid(), {date: WZ.countDate, status:'fullført', lines, sales:null, ts:Date.now(), doneTs:Date.now(), source:'kom-i-gang'});
    }
    let invs = 0;
    if (WZ.regInvoices) for (const v of WZ.invoices.filter(v => v.inv && !v.dup && v.supCode && SET().suppliers[v.supCode])){
      try { await api('POST', '/api/invoices', {supplier:v.supCode, invoiceNo:v.inv.invoiceNo, kid:v.inv.kid, invoiceDate:v.inv.invoiceDate || C.today, dueDate:v.inv.dueDate || null, orderId:null, amountExVat:v.inv.amountExVat, vat:v.inv.vat, amount:v.inv.amount, fileId:v.fileId, lines:v.inv.lines.map(l => ({itemNo:l.itemNo, description:l.description, qty:l.qty ?? 0, unitPrice:l.unitPrice, total:l.lineTotal ?? undefined, vat:l.vatRate ?? undefined}))}); invs++; } catch(e){ toast(`${v.name}: ${e.message || 'kunne ikke registreres'}`); }
    }
    const s2 = JSON.parse(JSON.stringify(SET())); s2.onboarded = C.today;
    // gebyrer og frakt legges på leverandørene
    let charges = 0; const bySup = {};
    (WZ.charges || []).forEach(c => { const e = WZ_CHG[c.k] || {}; if ((e.on ?? true) && c.sup && s2.suppliers[c.sup]){ (bySup[c.sup] = bySup[c.sup] || []).push({...c, kind: e.kind || c.kind}); charges++; } });
    Object.keys(bySup).forEach(code => mergeCharges(s2.suppliers[code], bySup[code]));
    await saveSettings(s2);
    if (MODE_API) await apiLoad(true);
    WZ.result = {sups, items, prices, counted, invs, charges, changedEx, linked}; WZ.step = 4; WZ_EDITS = {}; render();
  } catch(e){ b.disabled = false; b.textContent = 'Legg inn'; toast(e.message || 'Noe gikk galt.'); }
}

/** Kolonnene i tilgangstabellen. P/L og Bookings vises bare når modulen er slått på for kunden. */
const permCols = () => [
  ['rse', 'Se', 'Restoq'], ['rreg', 'Registrere', 'Restoq'],
  ...(BOOT && BOOT.plModule ? [['pl', 'Se', 'Økonomi']] : []),
  ...(BOOT && BOOT.staffModule ? [['st', 'Vaktplan', 'Personal']] : []),
  ...(BOOT && BOOT.hrModule ? [['hk', 'Kontroll', 'Personal'], ['ha', 'Ansatte', 'Personal'], ['hc', 'Kontrakt', 'Personal']] : []),
  ...(BOOT && BOOT.easytableModule ? [['bk', 'Se', 'Bookings']] : []),
  ['adm', '', 'Admin'],
];
/** Avkrysninger → tilganger (Registrere gir også Se; Admin gir alt) */
const permsFromBoxes = get => ({restoq: get('rreg') ? 'write' : get('rse') ? 'read' : 'none', pl: !!get('pl'), staff: !!get('st'), hrCheck: !!get('hk'), hrEmployees: !!get('ha'), hrContract: !!get('hc'), bookings: !!get('bk'), admin: !!get('adm')});
const PERM_KEY = {pl: 'pl', st: 'staff', hk: 'hrCheck', ha: 'hrEmployees', hc: 'hrContract', bk: 'bookings', adm: 'admin'};
const boxOn = (p, k) => k === 'rse' ? p.restoq !== 'none' : k === 'rreg' ? p.restoq === 'write' : !!p[PERM_KEY[k]];
/** Første kolonne i hver gruppe får en skillelinje til venstre */
const pmGs = c => { const cols = permCols(); const i = cols.findIndex(x => x[0] === c[0]); return i === 0 || cols[i - 1][2] !== c[2]; };
function permHead(){
  const cols = permCols(); const groups = [];
  cols.forEach(c => { const g = groups[groups.length - 1]; if (g && g.name === c[2]) g.n++; else groups.push({name: c[2], n: 1}); });
  return `<tr><th rowspan="2" class="pm-user">Bruker</th>${groups.map(g => `<th colspan="${g.n}" class="pm-group pm-gs">${esc(g.name)}</th>`).join('')}<th rowspan="2" class="pm-act"></th></tr>
    <tr>${cols.map(c => `<th class="pm-c${pmGs(c) ? ' pm-gs' : ''}">${esc(c[1])}</th>`).join('')}</tr>`;
}
async function loadUsers(){
  const box = $('#usersList'); if (!box) return;
  try {
    const j = await api('GET', '/api/users');
    box.className = '';
    const cols = permCols();
    const nAdm = cols.length - 1;
    box.innerHTML = `<details class="pm-help"><summary class="small">Hva betyr kolonnene?</summary><div class="small muted">
        <b>Restoq</b>: <b>Se</b> = lese, <b>Registrere</b> = bestille, ta imot varer, telle og avskrive.${BOOT && BOOT.plModule ? ' <b>Økonomi</b>: resultat og budsjett.' : ''}${BOOT && (BOOT.staffModule || BOOT.hrModule) ? ' <b>Personal</b>:' : ''}${BOOT && BOOT.staffModule ? ' <b>Vaktplan</b> = vakter og timer fra Planday.' : ''}${BOOT && BOOT.hrModule ? ' <b>Kontroll</b> = brudd og frister etter arbeidsmiljøloven. <b>Ansatte</b> = registeret med lønn og sykefravær. <b>Kontrakt</b> = kontraktsautomaten (viser også lønn og opplysninger om de ansatte).' : ''}
        <b>Admin</b> har alt og er den eneste som endrer brukere, oppsett og beholdning manuelt. Det må alltid være minst én administrator. Endringer gjelder med en gang.</div></details>
      <div class="tblwrap pm-wrap"><table class="permtbl"><thead>${permHead()}</thead><tbody>${j.users.map(u => `<tr data-urow="${u.id}">
        <td class="pm-user"><div class="iname" translate="no">${esc(u.name || '–')}${u.me ? ' <span class="small muted">(deg)</span>' : ''}</div><div class="isub"><span translate="no">${esc(u.email)}</span></div><div class="isub">${u.must_change_password ? '<span class="pill p-tell">invitert</span> ' : ''}${u.totp ? '<span class="pill p-behov" title="Tofaktorinnlogging er slått på">tofaktor</span> ' : ((u.role === 'owner' || (u.perms && (u.perms.hrCheck || u.perms.hrEmployees || u.perms.hrContract))) ? '<span class="pill p-tell" title="Må sette opp tofaktor for å åpne Personal">mangler tofaktor</span> ' : '')}${u.last_login_at ? `<span>Sist inne</span> ${fmtDL(String(u.last_login_at).slice(0, 10))}` : (u.must_change_password ? '' : '<span>Ikke logget inn</span>')}</div></td>
        ${u.perms.admin
          ? `<td class="pm-all pm-gs" colspan="${nAdm}"><span class="small muted">Har tilgang til alt</span>${cols.filter(c => c[0] !== 'adm').map(c => `<input type="checkbox" data-pk="${c[0]}" checked hidden>`).join('')}</td>`
          : cols.filter(c => c[0] !== 'adm').map(c => `<td class="pm-c${pmGs(c) ? ' pm-gs' : ''}"><input type="checkbox" data-pk="${c[0]}" ${boxOn(u.perms, c[0]) ? 'checked' : ''} aria-label="${esc(c[2] + (c[1] ? ' ' + c[1] : ''))}"></td>`).join('')}
        <td class="pm-c pm-gs"><input type="checkbox" data-pk="adm" ${u.perms.admin ? 'checked' : ''} ${u.me ? 'disabled title="Du kan ikke fjerne din egen administratortilgang"' : ''} aria-label="Admin"></td>
        <td class="pm-act">${u.me ? '' : `<button class="btn sm" data-umore="${u.id}" data-uemail="${esc(u.email)}" data-uname="${esc(u.name || '')}" data-utotp="${u.totp ? 1 : ''}" aria-label="Flere valg">Mer ▾</button>`}</td></tr>`).join('')}</tbody></table></div>`;
    box.querySelectorAll('[data-urow]').forEach(row => row.querySelectorAll('[data-pk]').forEach(cb => cb.onchange = async () => {
      const k = cb.dataset.pk; const q = key => row.querySelector(`[data-pk="${key}"]`);
      if (k === 'rreg' && cb.checked && q('rse')) q('rse').checked = true;   // Registrere gir også Se
      if (k === 'rse' && !cb.checked && q('rreg')) q('rreg').checked = false; // uten Se, ingen Registrere
      const perms = permsFromBoxes(key => q(key) && q(key).checked);
      try {
        const r = await api('PATCH', '/api/users/' + row.dataset.urow, {perms});
        toast('Tilgangene er lagret.');
        if (k === 'adm') loadUsers();
        else row.querySelectorAll('[data-pk]').forEach(x => { x.checked = boxOn(r.perms, x.dataset.pk); });
      } catch(e){ toast(e.message || 'Kunne ikke lagre.'); loadUsers(); }
    }));
    // «Mer»: passord og fjerning samlet i ett vindu, så tabellen får plass
    box.querySelectorAll('[data-umore]').forEach(b => b.onclick = () => {
      const id = b.dataset.umore, email = b.dataset.uemail, name = b.dataset.uname, totp = !!b.dataset.utotp;
      modal(`<h3 translate="no">${esc(name || email)}</h3><div class="muted small" translate="no">${esc(email)}</div>
        <div class="grid" style="gap:8px;margin-top:8px">
          <button class="btn" id="umPw">Sett passord …</button><div class="small muted" style="margin-top:-4px">Du velger passordet og gir det til brukeren selv.</div>
          <button class="btn" id="umReset">Send nytt midlertidig passord på e-post …</button>
          ${totp ? '<button class="btn" id="umMfa">Nullstill tofaktor …</button><div class="small muted" style="margin-top:-4px">Hvis brukeren har mistet telefonen og reservekodene. Brukeren setter opp tofaktor på nytt.</div>' : ''}
          <button class="btn danger" id="umDel">Fjern brukeren …</button></div>
        <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn" data-close>Lukk</button></div>`, m => {
        m.querySelector('#umPw').onclick = () => { closeModal(); setPasswordModal(id, email); };
        m.querySelector('#umReset').onclick = () => { closeModal(); inviteUser({email, name}); };
        const mf = m.querySelector('#umMfa'); if (mf) mf.onclick = () => { closeModal(); withPassword(pw => api('DELETE', `/api/users/${id}/tofaktor`, {password: pw}), {}).then(() => { toast('Tofaktor er nullstilt. Brukeren setter det opp på nytt ved neste besøk i Personal.'); loadUsers(); }).catch(e => { if (e && e.message) toast(e.message); }); };
        m.querySelector('#umDel').onclick = () => { closeModal(); confirmBox('Fjerne brukeren?', 'Brukeren mister tilgangen med en gang.', 'Fjern', async () => { try { await api('DELETE', '/api/users/' + id); } catch(e){ toast(e.message || 'Kunne ikke fjerne.'); } loadUsers(); }); };
      });
    });
  } catch(e){ box.textContent = 'Kunne ikke hente brukerne.'; }
  const add = $('#uAdd'); if (add) add.onclick = () => inviteUser(null);
}
function setPasswordModal(id, email){
  modal(`<h3>Sett passord</h3>
    <div class="muted" translate="no">${esc(email)}</div>
    <div class="grid g2"><label class="f">Nytt passord<input type="password" id="spw1" autocomplete="new-password" minlength="10"></label><label class="f">Gjenta passord<input type="password" id="spw2" autocomplete="new-password" minlength="10"></label></div>
    <label class="row" style="gap:8px;align-items:center"><input type="checkbox" id="spwMust" checked style="width:auto"> <span>Brukeren må velge eget passord ved innlogging</span></label>
    <div class="small muted">Minst 10 tegn. Brukeren logges ut på alle enheter. Gi passordet til brukeren selv – det sendes ikke på e-post.</div><div id="spwRes"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary" id="spwOk">Sett passord</button></div>`, m => {
    m.querySelector('#spwOk').onclick = async () => {
      const b = m.querySelector('#spwOk'), res = m.querySelector('#spwRes');
      const p1 = m.querySelector('#spw1').value, p2 = m.querySelector('#spw2').value;
      if (p1.length < 10){ res.innerHTML = '<div class="note bad">Passordet må ha minst 10 tegn.</div>'; return; }
      if (p1 !== p2){ res.innerHTML = '<div class="note bad">Passordene er ikke like.</div>'; return; }
      b.disabled = true;
      try {
        const r = await api('POST', '/api/users/' + id + '/password', {password:p1, mustChange:m.querySelector('#spwMust').checked});
        res.innerHTML = r.mustChange ? '<div class="note good">Passordet er satt. Brukeren velger eget passord ved neste innlogging.</div>' : '<div class="note good">Passordet er satt.</div>';
        b.classList.add('hide'); loadUsers();
      } catch(e){ res.innerHTML = `<div class="note bad">${esc(e.message || 'Noe gikk galt.')}</div>`; b.disabled = false; }
    };
  });
}
function inviteUser(pre){
  const cols = permCols();
  const def = {restoq: 'write', pl: false, bookings: false, admin: false};
  modal(`<h3>${pre ? 'Nytt passord' : 'Legg til bruker'}</h3>
    <div class="grid g2"><label class="f">Navn<input type="text" id="iuName" value="${esc(pre?.name||'')}"></label><label class="f">E-post<input type="text" id="iuEmail" inputmode="email" value="${esc(pre?.email||'')}" ${pre?'readonly':''}></label></div>
    ${pre ? '<div class="small muted">Brukeren beholder tilgangene sine og får et nytt midlertidig passord.</div>' : `<div><div class="small" style="font-weight:600;margin-bottom:6px">Tilganger</div><div class="tblwrap"><table class="permtbl" id="iuPerms"><thead><tr>${(() => { const g = []; cols.forEach(c => { const x = g[g.length - 1]; if (x && x.name === c[2]) x.n++; else g.push({name: c[2], n: 1}); }); return g.map(x => `<th colspan="${x.n}" class="pm-group">${esc(x.name)}</th>`).join(''); })()}</tr><tr>${cols.map(c => `<th class="pm-c">${esc(c[1])}</th>`).join('')}</tr></thead><tbody><tr>${cols.map(c => `<td class="pm-c"><input type="checkbox" data-ik="${c[0]}" ${boxOn(def, c[0]) ? 'checked' : ''} aria-label="${esc(c[2] + (c[1] ? ' ' + c[1] : ''))}"></td>`).join('')}</tr></tbody></table></div></div>`}
    <div class="small muted">Brukeren får et midlertidig passord på e-post og velger eget ved første innlogging. Har de Google-konto på samme adresse, kan de også logge inn med Google.</div><div id="iuRes"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary" id="iuOk">${pre ? 'Lag nytt passord' : 'Legg til'}</button></div>`, m => {
    const q = k => m.querySelector(`[data-ik="${k}"]`);
    m.querySelectorAll('[data-ik]').forEach(cb => cb.onchange = () => {
      const k = cb.dataset.ik;
      if (k === 'rreg' && cb.checked && q('rse')) q('rse').checked = true;
      if (k === 'rse' && !cb.checked && q('rreg')) q('rreg').checked = false;
      if (k === 'adm') m.querySelectorAll('[data-ik]').forEach(x => { if (x.dataset.ik !== 'adm'){ if (cb.checked) x.checked = true; x.disabled = cb.checked; } });
    });
    m.querySelector('#iuOk').onclick = async () => {
      const b = m.querySelector('#iuOk'); b.disabled = true;
      try {
        const body = {email: m.querySelector('#iuEmail').value, name: m.querySelector('#iuName').value};
        if (!pre) body.perms = permsFromBoxes(k => q(k) && q(k).checked);
        const r = await api('POST', '/api/users', body);
        m.querySelector('#iuRes').innerHTML = r.emailed ? '<div class="note good">E-post med innlogging er sendt.</div>' : `<div class="note warn">E-post er ikke satt opp. Gi brukeren dette midlertidige passordet: <b class="num" style="font-size:18px">${esc(r.tempPassword)}</b></div>`;
        b.classList.add('hide'); loadUsers();
      } catch(e){ m.querySelector('#iuRes').innerHTML = `<div class="note bad">${esc(e.message || 'Noe gikk galt.')}</div>`; b.disabled = false; }
    };
  });
}
/* ================= FAKTURA ================= */
const INV_STATUS = {kontroll:['Til kontroll','p-tell'], avvik:['Avvik','p-bestill'], matchet:['Matchet','p-ok'], godkjent:['Godkjent','p-ok'], sendt:['Sendt til regnskap','p-behov'], betalt:['Til betaling','p-behov'], avvist:['Avvist','p-behov']};
const invPill = s => `<span class="pill ${(INV_STATUS[s]||['',''])[1]}">${esc((INV_STATUS[s]||[s])[0])}</span>`;
UI.fStatus = 'aktive';
/** Varekontroll: varemottak og kontroll av faktura mot pakkseddel og bestilling, som to faner på samme side. */
function vVarekontroll(){
  const tab = MODE_API ? (UI.kTab === 'faktura' ? 'faktura' : 'mottak') : 'mottak';
  if (tab === 'mottak') vMottak(); else vFaktura();
  const openO = S.orders.filter(o => o.status === 'bestilt').length;
  const nav = `<div class="kv-nav"><h2>Varemottak og kontroll</h2>${MODE_API ? `<div class="chips" role="tablist" aria-label="Varekontroll"><button class="chip ${tab==='mottak'?'on':''}" role="tab" aria-selected="${tab==='mottak'}" data-ktab="mottak">Varemottak${openO ? ` <span class="num muted">${openO}</span>` : ''}</button><button class="chip ${tab==='faktura'?'on':''}" role="tab" aria-selected="${tab==='faktura'}" data-ktab="faktura">Fakturaer og pakksedler${nInv() ? ` <span class="num muted">${nInv()}</span>` : ''}</button></div>` : ''}</div>`;
  // Flyten: 1) varene og pakkseddelen kontrolleres mot bestillingen ved levering, 2) fakturaen matches mot bestilling og mottak, og avvik vises.
  const flow = MODE_API ? `<div class="small muted kv-flow"><b>1.</b> <span>Varemottak: kontroller varene og pakkseddelen mot bestillingen når de kommer.</span> <b>2.</b> <span>Faktura: fakturaen matches mot bestilling og mottak, og avvik vises.</span></div>` : '';
  $('#view').insertAdjacentHTML('afterbegin', flow);
  $('#view').insertAdjacentHTML('afterbegin', nav);
  document.querySelectorAll('[data-ktab]').forEach(b => b.onclick = () => { UI.kTab = b.dataset.ktab; $('#main').scrollTop = 0; render(); });
}
/** Booking (Easytable): gjester per dag fra bookingsystemet. Bare dagstall – ingen gjesteopplysninger. */
// Bookinglisten for én dag hentes direkte fra Easytable (lagres ikke) – holdes her mens appen er åpen
const ETD = {};
async function loadEtDay(from, to, fresh){
  const k = from + ':' + to; const c = ETD[k];
  if (c && c.loading) return;
  ETD[k] = {...(c || {}), loading: true, err: null};
  try { const r = await api('GET', `/api/easytable/dag?fra=${from}&til=${to}` + (fresh ? '&ny=1' : '')); ETD[k] = {list: r.bookings || [], at: Date.now()}; }
  catch(e){ ETD[k] = {...(c || {}), loading: false, err: e.message || 'Kunne ikke hente bookingene.'}; }
  if (view === 'booking') render();
}
const etMin = t => { const m = /^(\d{2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
function etListHtml(list, multi, empty){
  if (!list.length) return `<div class="empty">${empty || 'Ingen bookinger denne dagen.'}</div>`;
  let lastD = '';
  const head = d => { const x = list.filter(b => b.date === d && !b.cancelled); return `<tr class="bk-day"><td colspan="6"><b>${cap(WDL[pd(d).getDay()])} ${fmtD(d)}</b> ${mdHtml(d)} <span class="muted small">${nf0.format(x.length)} bookinger, ${nf0.format(x.reduce((t, b) => t + b.persons, 0))} gjester</span></td></tr>`; };
  return `<table class="bk-list"><thead><tr><th>Tid</th><th>Gjest</th><th class="n">Pers.</th><th>Bord</th><th>Status</th><th>Notat</th></tr></thead><tbody>${list.map(b => `${multi && b.date !== lastD ? head(lastD = b.date) : ''}<tr class="${b.cancelled ? 'bk-cancel' : ''}${b.arrived ? ' bk-arrived' : ''}">
    <td class="nowrap"><b>${esc(b.time || '–')}</b><div class="small muted">–${esc(b.end || '')}</div></td>
    <td><b class="notranslate">${esc(b.walkin && !b.name ? 'Walk-in' : (b.name || '–'))}</b>${b.company ? `<div class="small muted notranslate">${esc(b.company)}</div>` : ''}<div class="bk-tags notranslate">${b.walkin && b.name ? '<span class="pill">Walk-in</span>' : ''}${b.web ? '<span class="pill">Nett</span>' : ''}${b.event ? `<span class="pill">${esc(b.event)}</span>` : ''}${(b.tags || []).map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div></td>
    <td class="n"><b>${b.persons}</b>${b.persons >= ((S.integrations.easytable || {}).largeParty || 8) ? ' <span class="pill p-snart">stort</span>' : ''}</td>
    <td class="notranslate">${esc((b.tables || []).join(', ') || '–')}${b.room ? `<div class="small muted">${esc(b.room)}</div>` : ''}</td>
    <td><span class="notranslate">${esc(b.status || '')}</span>${b.arrived ? '<div class="small" style="color:var(--green)">Ankommet</div>' : ''}</td>
    <td class="small notranslate">${[b.note, b.guestNote].filter(Boolean).map(esc).join('<br>') || '<span class="muted">–</span>'}</td></tr>`).join('')}</tbody></table>`;
}
function etBoardHtml(list){
  const live = list.filter(b => etMin(b.time) != null);
  if (!live.length) return '<div class="empty">Ingen bookinger denne dagen.</div>';
  const start = Math.max(0, Math.floor(Math.min(...live.map(b => etMin(b.time))) / 60) * 60);
  const stop = Math.min(26 * 60, Math.ceil(Math.max(...live.map(b => etMin(b.time) + (b.minutes || 120))) / 60) * 60);
  const span = Math.max(60, stop - start);
  const nat = (a, b) => a.localeCompare(b, 'nb', {numeric: true});
  const rows = new Map();
  for (const b of live){ const ts = (b.tables && b.tables.length) ? b.tables : ['Uten bord']; for (const t of ts){ if (!rows.has(t)) rows.set(t, []); rows.get(t).push(b); } }
  const names = [...rows.keys()].sort((a, b) => a === 'Uten bord' ? 1 : b === 'Uten bord' ? -1 : nat(a, b));
  const hours = []; for (let m = start; m < stop; m += 60) hours.push(m);
  const pct = m => ((m - start) / span * 100).toFixed(3) + '%';
  const nowM = (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })();
  const showNow = UI.bkDay === C.today && nowM >= start && nowM <= stop;
  return `<div class="bk-board"><div class="bk-row bk-head"><div class="bk-t"></div><div class="bk-lane">${hours.map(m => `<span class="bk-hr" style="left:${pct(m)}">${String(Math.floor(m / 60) % 24).padStart(2, '0')}</span>`).join('')}</div></div>
    ${names.map(t => `<div class="bk-row"><div class="bk-t notranslate">${esc(t)}</div><div class="bk-lane">${hours.map(m => `<span class="bk-grid" style="left:${pct(m)}"></span>`).join('')}${showNow ? `<span class="bk-now" style="left:${pct(nowM)}"></span>` : ''}${rows.get(t).map(b => { const s0 = etMin(b.time), len = b.minutes || 120; return `<div class="bk-blk notranslate${b.cancelled ? ' bk-cancel' : ''}${b.arrived ? ' bk-arrived' : ''}${b.walkin ? ' bk-walkin' : ''}" style="left:${pct(s0)};width:calc(${(len / span * 100).toFixed(3)}% - 2px)" title="${esc(`${b.time}–${b.end} · ${b.name || 'Walk-in'} · ${b.persons} pers.${b.note ? ' · ' + b.note : ''}`)}"><b>${esc(b.walkin && !b.name ? 'Walk-in' : (b.name || '–'))}</b><span>${b.persons}</span></div>`; }).join('')}</div></div>`).join('')}
  </div>`;
}
function vBooking(){
  const et = (S.integrations || {}).easytable || {};
  let h = `<div class="row between"><div><h2>Booking</h2><div class="muted">Bookinger fra Easytable, så dere ser travle dager og store selskaper i tide.</div></div>${et.connected ? `<button class="btn" id="etSync">Hent nå</button>` : ''}</div>`;
  if (!et.connected){
    h += `<div class="card grid" style="gap:10px"><h3 class="row" style="gap:8px">${dotHtml('off')}<span>Easytable er ikke koblet til</span></h3>
      <div class="small muted">${S.canManage ? 'Koble til under Innstillinger → Easytable. Du trenger place token og API-nøkkel fra Easytable (Settings → Integrations → API).' : 'Administratoren kobler til Easytable under Innstillinger.'}</div>
      ${S.canManage ? '<div><button class="btn primary" id="etGoSet">Koble til Easytable</button></div>' : ''}</div>`;
    $('#view').innerHTML = h;
    const gs = $('#etGoSet'); if (gs) gs.onclick = () => go('oppsett:integrasjoner');
    return;
  }
  // Har det gått mer enn en time siden siste henting, hentes dagstallene på nytt (én gang per økt)
  if (!UI.etAuto && (!et.lastSync || Date.now() - new Date(et.lastSync) > 60 * 6e4 || (et.days || []).some(d => d.noshow === undefined || d.cancelled === undefined))){ UI.etAuto = true; api('POST', '/api/easytable/sync', {}).then(r => { S.integrations.easytable = r; if (view === 'booking') render(); }).catch(() => {}); }
  const today = C.today; const days = (et.days || []).filter(d => d.d >= today);
  const sum = (arr, k) => arr.reduce((t, d) => t + (d[k] || 0), 0);
  const w1 = days.slice(0, 7), w2 = days.slice(7, 14);
  const big = days.filter(d => d.large > 0).slice(0, 6);
  const max = Math.max(1, ...days.slice(0, 14).map(d => d.guests));
  if (et.error) h += `<div class="note warn"><div><b>Siste henting feilet:</b> <span>${esc(et.error)}</span></div></div>`;
  // Nøkkeltall øverst
  // No-show: bookinger som ikke møtte (status «Ikke møtt» i Easytable), siste 14 dager til og med i dag
  const past = (et.days || []).filter(d => d.d <= today && d.d >= addDays(today, -14));
  const ns = sum(past, 'noshow'), nsG = sum(past, 'noshowGuests'), nsBase = sum(past, 'bookings') + ns;
  const nsPct = nsBase ? ns / nsBase * 100 : 0;
  const nsTile = `<div class="tile ${ns ? 'amber' : ''}"><span class="lbl">No-show</span>${qh('<span>Bookinger merket «Ikke møtt» i Easytable de siste 14 dagene, til og med i dag. Andelen regnes av alle bookinger som ikke ble avbestilt.</span>', '<span>Easytable</span>')}<span class="big">${nf0.format(ns)}</span><span class="small muted">${nf0.format(nsG)} <span>gjester</span> · ${nsPct.toLocaleString('nb-NO', {maximumFractionDigits: 1})} % <span>siste 14 dager</span></span></div>`;
  h += `<div class="grid g4">${nsTile}<div class="tile"><span class="lbl">Gjester neste 7 dager</span><span class="big">${nf0.format(sum(w1, 'guests'))}</span><span class="small muted">${nf0.format(sum(w1, 'bookings'))} bookinger</span></div>
    <div class="tile"><span class="lbl">Uka etter</span><span class="big">${nf0.format(sum(w2, 'guests'))}</span><span class="small muted">${nf0.format(sum(w2, 'bookings'))} bookinger</span></div>
    <div class="tile ${big.length ? 'amber' : ''}"><span class="lbl">Store selskaper (${et.largeParty || 8}+)</span><span class="big">${nf0.format(sum(days, 'large'))}</span><span class="small muted">neste 4 uker</span></div></div>`;

  // Rad 2: avbestillinger, walk-ins og nettbookinger (siste 14 dager) og belegg mot antall plasser (neste 7 dager)
  const pct = (a, b) => b ? (a / b * 100).toLocaleString('nb-NO', {maximumFractionDigits: 0}) + ' %' : '–';
  const cx = sum(past, 'cancelled'), cxG = sum(past, 'cancelledGuests'), cxBase = sum(past, 'bookings') + ns + cx;
  const wi = sum(past, 'walkin'), wiG = sum(past, 'walkinGuests'), pG = sum(past, 'guests');
  const pre = sum(past, 'bookings') - wi, web = sum(past, 'web');
  const sL = +et.seatsLunch || 0, sD = +et.seatsDinner || 0;
  const capL = sL * w1.length, capD = sD * w1.length;
  const bel = (g, cap) => cap ? g / cap * 100 : 0;
  const belD = bel(sum(w1, 'dinner'), capD), belL = bel(sum(w1, 'lunch'), capL);
  const belMain = sD ? belD : belL;
  const belCls = !sL && !sD ? '' : belMain >= 90 ? 'green' : belMain < 40 ? 'amber' : 'blue';
  const fmtP = v => v.toLocaleString('nb-NO', {maximumFractionDigits: 0}) + ' %';
  h += `<div class="grid g4">
    <div class="tile ${cxBase && cx / cxBase > 0.1 ? 'amber' : ''}"><span class="lbl">Avbestillinger</span>${qh('<span>Bookinger med status «Avbestilt» i Easytable for dager de siste 14 dagene, til og med i dag. No-show er ikke med. Andelen regnes av alle bookinger for de samme dagene, også avbestilte og no-show.</span>', '<span>Easytable</span>')}<span class="big">${nf0.format(cx)}</span><span class="small muted">${nf0.format(cxG)} <span>gjester</span> · ${pct(cx, cxBase)} <span>siste 14 dager</span></span></div>
    <div class="tile"><span class="lbl">Walk-ins</span>${qh('<span>Andelen av gjestene de siste 14 dagene som kom uten booking (registrert som walk-in i Easytable). Gir et bilde av hvor mange flere enn de bookede som kan komme.</span>', '<span>Easytable</span>')}<span class="big">${pct(wiG, pG)}</span><span class="small muted">${nf0.format(wiG)} <span>av</span> ${nf0.format(pG)} <span>gjester</span> · <span>siste 14 dager</span></span></div>
    <div class="tile"><span class="lbl">Nettbookinger</span>${qh('<span>Andelen av bookingene de siste 14 dagene (uten walk-ins) som gjesten selv la inn på nett. Resten er lagt inn av dere, for eksempel etter telefon eller e-post.</span>', '<span>Easytable</span>')}<span class="big">${pct(web, pre)}</span><span class="small muted">${nf0.format(web)} <span>av</span> ${nf0.format(pre)} <span>bookinger</span> · <span>siste 14 dager</span></span></div>
    <div class="tile ${belCls}" ${!sL && !sD && S.canManage ? 'id="etSeats2"' : ''}><span class="lbl">Belegg neste 7 dager</span>${qh('<span>Bookede gjester til lunsj (før kl. 15) og kveld de neste 7 dagene, delt på antall plasser per sitting × 7. Walk-ins kommer i tillegg. Antall plasser legges inn under Innstillinger → Easytable.</span>', '<span>Easytable og antall plasser</span>')}${!sL && !sD
      ? `<span class="big">–</span><span class="small muted">${S.canManage ? '<span>Trykk for å legge inn antall plasser</span>' : '<span>Administratoren legger inn antall plasser</span>'}</span>`
      : `<span class="big">${fmtP(belMain)}</span><span class="small muted">${sD ? `<span>Kveld</span> ${fmtP(belD)}${sL ? ` · <span>lunsj</span> ${fmtP(belL)}` : ''}` : '<span>Lunsj</span>'}</span>`}</div></div>`;
  if (big.length) h += `<div class="note info"><div><b>Store selskaper:</b> ${big.map(d => `<span>${fmtDL(d.d)}</span> (${d.large} × ${d.largest}${d.large > 1 ? '+' : ''} <span>pers.</span>)`).join(' · ')}</div></div>`;

  // Bookingene for valgt periode (dag, uke, måned eller intervall) slik de vises i Easytable
  const per = UI.bkPer || 'dag'; const day = UI.bkDay || (UI.bkDay = today);
  const mode = per === 'dag' ? (UI.bkMode || 'liste') : 'liste';
  const mStart = d => d.slice(0, 8) + '01';
  const mEnd = d => { const x = pd(mStart(d)); x.setMonth(x.getMonth() + 1); x.setDate(0); return iso(x); };
  if (!UI.bkFrom) { UI.bkFrom = today; UI.bkTo = addDays(today, 13); }
  const [from, to] = per === 'uke' ? [isoMon(day), addDays(isoMon(day), 6)] : per === 'mnd' ? [mStart(day), mEnd(day)] : per === 'int' ? [UI.bkFrom, UI.bkTo] : [day, day];
  const rangeOk = to >= from && (pd(to) - pd(from)) / 864e5 < 93;
  const key = from + ':' + to; const cd = ETD[key];
  if (rangeOk && (!cd || (!cd.list && !cd.loading && !cd.err) || (cd.at && Date.now() - cd.at > 5 * 6e4 && !cd.loading))) loadEtDay(from, to);
  const q = (UI.bkQ || '').trim().toLowerCase();
  const all = ((cd && cd.list) || []).filter(b => !q || `${b.name} ${b.company}`.toLowerCase().includes(q));
  const live = all.filter(b => !b.cancelled); const shown = UI.bkCancel ? all : live;
  const wkNo = d => { const x = pd(d); x.setDate(x.getDate() + 3 - (x.getDay() + 6) % 7); const y1 = new Date(x.getFullYear(), 0, 4); return 1 + Math.round(((x - y1) / 864e5 - 3 + (y1.getDay() + 6) % 7) / 7); };
  const monthName = d => new Intl.DateTimeFormat(CLOCK_LOC[UI_LANG()] || 'nb-NO', {month: 'long', year: 'numeric'}).format(pd(d));
  const label = per === 'uke' ? `<span>Uke ${wkNo(from)}</span> <span class="muted small">${fmtD(from)}–${fmtD(to)}</span>` : per === 'mnd' ? `<span class="notranslate">${esc(cap(monthName(day)))}</span>` : `${cap(WDL[pd(day).getDay()])} ${fmtD(day)} ${mdHtml(day)}`;
  const stepTxt = {dag: ['Forrige dag', 'Neste dag'], uke: ['Forrige uke', 'Neste uke'], mnd: ['Forrige måned', 'Neste måned']}[per];
  const noTable = per === 'dag' && !q ? live.filter(b => b.walkin && !(b.tables || []).length) : [];
  h += `<div class="card grid" style="gap:12px">
    <div class="row between" style="gap:10px;flex-wrap:wrap">
      <div class="chips" role="tablist" aria-label="Periode">${[['dag', 'Dag'], ['uke', 'Uke'], ['mnd', 'Måned'], ['int', 'Intervall']].map(([k, t]) => `<button class="chip ${per === k ? 'on' : ''}" role="tab" aria-selected="${per === k}" data-bkp="${k}">${t}</button>`).join('')}</div>
      <input type="search" id="bkQ" value="${esc(UI.bkQ || '')}" placeholder="Søk etter gjest …" aria-label="Søk etter gjest" style="max-width:260px">
    </div>
    <div class="row between" style="gap:10px;flex-wrap:wrap">
      ${per === 'int'
        ? `<div class="row" style="gap:6px;flex-wrap:wrap"><label class="row small" style="gap:6px">Fra <input type="date" id="bkFrom" value="${from}" style="width:auto"></label><label class="row small" style="gap:6px">Til <input type="date" id="bkTo" value="${to}" style="width:auto"></label></div>`
        : `<div class="row" style="gap:6px"><button class="btn" id="bkPrev" aria-label="${stepTxt[0]}">‹</button><h3 style="min-width:190px;text-align:center">${label}</h3><button class="btn" id="bkNext" aria-label="${stepTxt[1]}">›</button>${(per === 'dag' ? day !== today : !(from <= today && today <= to)) ? '<button class="btn" id="bkToday">I dag</button>' : ''}<input type="date" id="bkPick" value="${day}" aria-label="Velg dato" style="width:auto"></div>`}
      ${per === 'dag' ? `<div class="chips" role="tablist" aria-label="Visning"><button class="chip ${mode==='liste'?'on':''}" role="tab" aria-selected="${mode==='liste'}" data-bkm="liste">Liste</button><button class="chip ${mode==='bord'?'on':''}" role="tab" aria-selected="${mode==='bord'}" data-bkm="bord">Bordplan</button></div>` : ''}
    </div>
    ${!rangeOk ? '<div class="note warn"><div>Velg en periode på høyst 92 dager, der «til» er etter «fra».</div></div>' : ''}
    <div class="row between small" style="gap:10px;flex-wrap:wrap"><span><b>${cd && cd.list ? `${nf0.format(live.length)} bookinger, ${nf0.format(sum(live, 'persons'))} gjester` : (cd && cd.err || !rangeOk ? '' : 'Henter fra Easytable …')}</b>${cd && cd.list ? `<span class="muted"> · </span><span>lunsj ${nf0.format(sum(live.filter(b => (etMin(b.time) ?? 0) < 900), 'persons'))}</span><span class="muted"> · </span><span>kveld ${nf0.format(sum(live.filter(b => (etMin(b.time) ?? 0) >= 900), 'persons'))}</span>` : ''}${q && cd && cd.list ? `<span class="muted"> · </span><span>treff på «${esc(UI.bkQ.trim())}»</span>` : ''}${noTable.length ? `<span class="muted"> · </span><span>herav ${noTable.length} walk-ins uten bord (${sum(noTable, 'persons')} gjester)</span>` : ''}</span>
      ${all.length > live.length ? `<label class="row" style="gap:6px"><input type="checkbox" id="bkCancel" ${UI.bkCancel ? 'checked' : ''}> Vis avbestilte (${all.length - live.length})</label>` : ''}</div>
    ${cd && cd.err ? `<div class="note warn"><div>${esc(cd.err)}</div></div>` : ''}
    ${cd && cd.list ? `<div class="bk-wrap">${mode === 'bord' ? etBoardHtml(shown) : etListHtml(shown, per !== 'dag', q ? 'Ingen gjester med det navnet i perioden.' : (per === 'dag' ? '' : 'Ingen bookinger i perioden.'))}</div>` : ''}
    <div class="small muted">Navn og notater hentes direkte fra Easytable når du åpner perioden, og lagres ikke i Restoq. Telefon og e-post vises ikke.</div></div>`;

  h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Neste 14 dager</h3><div class="small muted">Trykk på en dag for å se bookingene.</div></div><table><thead><tr><th>Dag</th><th class="n">Gjester</th><th class="n">Lunsj</th><th class="n">Kveld</th><th class="n">Bookinger</th>${sL || sD ? '<th class="n">Belegg</th>' : ''}<th style="width:30%"></th></tr></thead><tbody>${days.slice(0, 14).map(d => `<tr class="click${d.d === today ? ' today' : ''}${d.d === day ? ' sel' : ''}" data-bkd="${d.d}" tabindex="0"><td>${fmtDL(d.d)}</td><td class="n"><b>${nf0.format(d.guests)}</b></td><td class="n">${nf0.format(d.lunch)}</td><td class="n">${nf0.format(d.dinner)}</td><td class="n">${nf0.format(d.bookings)}${d.large ? ` <span class="pill p-snart">${d.large} stort</span>` : ''}</td>${sL || sD ? `<td class="n">${[sL ? ['L', bel(d.lunch, sL)] : null, sD ? ['K', bel(d.dinner, sD)] : null].filter(Boolean).map(([k, v]) => `<span class="pill ${v >= 90 ? 'p-ok' : v >= 60 ? 'p-tell' : 'p-behov'}" title="${k === 'L' ? 'Lunsj' : 'Kveld'}">${k} ${fmtP(v)}</span>`).join(' ')}</td>` : ''}<td><div class="bar"><span style="width:${d.guests / max * 100}%;background:var(--blue)"></span></div></td></tr>`).join('')}</tbody></table></div>`;
  h += `<div class="small muted"><span>Hentes automatisk hver time</span>${et.lastSync ? `<span> · </span><span>sist ${new Date(et.lastSync).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}</span>` : ''}<span> · </span><span>Restoq lagrer bare antall gjester og bookinger per dag.</span></div>`;
  $('#view').innerHTML = h;
  const setDay = d => { UI.bkDay = d; render(); };
  const es2 = $('#etSeats2'); if (es2) es2.onclick = () => etSeatsForm();
  const step = n => per === 'uke' ? setDay(addDays(day, 7 * n)) : per === 'mnd' ? (() => { const x = pd(mStart(day)); x.setMonth(x.getMonth() + n); setDay(iso(x)); })() : setDay(addDays(day, n));
  const bp = $('#bkPrev'); if (bp) bp.onclick = () => step(-1);
  const bn = $('#bkNext'); if (bn) bn.onclick = () => step(1);
  const bt = $('#bkToday'); if (bt) bt.onclick = () => setDay(today);
  const pk = $('#bkPick'); if (pk) pk.onchange = e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDay(e.target.value); };
  const bf = $('#bkFrom'), bto = $('#bkTo');
  if (bf) bf.onchange = e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)){ UI.bkFrom = e.target.value; if (UI.bkTo < UI.bkFrom) UI.bkTo = UI.bkFrom; render(); } };
  if (bto) bto.onchange = e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)){ UI.bkTo = e.target.value; render(); } };
  document.querySelectorAll('[data-bkp]').forEach(b => b.onclick = () => { UI.bkPer = b.dataset.bkp; render(); });
  const sq = $('#bkQ'); if (sq) sq.oninput = () => { UI.bkQ = sq.value; render(); };
  document.querySelectorAll('[data-bkm]').forEach(b => b.onclick = () => { UI.bkMode = b.dataset.bkm; render(); });
  const cc = $('#bkCancel'); if (cc) cc.onchange = () => { UI.bkCancel = cc.checked; render(); };
  document.querySelectorAll('[data-bkd]').forEach(r => { r.onclick = () => { UI.bkPer = 'dag'; setDay(r.dataset.bkd); $('#view').scrollIntoView({behavior: 'smooth'}); }; r.onkeydown = e => { if (e.key === 'Enter') r.onclick(); }; });
  const sb = $('#etSync'); if (sb) sb.onclick = async () => { sb.disabled = true; try { const r = await api('POST', '/api/easytable/sync', {}); S.integrations.easytable = r; await loadEtDay(from, to, true); toast('Bookingene er hentet.'); render(); } catch(e){ toast(e.message || 'Kunne ikke hente.'); sb.disabled = false; } };
}
// ───────── Staff: vaktplanen fra Planday (hentes direkte når fanen åpnes, lagres ikke) ─────────
const STD = {};
async function loadStaff(from, to){
  const k = from + ':' + to; const c = STD[k];
  if (c && c.loading) return;
  STD[k] = {...(c || {}), loading: true, err: null};
  try { const r = await api('GET', `/api/planday/skift?fra=${from}&til=${to}`); STD[k] = {data: r, at: Date.now()}; }
  catch(e){ STD[k] = {...(c || {}), loading: false, err: e.message || 'Kunne ikke hente vaktplanen.'}; }
  if (view === 'staff' || view === 'oversikt' || view === 'dispo' || view === 'pl') render();
}
const hrs = m => { const h = m / 60; return (Math.round(h * 10) / 10).toLocaleString('nb-NO'); };
const stColor = x => x.color || 'var(--blue)';
const stName = x => x.employee || 'Ledig vakt';
/** Rader som i Planday: gruppert på ansattgruppe, én rad per ansatt; ledige vakter øverst */
function staffRows(shifts){
  const groups = new Map();
  for (const x of shifts){
    const g = x.employeeId ? (x.group || 'Uten gruppe') : 'Ledige vakter';
    if (!groups.has(g)) groups.set(g, new Map());
    const rows = groups.get(g); const key = x.employeeId ? 'e' + x.employeeId : 'open';
    if (!rows.has(key)) rows.set(key, {name: stName(x), list: []});
    rows.get(key).list.push(x);
  }
  const nat = (a, b) => a.localeCompare(b, 'nb', {numeric: true});
  return [...groups.entries()].sort((a, b) => a[0] === 'Ledige vakter' ? -1 : b[0] === 'Ledige vakter' ? 1 : a[0] === 'Uten gruppe' ? 1 : b[0] === 'Uten gruppe' ? -1 : nat(a[0], b[0]))
    .map(([g, rows]) => [g, [...rows.values()].sort((a, b) => nat(a.name, b.name))]);
}
/** Sum per dag: timer, planlagt og faktisk omsetning, effektivitet (omsetning per planlagte time) */
function staffSums(shifts, days, rev){
  return days.map(d => {
    const m = shifts.filter(x => x.date === d && x.employeeId).reduce((t, x) => t + x.minutes, 0);
    const r = (rev || {})[d] || {};
    const h = m / 60;
    return {d, m, plan: r.plan ?? null, actual: r.actual ?? null, effPlan: h && r.plan != null ? r.plan / h : null, effAct: h && r.actual != null ? r.actual / h : null};
  });
}
const krN = v => v == null ? '<span class="muted">–</span>' : kr(v);
function staffSumRows(sums, lead, tail){
  // Totalen for effektivitet bruker bare timene på dager som har omsetning
  const tot = sums.reduce((a, x) => ({m: a.m + x.m, plan: x.plan == null ? a.plan : (a.plan || 0) + x.plan, actual: x.actual == null ? a.actual : (a.actual || 0) + x.actual, mp: a.mp + (x.plan == null ? 0 : x.m), ma: a.ma + (x.actual == null ? 0 : x.m)}), {m: 0, plan: null, actual: null, mp: 0, ma: 0});
  const row = (lbl, f, t, cls) => `<tr class="st-sum${cls ? ' ' + cls : ''}">${lead ? `<td class="st-emp">${lbl}</td>` : ''}${sums.map(x => `<td class="n${x.d === C.today ? ' st-today' : ''}">${f(x)}</td>`).join('')}${tail ? `<td class="n"><b>${t}</b></td>` : ''}</tr>`;
  return row('Timer', x => hrs(x.m), hrs(tot.m), 'st-sum1')
    + row('Planlagt omsetning', x => krN(x.plan), krN(tot.plan))
    + row('Faktisk omsetning', x => krN(x.actual), krN(tot.actual))
    + row('Effektivitet plan (kr/t)', x => krN(x.effPlan), krN(tot.mp && tot.plan != null ? tot.plan / (tot.mp / 60) : null))
    + row('Effektivitet faktisk (kr/t)', x => x.effAct == null ? krN(null) : `<b>${kr(x.effAct)}</b>`, krN(tot.ma && tot.actual != null ? tot.actual / (tot.ma / 60) : null));
}
function staffWeekHtml(shifts, days, rev){
  if (!shifts.length) return '<div class="empty">Ingen vakter i perioden.</div>';
  const today = C.today;
  const dayTot = d => shifts.filter(x => x.date === d && x.employeeId).reduce((t, x) => t + x.minutes, 0);
  const cell = x => `<div class="st-shift${x.employeeId ? '' : ' st-open'}${/draft/i.test(x.status) ? ' st-draft' : ''}" style="--c:${esc(stColor(x))}" title="${esc(`${x.start}–${x.end}${x.position ? ' · ' + x.position : ''}${x.type ? ' · ' + x.type : ''}${x.comment ? ' · ' + x.comment : ''}`)}"><b>${esc(x.start)}–${esc(x.end)}</b>${x.position || x.type ? `<span class="notranslate">${esc(x.position || x.type)}</span>` : ''}</div>`;
  return `<table class="st-grid"><thead><tr><th class="st-emp"></th>${days.map(d => `<th class="${d === today ? 'st-today' : ''}"><div>${cap(WD[pd(d).getDay()])} ${fmtD(d)}</div>${mdHtml(d)}<div class="small muted">${hrs(dayTot(d))} t</div></th>`).join('')}<th class="n">Timer</th></tr></thead><tbody>
    ${staffRows(shifts).map(([g, rows]) => `<tr class="st-grp"><td colspan="${days.length + 2}"><b class="notranslate">${esc(g)}</b> <span class="small muted">${nf0.format(rows.length)}</span></td></tr>` + rows.map(r => `<tr><td class="st-emp notranslate">${esc(r.name)}</td>${days.map(d => `<td class="${d === today ? 'st-today' : ''}">${r.list.filter(x => x.date === d).map(cell).join('')}</td>`).join('')}<td class="n"><b>${hrs(r.list.reduce((t, x) => t + x.minutes, 0))}</b></td></tr>`).join('')).join('')}
  </tbody><tfoot>${staffSumRows(staffSums(shifts, days, rev), true, true)}</tfoot></table>`;
}
function staffDayHtml(shifts, day){
  const list = shifts.filter(x => x.date === day);
  if (!list.length) return '<div class="empty">Ingen vakter denne dagen.</div>';
  const mins = t => { const m = /^(\d{2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : 0; };
  const st = x => mins(x.start), len = x => x.minutes || Math.max(30, mins(x.end) - mins(x.start));
  const start = Math.floor(Math.min(...list.map(st)) / 60) * 60;
  const stop = Math.min(30 * 60, Math.ceil(Math.max(...list.map(x => st(x) + len(x))) / 60) * 60);
  const span = Math.max(60, stop - start); const pct = m => ((m - start) / span * 100).toFixed(3) + '%';
  const hours = []; for (let m = start; m < stop; m += 60) hours.push(m);
  const n = new Date(); const nowM = n.getHours() * 60 + n.getMinutes(); const showNow = day === C.today && nowM >= start && nowM <= stop;
  return `<div class="bk-board st-day"><div class="bk-row bk-head"><div class="bk-t"></div><div class="bk-lane">${hours.map(m => `<span class="bk-hr" style="left:${pct(m)}">${String(Math.floor(m / 60) % 24).padStart(2, '0')}</span>`).join('')}</div></div>
    ${staffRows(list).map(([g, rows]) => `<div class="st-grp-row notranslate">${esc(g)}</div>` + rows.map(r => `<div class="bk-row"><div class="bk-t notranslate">${esc(r.name)}</div><div class="bk-lane">${hours.map(m => `<span class="bk-grid" style="left:${pct(m)}"></span>`).join('')}${showNow ? `<span class="bk-now" style="left:${pct(nowM)}"></span>` : ''}${r.list.map(x => `<div class="bk-blk st-blk notranslate${x.employeeId ? '' : ' st-open'}" style="--c:${esc(stColor(x))};left:${pct(st(x))};width:calc(${(len(x) / span * 100).toFixed(3)}% - 2px)" title="${esc(`${x.start}–${x.end}${x.position ? ' · ' + x.position : ''}${x.comment ? ' · ' + x.comment : ''}`)}"><b>${esc(x.start)}–${esc(x.end)}</b><span>${esc(x.position || x.type || '')}</span></div>`).join('')}</div></div>`).join('')).join('')}
  </div>`;
}
function vStaff(){
  const today = C.today;
  const per = UI.stPer || 'uke'; const day = UI.stDay || (UI.stDay = today);
  const mStart = d => d.slice(0, 8) + '01';
  const mEnd = d => { const x = pd(mStart(d)); x.setMonth(x.getMonth() + 1); x.setDate(0); return iso(x); };
  const [from, to] = per === 'uke' ? [isoMon(day), addDays(isoMon(day), 6)] : per === 'mnd' ? [mStart(day), mEnd(day)] : [day, day];
  const key = from + ':' + to; const cd = STD[key];
  if (!cd || (!cd.data && !cd.loading && !cd.err) || (cd.at && Date.now() - cd.at > 5 * 6e4 && !cd.loading)) loadStaff(from, to);
  const d = cd && cd.data; const shifts = (d && d.shifts) || [];
  const staffed = shifts.filter(x => x.employeeId); const open = shifts.filter(x => !x.employeeId);
  const mins = staffed.reduce((t, x) => t + x.minutes, 0);
  const people = new Set(staffed.map(x => x.employeeId)).size;
  const days = []; for (let x = from; x <= to; x = addDays(x, 1)) days.push(x);
  const wkNo = dd => isoWeek(pd(dd));
  const monthName = dd => new Intl.DateTimeFormat(CLOCK_LOC[UI_LANG()] || 'nb-NO', {month: 'long', year: 'numeric'}).format(pd(dd));
  const label = per === 'uke' ? `<span>Uke ${wkNo(from)}</span> <span class="muted small">${fmtD(from)}–${fmtD(to)}</span>` : per === 'mnd' ? `<span class="notranslate">${esc(cap(monthName(day)))}</span>` : `${cap(WDL[pd(day).getDay()])} ${fmtD(day)} ${mdHtml(day)}`;
  const stepTxt = {dag: ['Forrige dag', 'Neste dag'], uke: ['Forrige uke', 'Neste uke'], mnd: ['Forrige måned', 'Neste måned']}[per];
  // Bookede gjester samme periode (fra Easytable) til sammenligning, hvis tilgjengelig
  const etDays = ((S.integrations || {}).easytable || {}).days || [];
  const guests = etDays.filter(x => x.d >= from && x.d <= to).reduce((t, x) => t + x.guests, 0);
  let h = `<div class="row between"><div><h2>Personal</h2><div class="muted">Planlagte vakter og arbeidstimer fra Planday${d && d.departments && d.departments.length ? ` <span class="notranslate">(${esc(d.departments.join(', '))})</span>` : ''}.</div></div><div class="row" style="gap:6px">${typeof hrTour === 'function' ? '<button class="btn" id="stTour">Vis meg rundt</button>' : ''}<button class="btn" id="stSync">Hent nå</button></div></div>`;
  // Perioden tallene gjelder (samme som valgt nedenfor), vist i hver boks
  const perTag = `<span class="tile-per">${label}</span>`;
  h += `<div class="grid g3" data-hrtour="vtiles"><div class="tile"><span class="lbl">Planlagte timer</span>${perTag}<span class="big">${d ? hrs(mins) : '–'}</span><span class="small muted">${d ? `${nf0.format(staffed.length)} vakter` : ''}</span></div>
    <div class="tile"><span class="lbl">Ansatte på vakt</span>${perTag}<span class="big">${d ? nf0.format(people) : '–'}</span><span class="small muted">${d && people ? `${hrs(mins / people)} t per ansatt` : ''}</span></div>
    <div class="tile ${open.length ? 'amber' : ''}"><span class="lbl">Ledige vakter</span>${perTag}<span class="big">${d ? nf0.format(open.length) : '–'}</span><span class="small muted">${d && open.length ? `${hrs(open.reduce((t, x) => t + x.minutes, 0))} t ikke besatt` : (d ? 'alle vakter er besatt' : '')}</span></div></div>`;
  if (d && guests && mins) h += `<div class="note info"><div><b>Bookinger:</b> <span>${nf0.format(guests)} gjester i perioden</span><span> · </span><span>${(Math.round(guests / (mins / 60) * 10) / 10).toLocaleString('nb-NO')} gjester per planlagte time</span></div></div>`;
  if (d && d.missing && d.missing.length) h += `<div class="note warn"><div>Planday ga ikke tilgang til ${esc(d.missing.join(', '))}, så navn, grupper eller farger kan mangle. Gi Restoq-appen disse tilgangene i Planday og koble til på nytt.</div></div>`;
  h += `<div class="card grid" style="gap:12px" data-hrtour="vplan">
    <div class="row between" style="gap:10px;flex-wrap:wrap">
      <div class="row" style="gap:6px"><button class="btn" id="stPrev" aria-label="${stepTxt[0]}">‹</button><h3 style="min-width:190px;text-align:center">${label}</h3><button class="btn" id="stNext" aria-label="${stepTxt[1]}">›</button>${!(from <= today && today <= to) ? '<button class="btn" id="stToday">I dag</button>' : ''}<input type="date" id="stPick" value="${day}" aria-label="Velg dato" style="width:auto"></div>
      <div class="chips" role="tablist" aria-label="Periode">${[['dag', 'Dag'], ['uke', 'Uke'], ['mnd', 'Måned']].map(([k, t]) => `<button class="chip ${per === k ? 'on' : ''}" role="tab" aria-selected="${per === k}" data-stp="${k}">${t}</button>`).join('')}</div>
    </div>
    ${cd && cd.err ? `<div class="note warn"><div>${esc(cd.err)}</div></div>` : ''}
    ${!d && !(cd && cd.err) ? '<div class="empty">Henter vaktplanen fra Planday …</div>' : ''}
    ${d ? `<div class="bk-wrap">${per === 'dag' ? staffDayHtml(shifts, day) + `<table class="st-grid st-daysum"><tbody>${staffSumRows(staffSums(shifts, [day], d.revenue), true, false)}</tbody></table>` : staffWeekHtml(shifts, days, d.revenue)}</div>` : ''}
    <div class="small muted">Vaktene hentes direkte fra Planday når du åpner perioden, og lagres ikke i Restoq. Timene er planlagt tid fra start til slutt på vakten (inkludert pauser).</div>
    <div class="small muted"><span>Omsetning (planlagt og faktisk) kommer fra Planday</span>${d && d.revenueSyncedAt ? `<span> · </span><span>sist hentet ${new Date(d.revenueSyncedAt).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}</span>` : ''}<span> · </span><span>Effektivitet = omsetning delt på planlagte timer.</span></div></div>`;
  $('#view').innerHTML = h;
  const setDay = x => { UI.stDay = x; render(); };
  const step = n => per === 'uke' ? setDay(addDays(day, 7 * n)) : per === 'mnd' ? (() => { const x = pd(mStart(day)); x.setMonth(x.getMonth() + n); setDay(iso(x)); })() : setDay(addDays(day, n));
  $('#stPrev').onclick = () => step(-1); $('#stNext').onclick = () => step(1);
  const tb = $('#stToday'); if (tb) tb.onclick = () => setDay(today);
  $('#stPick').onchange = e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDay(e.target.value); };
  document.querySelectorAll('[data-stp]').forEach(b => b.onclick = () => { UI.stPer = b.dataset.stp; render(); });
  $('#stSync').onclick = () => { delete STD[key]; loadStaff(from, to); render(); };
  const stt = $('#stTour'); if (stt) stt.onclick = () => hrTour();
}
function vFaktura(){
  const set = SET();
  const list = [...S.invoices].sort((a,b) => (b.invoiceDate||'').localeCompare(a.invoiceDate||'') || (b.createdAt||'').localeCompare(a.createdAt||''));
  const f = UI.fStatus;
  const rows = list.filter(i => f === 'alle' ? true : f === 'aktive' ? ['kontroll','avvik','matchet','godkjent'].includes(i.status) : i.status === f);
  const cnt = s => S.invoices.filter(i => i.status === s).length;
  const sumOpen = S.invoices.filter(i => ['kontroll','avvik','matchet','godkjent'].includes(i.status)).reduce((s,i) => s + (i.amount || i.amountExVat || 0), 0);
  let h = `<div class="row between"><div><h3>Fakturaer og pakksedler</h3><div class="muted">Ta bilde av pakkseddelen når varene kommer. Restoq leser fakturaen, henter vareinfo og betingelser og kontrollerer den mot pakkseddel og bestilling, så avvik fanges opp før fakturaen godkjennes og bokføres.</div></div>
    <div class="row"><button class="btn ${S.canManage ? '' : 'primary'}" id="slipNew" ${ro()}>📷 Last opp pakkseddel</button><button class="btn ${S.canManage ? 'primary' : ''}" id="invNew" ${ro()}>+ Registrer faktura</button>${S.canManage ? '<button class="btn" id="ttxInbox" title="Henter nye leverandørfakturaer fra bilagsmottaket i regnskapet">Hent fra bilagsmottak</button><button class="btn" id="ttxSync">Hent fra regnskap</button>' : ''}${S.canManage && S.integrations?.accounting?.connected && ACC().accounts.length ? (n => `<button class="btn primary" id="batchPost" ${n ? '' : 'disabled'}>Kontér og send (${n})</button>`)(S.invoices.filter(i => canPost(i) && !(i.ttx || {}).posting).length) : ''}</div></div>`;
  h += `<div class="grid g4"><button class="tile blue" data-fs="kontroll"><span class="lbl">Til kontroll</span><span class="big">${cnt('kontroll')}</span><span class="small muted">mangler bestilling</span></button>
    <button class="tile red" data-fs="avvik"><span class="lbl">Avvik</span><span class="big">${cnt('avvik')}</span><span class="small muted">mengde eller pris stemmer ikke</span></button>
    <button class="tile green" data-fs="matchet"><span class="lbl">Klar til godkjenning</span><span class="big">${cnt('matchet')}</span><span class="small muted">stemmer med varemottak</span></button>
    <div class="tile"><span class="lbl">Åpne fakturaer</span><span class="big">${kr(sumOpen)}</span><span class="small muted">ikke sendt til regnskap</span></div></div>`;
  h += `<div class="chips">${[['aktive','Aktive'],['kontroll','Til kontroll'],['avvik','Avvik'],['matchet','Matchet'],['godkjent','Godkjent'],['sendt','Sendt til regnskap'],['betalt','Til betaling'],['avvist','Avvist'],['alle','Alle']].map(([k,l]) => `<button class="chip ${f===k?'on':''}" data-fs="${k}">${l}</button>`).join('')}</div>`;
  h += `<div class="card flush"><div class="tblwrap"><table><thead><tr><th>Leverandør</th><th>Faktura</th><th>Dato</th><th>Forfall</th><th class="n">Beløp</th><th>Bestilling</th><th>Status</th></tr></thead><tbody>${(fc => rows.map(i => { const o = S.orders.find(x => x.id === i.orderId); return `<tr class="click" data-inv="${esc(i.id)}"><td translate="no"><b>${esc(i.supplier)}</b> <span class="isub">${esc(set.suppliers[i.supplier]?.name||'')}</span></td><td>${esc(i.invoiceNo)}${i.fileId?' 📎':''}${i.source==='tripletex'?(i.ttx && i.ttx.inbox ? ' <span class="isub">fra bilagsmottak</span>' : ' <span class="isub">fra regnskap</span>'):i.source==='api'?' <span class="isub">via API</span>':''}</td><td>${fmtDL(i.invoiceDate)}${fc && i.invoiceDate && i.invoiceDate <= fc ? '<div class="isub" title="Varene er med i startbeholdningen og regnes ikke inn på nytt">før første telling</div>' : ''}</td><td>${i.dueDate?fmtDL(i.dueDate):'–'}</td><td class="n">${i.amount!=null?kr(i.amount):i.amountExVat!=null?kr(i.amountExVat)+' eks.':'–'}</td><td>${o?fmtD(o.deliveryDate)+' · '+o.lines.length+' varer':'<span class="muted">–</span>'}</td><td>${invPill(i.status)}${i.match&&i.match.issues&&i.match.issues.length?` <span class="isub">${i.match.issues.length} avvik</span>`:''}</td></tr>`; }).join('') || '<tr><td colspan="7"><div class="empty">Ingen fakturaer her. Registrer en faktura, eller hent fra regnskap.</div></td></tr>')(firstCountDate())}</tbody></table></div></div>`;
  const slips = [...S.slips].sort((a,b) => (b.date||'').localeCompare(a.date||'')).slice(0,15);
  h += `<div class="card flush"><div style="padding:14px 16px 6px"><h3>Siste pakksedler</h3></div>${slips.length ? `<table><thead><tr><th>Dato</th><th>Leverandør</th><th>Pakkseddel</th><th class="n">Linjer</th><th>Bestilling</th></tr></thead><tbody>${slips.map(s => `<tr><td>${fmtDL(s.date)}</td><td>${esc(s.supplier)}</td><td>${esc(s.slipNo)}${s.fileId?` <a href="/api/files/${esc(s.fileId)}" target="_blank" rel="noopener">📎</a>`:''}</td><td class="n">${s.lines.length}</td><td>${s.orderId?(s.received?'<span class="pill p-ok">mottak registrert</span>':'koblet'):'<span class="muted">ikke funnet</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Ingen pakksedler ennå.</div>'}</div>`;
  $('#view').innerHTML = h;
  document.querySelectorAll('[data-fs]').forEach(b => b.onclick = () => { UI.fStatus = b.dataset.fs; render(); });
  document.querySelectorAll('[data-inv]').forEach(r => r.onclick = () => invoiceDrawer(r.dataset.inv));
  $('#invNew').onclick = () => invoiceModal();
  const bp = $('#batchPost'); if (bp) bp.onclick = batchPostModal;
  $('#slipNew').onclick = () => slipModal();
  const ib = $('#ttxInbox'); if (ib) ib.onclick = async () => { ib.disabled = true; ib.textContent = 'Henter …'; try { const r = await api('POST', '/api/tripletex/inbox', {force: true}); await apiLoad(true); toast(inboxSummary(r)); } catch(e){ toast(e.message || 'Kunne ikke hente fra bilagsmottaket.'); ib.disabled = false; ib.textContent = 'Hent fra bilagsmottak'; } };
  const sy = $('#ttxSync'); if (sy) sy.onclick = async () => { sy.disabled = true; try { const r = await api('POST', '/api/tripletex/sync', {}); toast(`Hentet ${r.fetched} fra regnskap: ${r.created} nye, ${r.linked} koblet${r.unknown?`, ${r.unknown} med ukjent leverandør`:''}.`); await apiLoad(true); } catch(e){ toast(e.message || 'Kunne ikke hente.'); } sy.disabled = false; };
}
async function uploadFile(input){
  const f = input.files[0]; if (!f) return null;
  if (f.size > 10*1024*1024){ toast('Filen er større enn 10 MB.'); return null; }
  const fd = new FormData(); fd.append('file', f);
  const res = await fetch('/api/files', {method:'POST', body:fd, credentials:'same-origin'}); const j = await res.json().catch(() => ({}));
  if (!res.ok){ toast(j.error || 'Opplasting feilet.'); return null; } return j;
}
function orderOptions(sup, sel){ return `<option value="">Finn automatisk</option>` + S.orders.filter(o => o.sup === sup && o.status !== 'kansellert').sort((a,b) => (b.deliveryDate||'').localeCompare(a.deliveryDate||'')).slice(0,30).map(o => `<option value="${esc(o.id)}" ${o.id===sel?'selected':''}>${fmtDL(o.deliveryDate)} · ${o.lines.length} varer · ${kr(o.total)} · ${o.status}</option>`).join(''); }
function lineEditor(lines){ return `<div class="tblwrap"><table id="lnTbl"><thead><tr><th>Varenr</th><th>Beskrivelse</th><th class="n">Antall</th><th class="n">Pris eks. mva</th><th></th></tr></thead><tbody>${lines.map(l => lineRow(l)).join('')}</tbody></table></div><div class="row"><button class="btn sm" id="lnAdd">+ Linje</button><button class="btn sm" id="lnFromOrder">Kopier linjer fra varemottaket</button></div>`; }
const lineRow = l => `<tr${l.vat != null ? ` data-vat="${+l.vat}"` : ''}><td><input type="text" class="ln-no" value="${esc(l.itemNo||'')}" style="min-width:90px"></td><td><input type="text" class="ln-desc" value="${esc(l.description||'')}" style="min-width:160px"></td><td><input type="text" inputmode="decimal" class="ln-qty" value="${l.qty!=null?String(l.qty).replace('.',','):''}" style="width:80px;text-align:right"></td><td><input type="text" inputmode="decimal" class="ln-price" value="${l.unitPrice!=null?String(l.unitPrice).replace('.',','):''}" style="width:100px;text-align:right"></td><td><button class="btn sm danger ln-del" aria-label="Fjern linje">×</button></td></tr>`;
function bindLines(m, getSup, getOrder){
  const tb = () => m.querySelector('#lnTbl tbody');
  const bindDel = () => m.querySelectorAll('.ln-del').forEach(b => b.onclick = () => b.closest('tr').remove());
  m.querySelector('#lnAdd').onclick = () => { tb().insertAdjacentHTML('beforeend', lineRow({})); bindDel(); };
  m.querySelector('#lnFromOrder').onclick = () => { const items = Object.fromEntries(getItems().map(i => [i.id, i])); let o = S.orders.find(x => x.id === getOrder()); if (!o) o = S.orders.filter(x => x.sup === getSup() && x.status === 'mottatt').sort((a,b) => (b.deliveryDate||'').localeCompare(a.deliveryDate||''))[0]; if (!o){ toast('Fant ingen mottatt bestilling for leverandøren.'); return; } tb().innerHTML = o.lines.map(l => { const it = items[l.id] || {}; return lineRow({itemNo: it.no || l.id.split('-').slice(1).join('-'), description: it.name, qty: l.recv != null ? l.recv : l.qty, unitPrice: l.price ?? it.price}); }).join(''); bindDel(); };
  bindDel();
  return () => [...m.querySelectorAll('#lnTbl tbody tr')].map(tr => ({itemNo: tr.querySelector('.ln-no').value.trim(), description: tr.querySelector('.ln-desc').value.trim(), qty: num(tr.querySelector('.ln-qty').value) ?? 0, unitPrice: num(tr.querySelector('.ln-price').value), ...(tr.dataset.vat != null ? {vat: +tr.dataset.vat} : {})})).filter(l => l.itemNo || l.description);
}
function invoiceModal(){
  const sups = realSupCodes(SET());
  if (!sups.length && !S.features?.readInvoice){ toast('Legg inn leverandører under Innstillinger først.'); return; }
  modal(`<h3>Registrer faktura</h3>
    <div class="grid g3"><label class="f">Leverandør<select id="ivSup">${sups.map(c => `<option translate="no" value="${esc(c)}">${esc(c)} – ${esc(SET().suppliers[c].name)}</option>`).join('')}</select></label><label class="f">Fakturanummer<input type="text" id="ivNo"></label><label class="f">KID (valgfritt)<input type="text" id="ivKid" inputmode="numeric"></label></div>
    <div class="grid g3"><label class="f">Fakturadato<input type="date" id="ivDate" value="${C.today}"></label><label class="f">Forfall<input type="date" id="ivDue" value="${addDays(C.today,14)}"></label><label class="f">Bestilling<select id="ivOrder"></select></label></div>
    <div class="grid g3"><label class="f">Beløp eks. mva<input type="text" inputmode="decimal" id="ivEx"></label><label class="f">Mva<input type="text" inputmode="decimal" id="ivVat"></label><label class="f">Å betale inkl. mva<input type="text" inputmode="decimal" id="ivTot"></label></div>
    <div class="row"><label class="btn" style="cursor:pointer">📎 Last opp faktura (PDF/bilde/EHF)<input type="file" id="ivFile" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.xml" class="hide"></label><span id="ivFileName" class="small muted">Ingen fil valgt</span>${S.features?.readInvoice ? '<button class="btn hide" id="ivRead">✨ Les fakturaen</button>' : ''}</div><div id="ivReadRes"></div>
    <details><summary style="cursor:pointer;font-weight:600">Varelinjer (gir kontroll per vare)</summary>${lineEditor([])}</details>
    <div id="ivErr"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="ivOk">Registrer og kontroller</button></div>`, m => {
    let file = null;
    const sup = () => m.querySelector('#ivSup').value; const ord = () => m.querySelector('#ivOrder').value;
    const fillOrders = () => m.querySelector('#ivOrder').innerHTML = orderOptions(sup(), '');
    fillOrders(); m.querySelector('#ivSup').onchange = fillOrders;
    const getLines = bindLines(m, sup, ord);
    const ex = m.querySelector('#ivEx'), vat = m.querySelector('#ivVat'), tot = m.querySelector('#ivTot');
    ex.oninput = () => { const v = num(ex.value); if (v != null && !vat.value){ tot.placeholder = nf1.format(v*1.15) + ' (15 % mva)'; } };
    let parsed = null, applySup = null;
    const rd = m.querySelector('#ivRead');
    const doRead = async () => {
      if (!file || !rd) return; rd.disabled = true; const res = m.querySelector('#ivReadRes'); res.innerHTML = '<div class="note info small"><span class="spin"></span> Leser fakturaen – det tar 10–30 sekunder …</div>';
      try {
        const inv = await readInvoiceFile(file.id); parsed = inv;
        const set = SET(); const found = matchSupplier(set, inv);
        if (found){ m.querySelector('#ivSup').value = found; fillOrders(); }
        const put = (s, v) => { if (v != null && v !== '') m.querySelector(s).value = typeof v === 'number' ? String(v).replace('.',',') : v; };
        put('#ivNo', inv.invoiceNo); put('#ivKid', inv.kid); put('#ivDate', inv.invoiceDate); put('#ivDue', inv.dueDate); put('#ivEx', inv.amountExVat); put('#ivVat', inv.vat); put('#ivTot', inv.amount);
        if (inv.lines.length){ m.querySelector('#lnTbl tbody').innerHTML = inv.lines.map(l => lineRow({itemNo:l.itemNo, description:l.description, qty:l.qty, unitPrice:l.unitPrice, vat:l.vatRate})).join(''); m.querySelectorAll('.ln-del').forEach(b => b.onclick = () => b.closest('tr').remove()); m.querySelector('details').open = true; }
        res.innerHTML = `<div class="note good small">Lest: ${inv.lines.length} linjer. Sjekk feltene før du registrerer.</div>${inv.warnings?.length ? `<div class="note warn small">${inv.warnings.map(esc).join('<br>')}</div>` : ''}<div class="supcheck">${supplierCheckHtml(inv, found)}</div>`;
        applySup = bindSupplierCheck(res.querySelector('.supcheck'), inv, c => { const sel = m.querySelector('#ivSup'); sel.insertAdjacentHTML('beforeend', `<option translate="no" value="${esc(c)}">${esc(c)} – ${esc(SET().suppliers[c].name)}</option>`); sel.value = c; fillOrders(); }, () => m.querySelector('#ivSup').focus());
      } catch(err){ res.innerHTML = `<div class="note bad small">${esc(err.message || 'Kunne ikke lese fakturaen.')}</div>`; }
      rd.disabled = false;
    };
    if (rd) rd.onclick = doRead;
    m.querySelector('#ivFile').onchange = async e => { m.querySelector('#ivFileName').textContent = 'Laster opp …'; file = await uploadFile(e.target); const fnEl = m.querySelector('#ivFileName'); fnEl.textContent = file ? file.name : 'Ingen fil valgt'; fnEl.toggleAttribute('translate', !!file); if (file) fnEl.setAttribute('translate','no'); if (file && rd){ rd.classList.remove('hide'); doRead(); } };
    m.querySelector('#ivOk').onclick = async () => {
      const b = m.querySelector('#ivOk'); b.disabled = true;
      try {
        if (applySup) await applySup(sup());
        const r = await api('POST', '/api/invoices', {supplier:sup(), invoiceNo:m.querySelector('#ivNo').value, kid:m.querySelector('#ivKid').value, invoiceDate:m.querySelector('#ivDate').value, dueDate:m.querySelector('#ivDue').value, orderId:ord() || null, amountExVat:num(ex.value), vat:num(vat.value), amount:num(tot.value), fileId:file?.id || null, lines:getLines()});
        closeModal(); await apiLoad(true);
        if (parsed && parsed.lines.length) reviewItemsModal(sup(), {...parsed, invoiceNo:m.querySelector('#ivNo').value, invoiceDate:m.querySelector('#ivDate').value}, () => invoiceDrawer(r.invoice.id)); else invoiceDrawer(r.invoice.id);
      } catch(e){ m.querySelector('#ivErr').innerHTML = `<div class="note bad">${esc(e.message||'Noe gikk galt.')}</div>`; b.disabled = false; }
    };
  });
}
function slipModal(){
  const sups = realSupCodes(SET());
  if (!sups.length){ toast('Legg inn leverandører under Innstillinger først.'); return; }
  modal(`<h3>Registrer pakkseddel</h3>
    <div class="grid g3"><label class="f">Leverandør<select id="psSup">${sups.map(c => `<option translate="no" value="${esc(c)}">${esc(c)} – ${esc(SET().suppliers[c].name)}</option>`).join('')}</select></label><label class="f">Pakkseddelnr<input type="text" id="psNo"></label><label class="f">Dato<input type="date" id="psDate" value="${C.today}"></label></div>
    <label class="f">Bestilling<select id="psOrder"></select></label>
    <div class="row"><label class="btn" style="cursor:pointer">📷 Bilde eller PDF av pakkseddelen<input type="file" id="psFile" accept=".pdf,.png,.jpg,.jpeg,.webp" capture="environment" class="hide"></label><span id="psFileName" class="small muted">Ingen fil valgt</span></div>
    <details open><summary style="cursor:pointer;font-weight:600">Varelinjer</summary>${lineEditor([])}</details>
    <label class="row" style="gap:10px;font-weight:600"><input type="checkbox" id="psRecv" checked style="width:22px;height:22px"> Registrer varemottaket på bestillingen med disse antallene</label>
    <div id="psErr"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="psOk">Lagre pakkseddel</button></div>`, m => {
    let file = null;
    const sup = () => m.querySelector('#psSup').value; const ord = () => m.querySelector('#psOrder').value;
    const fill = () => m.querySelector('#psOrder').innerHTML = orderOptions(sup(), ''); fill(); m.querySelector('#psSup').onchange = fill;
    const getLines = bindLines(m, sup, ord);
    m.querySelector('#lnFromOrder').textContent = 'Kopier linjer fra bestillingen';
    m.querySelector('#psFile').onchange = async e => { m.querySelector('#psFileName').textContent = 'Laster opp …'; file = await uploadFile(e.target); m.querySelector('#psFileName').textContent = file ? file.name : 'Ingen fil valgt'; };
    m.querySelector('#psOk').onclick = async () => { const b = m.querySelector('#psOk'); b.disabled = true;
      try { const r = await api('POST', '/api/slips', {supplier:sup(), slipNo:m.querySelector('#psNo').value, date:m.querySelector('#psDate').value, orderId:ord() || null, fileId:file?.id || null, lines:getLines(), receive:m.querySelector('#psRecv').checked}); closeModal(); toast(r.slip.received ? 'Pakkseddel lagret og varemottak registrert.' : r.slip.orderId ? 'Pakkseddel lagret og koblet til bestilling.' : 'Pakkseddel lagret. Fant ingen åpen bestilling å koble til.'); await apiLoad(true); }
      catch(e){ m.querySelector('#psErr').innerHTML = `<div class="note bad">${esc(e.message||'Noe gikk galt.')}</div>`; b.disabled = false; } };
  });
}
function invoiceDrawer(id){
  const inv = S.invoices.find(i => i.id === id); if (!inv) return;
  const set = SET(); const m = inv.match || {lines:[], issues:[]};
  const o = S.orders.find(x => x.id === inv.orderId);
  const can = S.canManage; const t = inv.ttx || {};
  const html = `<div class="row between"><div><div class="small muted"><a href="#leverandorer" class="invsup" translate="no">${esc(set.suppliers[inv.supplier]?.name || inv.supplier)}</a></div><h2>Faktura <span translate="no">${esc(inv.invoiceNo)}</span></h2></div><button class="btn" data-close>Lukk</button></div>
    <div class="row">${invPill(inv.status)}${inv.fileId?`<a class="btn sm" href="/api/files/${esc(inv.fileId)}" target="_blank" rel="noopener">📎 Åpne faktura</a>`:''}${t.supplierInvoiceId?'<span class="pill p-behov">I regnskap</span>':''}</div>
    <div class="card"><dl class="kv"><dt>Fakturadato</dt><dd>${fmtDL(inv.invoiceDate)}</dd><dt>Forfall</dt><dd>${inv.dueDate?fmtDL(inv.dueDate):'–'}</dd><dt>Beløp eks. mva</dt><dd>${inv.amountExVat!=null?kr(inv.amountExVat):'–'}</dd><dt>Å betale</dt><dd>${inv.amount!=null?kr(inv.amount):'–'}</dd>${inv.kid?`<dt>KID</dt><dd>${esc(inv.kid)}</dd>`:''}<dt>Bestilling</dt><dd>${o?`${fmtDL(o.orderDate)} → levert ${fmtDL(o.deliveryDate)} (${o.status})`:'Ikke funnet'}</dd>${m.expectedExVat!=null?`<dt>Forventet ut fra mottak</dt><dd>${kr(m.expectedExVat)} eks. mva</dd>`:''}</dl></div>
    ${m.issues && m.issues.length ? `<div class="note bad"><div><b>Avvik</b><ul style="margin:6px 0 0;padding-left:18px">${m.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>` : m.orderId ? '<div class="note good">Fakturaen stemmer med bestilling og varemottak.</div>' : ''}
    ${m.lines && m.lines.length ? `<div class="card flush"><div class="tblwrap"><table><thead><tr><th>Vare</th><th class="n">Bestilt</th><th class="n">Mottatt</th><th class="n">Fakturert</th><th class="n">Pris</th></tr></thead><tbody>${m.lines.map(l => `<tr style="${l.flags.length?'background:var(--red-bg)':''}"><td><div class="iname">${esc(l.name)}</div><div class="isub">${l.charge ? '<span class="chgtag">Gebyr / frakt</span> ' : ''}${esc(l.itemNo)}${l.flags.length?' · <b style="color:var(--red)">'+esc(l.flags.join(' · '))+'</b>':''}${l.charge && l.flags.some(f => /Nytt gebyr/.test(f)) && S.canManage ? ` <button class="linkbtn small" data-addcharge="${esc(l.name)}" data-amt="${l.amount ?? ''}">Legg til på leverandøren</button>` : ''}</div></td><td class="n">${q(l.ordered)}</td><td class="n">${q(l.received)}</td><td class="n">${q(l.invoiced)}</td><td class="n">${l.invoicedPrice!=null?nf1.format(l.invoicedPrice):'–'}${l.agreedPrice!=null&&l.invoicedPrice!=null&&Math.abs(l.invoicedPrice-l.agreedPrice)>0.005?`<div class="isub">avtalt ${nf1.format(l.agreedPrice)}</div>`:''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="card grid" style="gap:10px"><h3>Koble til bestilling</h3><div class="row" style="flex-wrap:nowrap"><select id="dvOrder">${orderOptions(inv.supplier, inv.orderId)}</select><button class="btn" id="dvMatch" ${ro()}>Kontroller på nytt</button></div></div>
    ${postingCardHtml({...inv, id})}
    <div class="card grid" style="gap:10px"><h3>Behandling</h3>
      <label class="f">Kommentar${inv.status==='avvik'?' (påkrevd for å godkjenne med avvik)':''}<input type="text" id="dvNote" placeholder="f.eks. kreditnota avtalt for manglende vare"></label>
      <div class="row">
        ${['kontroll','avvik','matchet'].includes(inv.status) ? `<button class="btn primary" data-act="approve" ${can?'':'disabled'}>${inv.status==='avvik'?'Godkjenn med avvik':'Godkjenn'}</button><button class="btn danger" data-act="reject" ${can?'':'disabled'}>Avvis</button>` : ''}
        ${inv.status==='godkjent' && !t.supplierInvoiceId ? `<button class="btn primary" data-act="send" ${can?'':'disabled'}>Send til regnskap</button>` : ''}
        ${(inv.status==='godkjent' || inv.status==='sendt') && t.supplierInvoiceId && !t.paymentAt ? `<button class="btn primary" data-act="pay" ${can?'':'disabled'}>Send til betaling</button>` : ''}
        ${inv.status==='avvist' ? `<button class="btn" data-act="reopen" ${can?'':'disabled'}>Åpne igjen</button>` : ''}
        ${!['sendt','betalt'].includes(inv.status) ? `<button class="btn danger" data-act="delete" ${can?'':'disabled'}>Slett</button>` : ''}
      </div>
      ${!can ? '<div class="small muted">Bare leder kan godkjenne, sende og betale.</div>' : ''}
      <div class="small muted">${(S.integrations?.accounting?.connected && ACC().accounts.length) ? '<span>Med kontering over sendes bilaget tilbake til regnskapet med kontoforslag, bokføres, eller bokføres og legges til betaling. «Send til regnskap» sender bare fakturaen, uten kontering.</span>' : '<span>Godkjent faktura sendes til bilagsmottaket i regnskapet, der den bokføres. Når bilaget er bokført, trykker du «Hent fra regnskap», og fakturaen kan sendes til betaling.</span>'} <span>Selve utbetalingen skjer via banken som er koblet til regnskapet.</span></div></div>
    <div class="card"><h3 style="margin-bottom:8px">Historikk</h3>${(inv.history||[]).slice().reverse().map(h => `<div class="small"><b>${fmtDL(h.ts.slice(0,10))}</b> ${esc(h.action)} – ${esc(h.by)}${h.note?': '+esc(h.note):''}</div>`).join('')}</div>`;
  drawer(html, d => {
    bindPostingCard(d, {...inv, id});
    const isl = d.querySelector('.invsup'); if (isl) isl.onclick = e => { e.preventDefault(); closeLayer(); supplierEditModal(inv.supplier); };
    d.querySelector('#dvMatch').onclick = async () => { try { await api('POST', `/api/invoices/${encodeURIComponent(id)}/match`, {orderId: d.querySelector('#dvOrder').value || null}); await apiLoad(true); invoiceDrawer(id); } catch(e){ toast(e.message || 'Feil.'); } };
    d.querySelectorAll('[data-addcharge]').forEach(b => b.onclick = async () => { b.disabled = true; try { const set2 = JSON.parse(JSON.stringify(SET())); if (!set2.suppliers[inv.supplier]) return; mergeCharges(set2.suppliers[inv.supplier], [{kind: chargeKind(b.dataset.addcharge), name: b.dataset.addcharge, amount: num(b.dataset.amt), date: inv.invoiceDate || C.today, src: inv.invoiceNo || ''}]); await saveSettings(set2); await api('POST', `/api/invoices/${encodeURIComponent(id)}/match`, {orderId: inv.orderId || null}); await apiLoad(true); invoiceDrawer(id); toast('Gebyret er lagt til på leverandøren.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); b.disabled = false; } });
    d.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const act = b.dataset.act; const note = d.querySelector('#dvNote').value;
      const go2 = async () => { b.disabled = true; try { await withPassword(password => api('POST', `/api/invoices/${encodeURIComponent(id)}/${act}`, {note, password})); await apiLoad(true); if (act === 'delete') closeLayer(); else invoiceDrawer(id); toast({approve:'Fakturaen er godkjent.', send:'Fakturaen er sendt til bilagsmottaket i regnskapet.', pay:'Fakturaen er lagt til betaling i regnskapet.', reject:'Fakturaen er avvist.', reopen:'Fakturaen er åpnet igjen.', delete:'Fakturaen er slettet.'}[act]); } catch(e){ toast(e.message || 'Noe gikk galt.'); b.disabled = false; } };
      if (act === 'pay') confirmBox('Sende til betaling?', `${inv.amount!=null?kr(inv.amount):'Beløpet'} til ${set.suppliers[inv.supplier]?.name||inv.supplier}${inv.dueDate?' med forfall '+fmtDL(inv.dueDate):''} legges til betaling i regnskapet.`, 'Send til betaling', go2);
      else if (act === 'delete') confirmBox('Slette fakturaen?', 'Registreringen fjernes fra Restoq.', 'Slett', go2);
      else go2();
    });
  });
}
/* ---- Kontering: kontoplan fra regnskapet, kategori → konto, kontoforslag per faktura ---- */
const ACC = () => S.accounting || {accounts: [], vatTypes: []};
const ACCSET = () => SET().accounting || {};
const VAT_BY_PCT = {25: '1', 15: '11', 12: '13', 0: '0'}; // standard SAF-T-koder for fradragsberettiget inngående mva
const accName = n => { const a = ACC().accounts.find(x => x.number === +n); return a ? a.name : ''; };
const accLabel = n => n ? `${n} ${accName(n)}`.trim() : '';
/** Restoqs forslag når kategorien ikke er koblet: bare kontoer som finnes i kundens kontoplan (vanlige numre i NS 4102). */
const ACC_GUESS = {'cat:Mat': 4000, 'cat:Drikke': 4300, 'chg:Frakt': 4060};
function accFor(key, fallbacks){
  const map = ACCSET().map || {};
  for (const k of [key, ...fallbacks]) if (map[k] && map[k].account) return {account: +map[k].account, vat: map[k].vat ?? '', src: 'map'};
  const g = [key, ...fallbacks].map(k => ACC_GUESS[k]).find(n => n && ACC().accounts.some(a => a.number === n && !a.inactive));
  return g ? {account: g, vat: (map[key] || {}).vat ?? '', src: 'guess'} : {account: null, vat: '', src: ''};
}
/** Nøkkel for en fakturalinje: kategori (underkategori → hovedkategori → «uten kategori») eller gebyrtype. */
function lineAccKey(inv, l, items){
  const it = items[inv.supplier + '-' + String(l.itemNo || '').replace(/[^A-Za-z0-9]/g, '')];
  if (!it && FEE_RE.test((l.description || '') + ' ' + (l.itemNo || ''))) { const k = chargeKind(l.description || ''); return {key: 'chg:' + k, fb: ['chg:Annet', 'cat:'], label: k}; }
  const c = it ? catOf(it) : {group: '', cat: ''};
  if (!c.group) return {key: 'cat:', fb: [], label: 'Uten kategori'};
  const legacy = (CATS().find(g => g.name === c.group) || {}).account;
  return {key: c.cat ? `cat:${c.group}|${c.cat}` : `cat:${c.group}`, fb: [`cat:${c.group}`, 'cat:'], label: catLabel(c.group, c.cat), legacy};
}
const vatNoForPct = pct => { const no = VAT_BY_PCT[Math.round(+pct)]; return no != null && ACC().vatTypes.some(v => v.number === no) ? no : ''; };
const vatPctOf = (vatNo, account) => { if (vatNo !== '' && vatNo != null){ const v = ACC().vatTypes.find(x => x.number === String(vatNo)); return v ? v.pct : 0; } const a = ACC().accounts.find(x => x.number === +account); const v = a && ACC().vatTypes.find(x => x.id === a.vatTypeId); return v ? v.pct : 0; };
const r2c = n => Math.round(n * 100) / 100;
/** Kontoforslag: fakturalinjene gruppert per konto og mva-kode. */
function postingProposal(inv){
  const items = Object.fromEntries(getItems().map(i => [i.id, i]));
  const groups = new Map(); const missing = [];
  const add = (acc, vat, net, label, guess) => { const k = (acc || '?') + '|' + vat; const g = groups.get(k) || {account: acc, vat, net: 0, labels: new Set(), guess: false}; g.net += net; g.labels.add(label); g.guess = g.guess || guess; groups.set(k, g); };
  let sumNet = 0;
  (inv.lines || []).forEach(l => {
    const net = l.total != null ? +l.total : (+l.qty || 0) * (+l.unitPrice || 0); if (!net) return; sumNet += net;
    const k = lineAccKey(inv, l, items); let a = accFor(k.key, k.fb);
    if (!a.account && k.legacy && /^\d{4}$/.test(String(k.legacy).trim())) a = {account: +k.legacy, vat: '', src: 'map'};
    if (!a.account) missing.push(k.label);
    const vat = a.vat !== '' && a.vat != null ? String(a.vat) : l.vat != null ? vatNoForPct(l.vat) : '';
    add(a.account, vat, net, k.label, a.src === 'guess');
  });
  const out = [...groups.values()].map(g => ({account: g.account, vat: g.vat, net: r2c(g.net), description: [...g.labels].join(', ').slice(0, 180), guess: g.guess}));
  // Rest som ikke er fordelt på linjene (f.eks. rabatt på fakturanivå eller linjer som ikke ble lest)
  if (inv.amountExVat != null && Math.abs(inv.amountExVat - sumNet) > 1){
    const big = out.slice().sort((a, b) => Math.abs(b.net) - Math.abs(a.net))[0];
    const a = accFor('cat:', []);
    out.push({account: big ? big.account : a.account, vat: big ? big.vat : '', net: r2c(inv.amountExVat - sumNet), description: 'Rest som ikke er fordelt på linjer', rest: true});
  }
  return {lines: out, missing: [...new Set(missing)]};
}
function proposalTotals(inv, lines){
  const gross = r2c(lines.reduce((s, l) => s + r2c(l.net * (1 + vatPctOf(l.vat, l.account) / 100)), 0));
  const diff = inv.amount != null ? r2c(inv.amount - gross) : null;
  return {gross, diff, ok: diff != null && Math.abs(diff) <= 1 && lines.every(l => l.account)};
}
function accOptions(sel){
  const acc = ACC().accounts.filter(a => !a.inactive && a.number >= 1000 && a.number < 9000);
  const grp = [['Varekostnad (4xxx)', a => a.number >= 4000 && a.number < 5000], ['Andre driftskostnader (6xxx–7xxx)', a => a.number >= 6000 && a.number < 8000], ['Andre kontoer', a => a.number < 4000 || (a.number >= 5000 && a.number < 6000) || a.number >= 8000]];
  return `<option value="">– velg konto –</option>` + grp.map(([n, f]) => `<optgroup label="${esc(n)}">${acc.filter(f).map(a => `<option value="${a.number}" ${+sel === a.number ? 'selected' : ''} translate="no">${a.number} ${esc(a.name)}</option>`).join('')}</optgroup>`).join('');
}
function vatOptions(sel, emptyLabel){
  const pri = ['1', '11', '13', '0'];
  const v = ACC().vatTypes.slice().sort((a, b) => (pri.indexOf(a.number) + 1 || 99) - (pri.indexOf(b.number) + 1 || 99) || (+a.number - +b.number));
  return `<option value="">${esc(emptyLabel || 'Kontoens standard')}</option>` + v.map(x => `<option value="${esc(x.number)}" ${String(sel) === x.number ? 'selected' : ''} translate="no">${esc(x.number)} · ${esc(x.name)} (${String(x.pct).replace('.', ',')} %)</option>`).join('');
}
const POST_MODES = () => { const pay = ACCSET().payEnabled; return [['inbox', 'Send til bilagsmottak med kontoforslag'], ['ledger', 'Bokfør i regnskapet'], ...(pay ? [['pay', 'Bokfør og send til betaling']] : [])]; };
const POST_DONE = {inbox: 'Kontoforslaget er sendt til bilagsmottaket i regnskapet.', ledger: 'Fakturaen er bokført i regnskapet.', pay: 'Fakturaen er bokført og lagt til betaling i regnskapet.'};
const canPost = inv => { const t = inv.ttx || {}; return !t.supplierInvoiceId && !(t.posting && t.posting.mode !== 'inbox') && inv.status !== 'avvist' && (inv.status === 'matchet' || !!t.approvedAt) && (t.voucherIds?.length || inv.fileId); };
/** Kort i fakturaskuffen: kontoforslag som kan endres, og knapper for å sende bilaget tilbake til regnskapet. */
function postingCardHtml(inv){
  const t = inv.ttx || {}; const acI = (S.integrations || {}).accounting || {};
  if (!acI.connected) return '';
  if (t.posting) return `<div class="card grid" style="gap:8px"><h3>Kontering</h3><div class="small muted"><span>${esc({inbox: 'Sendt til bilagsmottaket med kontoforslag', ledger: 'Bokført i regnskapet', pay: 'Bokført og lagt til betaling'}[t.posting.mode])}</span> <span translate="no">${fmtDL(t.posting.at.slice(0, 10))} · ${esc(t.posting.by)}</span></div>
    <div class="tblwrap"><table><thead><tr><th>Konto</th><th>Mva</th><th class="n">Eks. mva</th><th class="n">Inkl. mva</th></tr></thead><tbody>${t.posting.lines.map(l => `<tr><td><div class="iname" translate="no">${l.account} ${esc(l.accountName)}</div><div class="isub">${esc(l.description)}</div></td><td translate="no">${l.vatType ?? '–'} (${String(l.vatPct).replace('.', ',')} %)</td><td class="n">${kr2(l.net)}</td><td class="n">${kr2(l.gross)}</td></tr>`).join('')}</tbody></table></div>
    ${t.posting.mode === 'inbox' && !t.supplierInvoiceId ? `<div class="small muted">Regnskapsfører bokfører bilaget i bilagsmottaket. Vil du endre konteringen, sender du et nytt forslag under.</div>` : ''}</div>` + (t.posting.mode === 'inbox' && !t.supplierInvoiceId ? postingEditorHtml(inv) : '');
  return postingEditorHtml(inv);
}
function postingEditorHtml(inv){
  if (!ACC().accounts.length) return `<div class="card grid" style="gap:8px"><h3>Kontering</h3><div class="small muted">Hent kontoplanen fra regnskapet og koble kategoriene til kontoer under Innstillinger → Regnskap, så lager Restoq kontoforslag for fakturaene.</div></div>`;
  const ok = canPost(inv); const pr = postingProposal(inv); const tt = proposalTotals(inv, pr.lines);
  return `<div class="card grid" style="gap:10px" id="pcCard"><div class="row between"><h3>Kontering</h3><span class="small muted">Kontoforslag fra Restoq</span></div>
    ${pr.missing.length ? `<div class="note warn small"><div><span>Ingen konto for:</span> ${esc(pr.missing.join(', '))}. <span>Velg konto under, eller koble kategoriene under Innstillinger → Regnskap.</span></div></div>` : ''}
    <div class="tblwrap"><table><thead><tr><th>Konto</th><th>Mva-kode</th><th class="n">Eks. mva</th><th class="n">Inkl. mva</th></tr></thead><tbody>${pr.lines.map((l, i) => `<tr data-pl="${i}" data-net="${l.net}"><td><select class="pc-acc${l.guess || !l.account ? ' sugg' : ''}">${accOptions(l.account)}</select><div class="isub">${esc(l.description)}${l.guess ? ' · <span>forslag – sjekk kontoen</span>' : ''}</div></td><td><select class="pc-vat">${vatOptions(l.vat)}</select></td><td class="n">${kr2(l.net)}</td><td class="n pc-gross">${kr2(r2c(l.net * (1 + vatPctOf(l.vat, l.account) / 100)))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3" class="n"><b>Sum inkl. mva</b></td><td class="n"><b id="pcSum">${kr2(tt.gross)}</b></td></tr><tr><td colspan="3" class="n">Fakturabeløp</td><td class="n">${inv.amount != null ? kr2(inv.amount) : '–'}</td></tr></tfoot></table></div>
    <div id="pcMsg"></div>
    ${ok ? `<div class="row">${POST_MODES().map(([k, n]) => `<button class="btn ${k === (ACCSET().defaultMode || 'inbox') ? 'primary' : ''}" data-post="${k}" ${S.canManage ? '' : 'disabled'}>${esc(n)}</button>`).join('')}</div>` : `<div class="small muted">${inv.status === 'avvik' || inv.status === 'kontroll' ? 'Fakturaen må stemme med bestilling og pakkseddel, eller godkjennes, før den konteres.' : inv.status === 'avvist' ? 'Fakturaen er avvist.' : 'Fakturaen er allerede bokført.'}</div>`}</div>`;
}
function bindPostingCard(d, inv){
  const card = d.querySelector('#pcCard'); if (!card) return;
  const rows = () => [...card.querySelectorAll('tr[data-pl]')].map(tr => ({account: +tr.querySelector('.pc-acc').value || null, vat: tr.querySelector('.pc-vat').value, net: +tr.dataset.net, description: tr.querySelector('.isub').textContent.replace(/ · forslag.*$/, '')}));
  const upd = () => {
    card.querySelectorAll('tr[data-pl]').forEach(tr => { const a = tr.querySelector('.pc-acc').value, v = tr.querySelector('.pc-vat').value; tr.querySelector('.pc-gross').textContent = kr2(r2c(+tr.dataset.net * (1 + vatPctOf(v, a) / 100))); tr.querySelector('.pc-acc').classList.toggle('sugg', !a); });
    const tt = proposalTotals(inv, rows()); card.querySelector('#pcSum').textContent = kr2(tt.gross);
    card.querySelector('#pcMsg').innerHTML = !rows().every(l => l.account) ? '<div class="note warn small"><div>Velg konto på alle linjene.</div></div>' : tt.diff == null ? '<div class="note warn small"><div>Fakturaen mangler beløp inkl. mva.</div></div>' : Math.abs(tt.diff) > 1 ? `<div class="note bad small"><div><span>Konteringen går ikke opp mot fakturabeløpet. Differanse:</span> ${kr2(tt.diff)}. <span>Sjekk mva-kodene.</span></div></div>` : tt.diff ? `<div class="small muted"><span>Avrunding</span> ${kr2(tt.diff)} <span>legges på den største linjen.</span></div>` : '';
    card.querySelectorAll('[data-post]').forEach(b => b.disabled = !S.canManage || !tt.ok);
    return tt;
  };
  card.querySelectorAll('select').forEach(s => s.onchange = upd); upd();
  card.querySelectorAll('[data-post]').forEach(b => b.onclick = () => {
    const mode = b.dataset.post; const lines = rows();
    const go = async () => { b.disabled = true; try { await withPassword(password => api('POST', `/api/invoices/${encodeURIComponent(inv.id)}/post`, {mode, postings: lines.map(l => ({account: l.account, vatType: l.vat === '' ? null : l.vat, net: l.net, description: l.description})), password})); await apiLoad(true); invoiceDrawer(inv.id); toast(POST_DONE[mode]); } catch(e){ toast(e.message || 'Noe gikk galt.'); await apiLoad(true); b.disabled = false; } };
    if (mode === 'pay') confirmBox('Bokføre og sende til betaling?', `${inv.amount != null ? kr(inv.amount) : 'Beløpet'} til ${SET().suppliers[inv.supplier]?.name || inv.supplier}${inv.dueDate ? ' med forfall ' + fmtDL(inv.dueDate) : ''} bokføres og legges til betaling i regnskapet.`, 'Bokfør og send til betaling', go);
    else if (mode === 'ledger') confirmBox('Bokføre i regnskapet?', 'Bilaget bokføres med kontoene over. Det kan bare rettes i regnskapet etterpå.', 'Bokfør', go);
    else go();
  });
}
/** Alle matchede fakturaer med fullstendig kontoforslag sendes på én gang (ett passord). */
function batchPostModal(){
  const list = S.invoices.filter(i => canPost(i) && !(i.ttx || {}).posting).map(i => ({inv: i, pr: postingProposal(i)})).map(x => ({...x, tt: proposalTotals(x.inv, x.pr.lines)}));
  const ready = list.filter(x => x.tt.ok), notReady = list.filter(x => !x.tt.ok);
  const set = SET(); const def = ACCSET().defaultMode || 'inbox';
  modal(`<h3>Kontér og send til regnskap</h3>
    <div class="small muted">Fakturaer som stemmer med bestilling og pakkseddel (eller er godkjent), og der alle linjene har konto og summen går opp.</div>
    ${ready.length ? `<div class="tblwrap" style="max-height:320px"><table><thead><tr><th>Leverandør</th><th>Faktura</th><th class="n">Beløp</th><th>Kontoer</th></tr></thead><tbody>${ready.map(x => `<tr><td translate="no">${esc(set.suppliers[x.inv.supplier]?.name || x.inv.supplier)}</td><td translate="no">${esc(x.inv.invoiceNo)}</td><td class="n">${kr2(x.inv.amount)}</td><td class="small" translate="no">${x.pr.lines.map(l => l.account).join(', ')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="note warn small"><div>Ingen fakturaer er klare.</div></div>'}
    ${notReady.length ? `<div class="small"><b>${notReady.length}</b> <span>må kontrolleres i fakturaen først (mangler konto eller summen går ikke opp).</span></div>` : ''}
    <label class="f">Hva skal skje<select id="bpMode">${POST_MODES().map(([k, n]) => `<option value="${k}" ${k === def ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
    <div id="bpRes"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary" id="bpOk" ${ready.length ? '' : 'disabled'}>Send ${ready.length}</button></div>`, m => {
    m.querySelector('#bpOk').onclick = async () => {
      const b = m.querySelector('#bpOk'); b.disabled = true; const mode = m.querySelector('#bpMode').value; let n = 0; const errs = [];
      try {
        await withPassword(async password => {
          for (const x of ready){ if (x.done) continue; try { await api('POST', `/api/invoices/${encodeURIComponent(x.inv.id)}/post`, {mode, password, postings: x.pr.lines.map(l => ({account: l.account, vatType: l.vat === '' ? null : l.vat, net: l.net, description: l.description}))}); x.done = true; n++; } catch(e){ if (e && e.needPassword) throw e; x.done = true; errs.push(`${x.inv.invoiceNo}: ${e.message || 'feil'}`); } }
        });
      } catch(e){ errs.push(e.message || 'Avbrutt.'); }
      await apiLoad(true);
      m.querySelector('#bpRes').innerHTML = `<div class="note ${errs.length ? 'warn' : 'good'} small"><div><span>Sendt:</span> ${n}${errs.length ? '<br>' + errs.map(esc).join('<br>') : ''}</div></div>`;
    };
  });
}
/** Koble kategorier og gebyrtyper til kontoer i kundens kontoplan. */
function accountMapModal(){
  const map = JSON.parse(JSON.stringify(ACCSET().map || {}));
  const rows = [];
  CATS().forEach(g => { rows.push({key: `cat:${g.name}`, label: g.name, main: true, legacy: g.account}); g.subs.forEach(s => s.name && s.name !== g.name && rows.push({key: `cat:${g.name}|${s.name}`, label: s.name, sub: true})); });
  rows.push({key: 'cat:', label: 'Uten kategori / annet', main: true});
  CHARGE_KINDS.forEach(k => rows.push({key: 'chg:' + k, label: k, charge: true}));
  const row = r => { const m = map[r.key] || {}; const guess = !m.account && !r.sub && ACC_GUESS[r.key] && ACC().accounts.some(a => a.number === ACC_GUESS[r.key]) ? ACC_GUESS[r.key] : null; const legacy = !m.account && r.legacy && /^\d{4}$/.test(String(r.legacy).trim()) ? +r.legacy : null; const val = m.account || legacy || guess;
    return `<tr data-k="${esc(r.key)}"><td style="${r.sub ? 'padding-left:22px' : ''}">${r.sub ? '<span class="muted">› </span>' : ''}${r.main || r.charge ? '<b>' : ''}<span>${esc(r.label)}</span>${r.main || r.charge ? '</b>' : ''}</td><td><select class="am-acc${guess && !m.account ? ' sugg' : ''}">${accOptions(val).replace('– velg konto –', r.sub ? 'Som hovedkategorien' : '– velg konto –')}</select></td><td><select class="am-vat">${vatOptions(m.vat ?? '', 'Fra fakturaen / kontoen')}</select></td></tr>`; };
  modal(`<h3>Koble kategorier til kontoer</h3>
    <div class="small muted">Velg hvilken konto i kontoplanen varelinjene skal føres på. Underkategorier følger hovedkategorien hvis de ikke har egen konto. Mva-koden hentes fra fakturalinjen eller kontoen, hvis du ikke velger en fast kode. Lys oransje = forslag fra Restoq, sjekk at kontoen stemmer.</div>
    <div class="tblwrap" style="max-height:52vh"><table><thead><tr><th>Kategori</th><th>Konto</th><th>Mva-kode</th></tr></thead><tbody>
      ${rows.filter(r => !r.charge).map(row).join('')}<tr><td colspan="3" class="small muted" style="padding-top:12px"><b>Gebyrer og frakt</b> (føres ikke på lager)</td></tr>${rows.filter(r => r.charge).map(row).join('')}</tbody></table></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="amOk">Lagre</button></div>`, m => {
    m.style.maxWidth = '820px'; m.style.width = '96vw';
    m.querySelectorAll('.am-acc').forEach(s => s.onchange = () => s.classList.remove('sugg'));
    m.querySelector('#amOk').onclick = async () => {
      const out = {}; m.querySelectorAll('tr[data-k]').forEach(tr => { const a = tr.querySelector('.am-acc').value, v = tr.querySelector('.am-vat').value; if (a || v) out[tr.dataset.k] = {...(a ? {account: +a} : {}), ...(v ? {vat: v} : {})}; });
      const s2 = JSON.parse(JSON.stringify(SET())); s2.accounting = {...(s2.accounting || {}), map: out}; await saveSettings(s2); closeModal(); toast('Kontoene er lagret.'); loadTtx();
    };
  });
}
/** Innstillinger → Easytable: koble til med place token (og API-nøkkel), hent nå, koble fra. Hvem som ser Booking, velges under Brukere. */
/* ===== Hvelv: innlogginger (bare administrator). Passord sendes aldri tilbake fra serveren. ===== */
let VAULT = null;
async function drawVault(){
  const box = $('#vaultBox'); if (!box) return;
  if (!VAULT){ try { VAULT = (await api('GET', '/api/hvelv')).items || []; } catch(e){ box.innerHTML = `<div class="note bad small"><div>${esc(e.message || 'Kunne ikke hente hvelvet.')}</div></div>`; return; } }
  const kindLbl = k => k === 'katria' ? 'Kassasystem (Katria)' : 'Annet';
  box.innerHTML = `${VAULT.length ? `<table><thead><tr><th>Navn</th><th>Type</th><th>Brukernavn</th><th>Passord</th><th>Sist brukt</th><th></th></tr></thead><tbody>${VAULT.map(v => `<tr><td><b translate="no">${esc(v.name)}</b>${v.url ? `<div class="small muted" translate="no">${esc(v.url)}</div>` : ''}</td><td>${kindLbl(v.kind)}</td><td translate="no">${esc(v.userHint)}</td><td>●●●●●●●● <span class="small muted">lagret</span></td><td class="small">${v.lastUsedAt ? `${new Date(v.lastUsedAt).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}${v.lastResult ? `<div class="muted">${esc(v.lastResult)}</div>` : ''}` : '<span class="muted">aldri</span>'}</td><td class="nowrap">${v.kind === 'katria' ? `<button class="btn sm primary" data-vrun="${v.id}">Hent nå</button> ` : ''}<button class="btn sm" data-vedit="${v.id}">Endre</button> <button class="btn sm" data-vdel="${v.id}">Slett</button></td></tr>`).join('')}</tbody></table>` : '<div class="small muted">Ingen innlogginger lagret ennå.</div>'}
    <div><button class="btn" id="vAdd">+ Legg til innlogging</button></div>`;
  $('#vAdd').onclick = () => vaultForm(null);
  box.querySelectorAll('[data-vrun]').forEach(b => b.onclick = async () => { b.disabled = true; b.innerHTML = '<span class="spin"></span> Henter …'; try { const r = await api('POST', '/api/katria', {}); toast(`Hentet fra Katria: ${r.days.map(d => `${fmtD(d.date)} ${kr(d.net)}`).join(' · ')}`); KATRIA = r.doc; } catch(e){ toast(e.message || 'Hentingen fra Katria feilet.'); } VAULT = null; drawVault(); });
  box.querySelectorAll('[data-vedit]').forEach(b => b.onclick = () => vaultForm(VAULT.find(v => v.id === b.dataset.vedit)));
  box.querySelectorAll('[data-vdel]').forEach(b => b.onclick = () => { const v = VAULT.find(x => x.id === b.dataset.vdel); confirmBox('Slette innloggingen?', `«${v.name}» slettes fra hvelvet, og automatisk henting som bruker den stopper.`, 'Slett', async () => { await api('DELETE', '/api/hvelv?id=' + v.id); VAULT = null; drawVault(); toast('Innloggingen er slettet.'); }); });
}
function vaultForm(v){
  modal(`<h3>${v ? 'Endre innlogging' : 'Ny innlogging'}</h3>
    <form id="vForm" class="grid" style="gap:10px" autocomplete="off">
      <label class="f">Navn<input name="name" required maxlength="80" value="${esc(v ? v.name : 'Katria')}" placeholder="F.eks. Katria"></label>
      <label class="f">Type<select name="kind"><option value="katria" ${!v || v.kind === 'katria' ? 'selected' : ''}>Kassasystem (Katria)</option><option value="annet" ${v && v.kind === 'annet' ? 'selected' : ''}>Annet</option></select></label>
      <label class="f">Adresse til innloggingssiden<input name="url" inputmode="url" value="${esc(v ? v.url : '')}" placeholder="https://…"></label>
      <label class="f">Brukernavn${v ? ` <span class="small muted">(tomt = behold ${esc(v.userHint)})</span>` : ''}<input name="username" autocomplete="off" ${v ? '' : 'required'}></label>
      <label class="f">Passord${v ? ' <span class="small muted">(tomt = behold det lagrede)</span>' : ''}<input name="password" type="password" autocomplete="new-password" ${v ? '' : 'required'}></label>
      <label class="f">Notat (valgfritt)<input name="note" maxlength="500" value="${esc(v ? v.note : '')}"></label>
      <div class="small muted">Lagres kryptert. Restoq viser aldri brukernavnet eller passordet igjen.</div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-close>Avbryt</button><button class="btn primary" type="submit">Lagre</button></div>
    </form>`, m => {
    m.querySelector('#vForm').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target); const body = Object.fromEntries(f.entries()); if (v) body.id = v.id;
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      try { await api('POST', '/api/hvelv', body); e.target.reset(); closeModal(); VAULT = null; drawVault(); toast('Innloggingen er lagret i hvelvet.'); }
      catch(err){ toast(err.message || 'Kunne ikke lagre.'); btn.disabled = false; }
    };
  });
}
/** Antall plasser til lunsj og kveld (for belegg på Booking) */
function etSeatsForm(){
  const et = S.integrations.easytable || {};
  modal(`<form id="seatF" class="grid" style="gap:12px"><h3>Antall plasser</h3>
    <div class="small muted">Hvor mange gjester dere har plass til per sitting. Brukes til å regne ut belegg på Booking. La feltet stå tomt hvis dere ikke har den sittingen.</div>
    <div class="grid g2"><label class="f">Lunsj (før kl. 15)<input type="number" name="seatsLunch" min="0" max="5000" inputmode="numeric" value="${et.seatsLunch || ''}"></label><label class="f">Kveld<input type="number" name="seatsDinner" min="0" max="5000" inputmode="numeric" value="${et.seatsDinner || ''}"></label></div>
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-close>Avbryt</button><button class="btn primary" type="submit">Lagre</button></div></form>`, m => {
    m.querySelector('#seatF').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target); const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      try { S.integrations.easytable = await api('PATCH', '/api/easytable', {seatsLunch: f.get('seatsLunch'), seatsDinner: f.get('seatsDinner')}); closeModal(); toast('Antall plasser er lagret.'); render(); }
      catch(err){ toast(err.message || 'Kunne ikke lagre.'); btn.disabled = false; }
    };
  });
}
function drawEasytable(){
  const box = $('#etBox'); if (!box) return; const et = S.integrations.easytable || {};
  if (!et.connected){
    box.innerHTML = `<div class="small muted">Henter antall bookinger og gjester per dag, så dere ser travle dager og store selskaper i tide. Hvem som ser «Booking» i menyen, velger du under Brukere.</div>
      <ol class="small" style="margin:0;padding-left:18px"><li>Send en e-post til Easytables kundeservice fra kontoen deres og be om <b>API-nøkkel og place token</b> til Restoq (lesetilgang til bookinger).</li><li>Lim inn nøklene her og trykk «Koble til».</li></ol>
      <div class="grid g2"><label class="f">Place token<input type="text" id="etPlace" autocomplete="off" placeholder="Fra Easytable"></label>${et.serverKey ? '' : '<label class="f">API-nøkkel<input type="text" id="etKey" autocomplete="off" placeholder="Fra Easytable"></label>'}</div>
      <div class="row"><button class="btn primary" id="etOn">Koble til</button><span class="small muted" id="etMsg"></span></div>`;
    const on = $('#etOn'); on.onclick = async () => { on.disabled = true; $('#etMsg').textContent = 'Sjekker nøklene hos Easytable …'; try { const r = await api('POST', '/api/easytable', {placeToken: $('#etPlace').value, apiKey: $('#etKey') ? $('#etKey').value : ''}); S.integrations.easytable = r; toast('Easytable er koblet til.'); render(); } catch(e){ $('#etMsg').textContent = e.message || 'Kunne ikke koble til.'; on.disabled = false; } };
    return;
  }
  box.innerHTML = `<div class="note ${et.error ? 'warn' : 'good'}"><div><span>Koblet til Easytable${et.since ? ' siden ' + fmtDL(String(et.since).slice(0, 10)) : ''}.</span>${et.lastSync ? ` <span>Sist hentet ${new Date(et.lastSync).toLocaleString('nb-NO', {dateStyle: 'short', timeStyle: 'short'})}.</span>` : ''}${et.error ? ` <b>${esc(et.error)}</b>` : ''}</div></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><span class="small"><b>Antall plasser:</b> <span>lunsj</span> ${et.seatsLunch ? nf0.format(et.seatsLunch) : '–'} · <span>kveld</span> ${et.seatsDinner ? nf0.format(et.seatsDinner) : '–'}</span><button class="btn sm" id="etSeats">Endre</button><span class="small muted">Brukes til belegg på Booking.</span></div>
    <div class="row"><button class="btn" id="etNow">Hent nå</button><button class="btn" id="etSee">Se bookinger</button><button class="btn danger" id="etOff">Koble fra</button></div>`;
  $('#etSeats').onclick = () => etSeatsForm();
  $('#etNow').onclick = async () => { try { S.integrations.easytable = await api('POST', '/api/easytable/sync', {}); toast('Bookingene er hentet.'); render(); } catch(e){ toast(e.message || 'Kunne ikke hente.'); } };
  $('#etSee').onclick = () => go('booking');
  $('#etOff').onclick = () => confirmBox('Koble fra Easytable?', 'Restoq slutter å hente bookinger. Dere kan koble til igjen senere.', 'Koble fra', async () => { try { await api('DELETE', '/api/easytable'); S.integrations.easytable = {available: true, connected: false, serverKey: et.serverKey, days: []}; render(); } catch(e){ toast(e.message || 'Kunne ikke koble fra.'); } });
}
async function loadPlanday(){
  const box = $('#pdBody'); if (!box) return;
  try {
    const s = await api('GET', '/api/planday'); const pl = SET().planday || {};
    if (!s.available){ box.innerHTML = 'Planday-koblingen er ikke aktivert på serveren ennå (Restoq må ha en Planday-app: PLANDAY_CLIENT_ID).'; return; }
    box.className = 'grid'; box.style.gap = '10px';
    if (!s.connected){
      box.innerHTML = `<ol class="small" style="margin:0;padding-left:18px"><li>Logg inn i Planday som administrator og gå til <b>Innstillinger → API-tilgang</b>.</li><li>Trykk <b>Koble til app</b> og skriv inn Restoqs app-ID: <code translate="no">${esc(s.clientId || '')}</code></li><li>Godkjenn tilgangene (omsetning, avdelinger, vaktplan og stempelklokke), og kopier <b>tokenet</b> som vises for appen.</li><li>Lim inn tokenet her.</li></ol>
        <div class="row" style="flex-wrap:nowrap"><input type="text" id="pdTok" placeholder="Token fra Planday" autocomplete="off"><button class="btn primary" id="pdOn">Koble til</button></div>`;
      const on = $('#pdOn'); on.onclick = async () => { on.disabled = true; try { await api('POST', '/api/planday', {token: $('#pdTok').value}); await apiLoad(true); toast('Planday er koblet til.'); loadPlanday(); } catch(e){ toast(e.message || 'Kunne ikke koble til.'); on.disabled = false; } };
      return;
    }
    const inf = s.info || {}; const sel = new Set(inf.departmentIds || []);
    box.innerHTML = `<div class="note good"><div><span>Koblet til Planday siden ${fmtDL(String(inf.connectedAt || '').slice(0, 10))}.</span>${inf.lastSync ? ` <span>Sist hentet</span> <span translate="no">${new Date(inf.lastSync).toLocaleString('nb-NO')}</span>` : ''}</div></div>
      ${inf.lastError ? `<div class="note bad small"><div>${esc(inf.lastError)}</div></div>` : ''}
      ${s.punch ? `<div class="small">${s.punch === 'ok' ? '<span class="pos">✓</span> <span>Stempelklokka (faktisk jobbede timer) er koblet til.</span>' : s.punch === 'noscope' ? '<span class="pf-warn">✕</span> <span>Restoq har ikke tilgang til stempelklokka (faktisk jobbede timer).</span> <span class="muted">Restoq-appen i Planday må ha tilgangen</span> <code translate="no">punchclockshift:read</code><span class="muted">. Legg den til under Innstillinger → API-tilgang i Planday, godkjenn appen på nytt og lim inn det nye tokenet under.</span>' : '<span class="pf-warn">!</span> <span>Stempelklokka kunne ikke sjekkes nå.</span>'}</div>` : ''}
      <div class="row" style="flex-wrap:nowrap"><input type="text" id="pdTok2" placeholder="Nytt token fra Planday" autocomplete="off"><button class="btn" id="pdRe">Bytt token</button></div>
      ${(inf.departments || []).length > 1 ? `<div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Avdelinger som tas med<div class="chips">${inf.departments.map(d => `<label class="chip ${sel.has(d.id) ? 'on' : ''}"><input type="checkbox" class="pd-dep hide" value="${d.id}" ${sel.has(d.id) ? 'checked' : ''}><span translate="no">${esc(d.name)}</span></label>`).join('')}</div></div>` : ''}
      <label class="row small" style="gap:8px"><input type="checkbox" id="pdUse" ${pl.useForSales ? 'checked' : ''} style="width:20px;height:20px"> Bruk omsetningsplanen for de neste 7 dagene som forventet salg i bestillingsforslagene</label>
      <label class="f" style="max-width:260px">Andel mat av omsetningen (%)<input type="text" inputmode="numeric" id="pdShare" value="${pl.foodShare || 100}"><span class="small" style="font-weight:400">Forslagene regnes ut fra matsalg. Er drikke med i Planday-omsetningen, skriv inn matandelen, f.eks. 60.</span></label>
      <div class="row"><button class="btn" id="pdSync">↻ Hent nå</button><button class="btn danger sm" id="pdOff">Koble fra</button></div>`;
    box.querySelectorAll('.pd-dep').forEach(cb => cb.onchange = async () => { cb.closest('.chip').classList.toggle('on', cb.checked); const ids = [...box.querySelectorAll('.pd-dep:checked')].map(x => +x.value); try { await api('POST', '/api/planday', {departmentIds: ids}); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } });
    const saveOpt = async () => { const set = JSON.parse(JSON.stringify(SET())); set.planday = {...(set.planday || {}), useForSales: $('#pdUse').checked, foodShare: Math.min(100, Math.max(1, num($('#pdShare').value) || 100))}; await saveSettings(set); toast('Lagret.'); };
    $('#pdRe').onclick = async () => { const b = $('#pdRe'); b.disabled = true; try { await api('POST', '/api/planday', {token: $('#pdTok2').value}); await apiLoad(true); toast('Det nye tokenet er lagret.'); loadPlanday(); } catch(e){ toast(e.message || 'Kunne ikke bytte token.'); b.disabled = false; } };
    $('#pdUse').onchange = saveOpt; $('#pdShare').onchange = saveOpt;
    $('#pdSync').onclick = async () => { const b = $('#pdSync'); b.disabled = true; try { const r = await api('POST', '/api/planday/sync', {}); await apiLoad(true); toast(`Hentet omsetning for ${r.days} dager fra Planday.`); loadPlanday(); } catch(e){ toast(e.message || 'Kunne ikke hente.'); b.disabled = false; } };
    $('#pdOff').onclick = () => confirmBox('Koble fra Planday?', 'Omsetning og plan hentes ikke lenger. Det som allerede er hentet, blir liggende.', 'Koble fra', async () => { await api('DELETE', '/api/planday'); await apiLoad(true); });
  } catch(e){ box.textContent = 'Kunne ikke hente status.'; }
}
/** Etter at en leverandør er opprettet: bilag fra «ukjente» leverandører vurderes på nytt ved neste henting. */
async function forgetUnknownInbox(){
  const st = S.ttxinbox; if (!st || !st.seen) return;
  const s2 = JSON.parse(JSON.stringify(st)); Object.keys(s2.seen).forEach(k => { if (s2.seen[k].s === 'ukjent') delete s2.seen[k]; }); delete s2.lastRun; delete s2.id;
  try { await store.put('config', 'ttxinbox', s2); } catch(e){}
}
function inboxSummary(r){
  if (!r) return '';
  const parts = [`${r.checked || 0} bilag sjekket`, `${r.imported || 0} nye fakturaer`];
  if (r.linked) parts.push(`${r.linked} koblet til eksisterende`);
  if (r.unknown) parts.push(`${r.unknown} fra leverandører som ikke er registrert`);
  if (r.ignored) parts.push(`${r.ignored} fra leverandører som ikke importeres`);
  if (r.remaining) parts.push(`${r.remaining} gjenstår (hentes neste gang)`);
  if (r.errors) parts.push(`${r.errors} kunne ikke leses`);
  return parts.join(' · ');
}
async function loadTtx(){
  const box = $('#ttxBody'); if (!box) return;
  try {
    const s = await api('GET', '/api/tripletex');
    if (!s.available){ box.innerHTML = 'Koblingen til regnskap er ikke aktivert på serveren ennå (Restoq må ha godkjent integrasjon hos Tripletex).'; return; }
    box.className = 'grid'; box.style.gap = '10px';
    const ib = S.ttxinbox || {}; const ign = ib.ignore || []; const unk = Object.values(ib.seen || {}).filter(x => x.s === 'ukjent' && x.name).reduce((m, x) => { const k = (x.orgnr || '') + '|' + x.name; m[k] = m[k] || {...x, n: 0}; m[k].n++; return m; }, {});
    box.innerHTML = s.connected ? `<div class="note good"><div><span>Koblet til regnskap (Tripletex)</span>${s.env==='test'?' <span>(testmiljø)</span>':''}${s.info?.companyName ? ` – <span translate="no">${esc(s.info.companyName)}</span>` : ''} <span>siden</span> ${fmtDL(String(s.info?.connectedAt||'').slice(0,10))}.${s.info?.ownTestAccount ? ' <span>Egen testkonto fra api-test.tripletex.tech.</span>' : ''}</div></div>
      <label class="row small" style="gap:8px"><input type="checkbox" id="ttxAuto" ${s.info?.inboxAuto === false ? '' : 'checked'} style="width:20px;height:20px"> <span>Hent fakturaer fra bilagsmottaket automatisk (fra leverandører som er registrert i Restoq)</span></label>
      <div class="small muted">${ib.lastRun ? `<span>Sist hentet</span> <span translate="no">${new Date(ib.lastRun).toLocaleString('nb-NO')}</span>${ib.lastResult ? ' · ' + esc(inboxSummary(ib.lastResult)) : ''}` : 'Ikke hentet ennå.'}</div>
      ${Object.keys(unk).length ? `<div class="small"><b>Fakturaer i bilagsmottaket fra leverandører som ikke er registrert:</b><div class="grid" style="gap:6px;margin-top:6px">${Object.values(unk).map(x => `<div class="row between"><span translate="no">${esc(x.name)}${x.orgnr ? ' · ' + esc(fmtOrg(x.orgnr)) : ''} (${x.n})</span><span class="row" style="gap:6px"><button class="btn sm" data-ttxnewsup="${esc(x.name)}" data-orgnr="${esc(x.orgnr || '')}">Opprett leverandør</button><button class="btn sm" data-ttxign="${esc(x.name)}" data-orgnr="${esc(x.orgnr || '')}">Ikke importer</button></span></div>`).join('')}</div><div class="small muted" style="margin-top:4px"><span>Når leverandøren er opprettet, hentes fakturaene deres ved neste henting.</span> <span>«Ikke importer» betyr at Restoq lar fakturaene fra leverandøren ligge i regnskapet.</span></div></div>` : ''}
      ${ign.length ? `<div class="small"><b>Importeres ikke:</b><div class="grid" style="gap:6px;margin-top:6px">${ign.map(x => `<div class="row between"><span translate="no">${esc(x.name)}${x.orgnr ? ' · ' + esc(fmtOrg(x.orgnr)) : ''}</span><button class="btn sm" data-ttxunign="${esc(x.name)}" data-orgnr="${esc(x.orgnr || '')}">Importer likevel</button></div>`).join('')}</div></div>` : ''}
      <div class="card grid" style="gap:10px;background:var(--surface2)"><h3>Kontering</h3>
        <div class="small muted">Restoq henter kontoplanen fra regnskapet. Når kategoriene er koblet til kontoer, lager Restoq kontoforslag for fakturaer som stemmer med bestilling og pakkseddel. Bilaget sendes så tilbake til bilagsmottaket med kontoforslag, eller bokføres og eventuelt legges til betaling.</div>
        <div class="small">${ACC().fetchedAt ? `<span>Kontoplan hentet</span> <span translate="no">${new Date(ACC().fetchedAt).toLocaleString('nb-NO')} · ${ACC().accounts.length}</span> <span>kontoer</span>` : 'Kontoplanen er ikke hentet ennå.'}${ACC().accounts.length ? ` · <span>${Object.keys(ACCSET().map || {}).length}</span> <span>koblinger</span>` : ''}</div>
        <div class="row"><button class="btn" id="accFetch">↻ Hent kontoplan</button>${ACC().accounts.length ? '<button class="btn primary" id="accMap">Koble kategorier til kontoer</button>' : ''}</div>
        ${ACC().accounts.length ? `<label class="f" style="max-width:420px">Standard når fakturaen konteres<select id="accMode">${POST_MODES().map(([k, n]) => `<option value="${k}" ${k === (ACCSET().defaultMode || 'inbox') ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        <label class="row small" style="gap:8px"><input type="checkbox" id="accPay" ${ACCSET().payEnabled ? 'checked' : ''} style="width:20px;height:20px"> <span>Stedet betaler leverandørfakturaer fra regnskapet (bankintegrasjon i Tripletex) – vis «Bokfør og send til betaling»</span></label>` : ''}
      </div>
      <div class="row"><button class="btn" id="ttxInbox2">↻ Hent fra bilagsmottak nå</button><button class="btn danger sm" id="ttxOff">Koble fra</button></div>`
      : `<div class="small">Lag en API-nøkkel i Tripletex: <b>Brukerinnstillinger → API-tilgang → Ny nøkkel</b>, velg applikasjonen <b>Restoq</b> og tilgang til leverandørfaktura og bilag. Lim inn nøkkelen her. (Tilleggsmodulen «Integrasjoner» må være aktiv i Tripletex.)</div>
      <details class="small" ${s.hasConsumerToken ? '' : 'open'}><summary style="cursor:pointer;font-weight:600">Testkonto fra Tripletex (api-test.tripletex.tech)</summary><div class="grid" style="gap:6px;margin-top:6px"><div class="muted">Med en gratis testkonto fra Tripletex får du både <b>consumer token</b> og <b>employee token</b> på e-post. Lim inn begge, så kobles Restoq til testselskapet ditt. Legg gjerne inn noen leverandørfakturaer i testselskapet først (bilagsmottaket), så har Restoq noe å hente.</div><input type="text" id="ttxCons" placeholder="Consumer token fra testkontoen" autocomplete="off"></div></details>
      <div class="row" style="flex-wrap:nowrap"><input type="text" id="ttxTok" placeholder="Employee token fra Tripletex" autocomplete="off"><button class="btn primary" id="ttxOn">Koble til</button></div>`;
    const on = $('#ttxOn'); if (on) on.onclick = async () => { on.disabled = true; const cons = ($('#ttxCons') || {}).value || ''; try { await api('POST', '/api/tripletex', {employeeToken: $('#ttxTok').value, ...(cons.trim() ? {consumerToken: cons.trim()} : {})}); toast('Regnskap er koblet til.'); await apiLoad(true); } catch(e){ toast(e.message || 'Kunne ikke koble til.'); on.disabled = false; } };
    const au = $('#ttxAuto'); if (au) au.onchange = async () => { try { await api('POST', '/api/tripletex', {inboxAuto: au.checked}); toast('Lagret.'); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); } };
    const ib2 = $('#ttxInbox2'); if (ib2) ib2.onclick = async () => { ib2.disabled = true; try { const r = await api('POST', '/api/tripletex/inbox', {force: true}); await apiLoad(true); toast(inboxSummary(r)); } catch(e){ toast(e.message || 'Kunne ikke hente.'); ib2.disabled = false; } };
    box.querySelectorAll('[data-ttxign],[data-ttxunign]').forEach(b => b.onclick = async () => { b.disabled = true; const on = !!b.dataset.ttxign; try { await api('POST', '/api/tripletex/inbox', {[on ? 'ignore' : 'unignore']: {name: b.dataset.ttxign || b.dataset.ttxunign, orgnr: b.dataset.orgnr}}); await apiLoad(true); toast(on ? 'Fakturaer fra leverandøren importeres ikke.' : 'Fakturaer fra leverandøren importeres igjen når leverandøren er opprettet.'); loadTtx(); } catch(e){ toast(e.message || 'Kunne ikke lagre.'); b.disabled = false; } });
    const af = $('#accFetch'); if (af) af.onclick = async () => { af.disabled = true; af.textContent = 'Henter …'; try { const r = await api('POST', '/api/accounting', {}); S.accounting = r; toast(`Hentet ${r.accounts.length} kontoer fra regnskapet.`); loadTtx(); } catch(e){ toast(e.message || 'Kunne ikke hente kontoplanen.'); af.disabled = false; af.textContent = '↻ Hent kontoplan'; } };
    const am = $('#accMap'); if (am) am.onclick = accountMapModal;
    const saveAcc = async patch => { const s2 = JSON.parse(JSON.stringify(SET())); s2.accounting = {...(s2.accounting || {}), ...patch}; await saveSettings(s2); toast('Lagret.'); loadTtx(); };
    const amd = $('#accMode'); if (amd) amd.onchange = () => saveAcc({defaultMode: amd.value});
    const ap = $('#accPay'); if (ap) ap.onchange = () => saveAcc({payEnabled: ap.checked, ...(!ap.checked && ACCSET().defaultMode === 'pay' ? {defaultMode: 'ledger'} : {})});
    box.querySelectorAll('[data-ttxnewsup]').forEach(b => b.onclick = () => supplierEditModal(null, {name: b.dataset.ttxnewsup, orgnr: b.dataset.orgnr}, async () => { await forgetUnknownInbox(); await apiLoad(true); }));
    const off = $('#ttxOff'); if (off) off.onclick = () => confirmBox('Koble fra regnskap?', 'Restoq kan ikke lenger sende eller hente fakturaer før dere kobler til på nytt.', 'Koble fra', async () => { await api('DELETE', '/api/tripletex'); await apiLoad(true); });
  } catch(e){ box.textContent = 'Kunne ikke hente status.'; }
}
async function loadKeys(){
  const box = $('#keysList'); if (!box) return;
  try {
    const j = await api('GET', '/api/keys'); box.className = '';
    box.innerHTML = j.keys.length ? `<table><thead><tr><th>Navn</th><th>Nøkkel</th><th>Laget</th><th>Sist brukt</th><th></th></tr></thead><tbody>${j.keys.map(k => `<tr><td translate="no">${esc(k.name)}</td><td class="num" translate="no">${esc(k.prefix)}…</td><td>${fmtDL(String(k.created_at).slice(0,10))}</td><td>${k.last_used_at?fmtDL(String(k.last_used_at).slice(0,10)):'–'}</td><td class="n"><button class="btn sm danger" data-kdel="${k.id}">Slett</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted small">Ingen API-nøkler.</div>';
    box.querySelectorAll('[data-kdel]').forEach(b => b.onclick = () => confirmBox('Slette API-nøkkelen?', 'Systemer som bruker nøkkelen, mister tilgangen med en gang.', 'Slett', async () => { await api('DELETE', '/api/keys/' + b.dataset.kdel); loadKeys(); }));
  } catch(e){ box.textContent = 'Kunne ikke hente nøkler.'; }
  const add = $('#kAdd'); if (add) add.onclick = () => modal(`<h3>Ny API-nøkkel</h3><label class="f">Navn (hvilket system bruker den?)<input type="text" id="kName" placeholder="f.eks. Fakturaskanner"></label><div id="kRes"></div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button><button class="btn primary" id="kOk">Lag nøkkel</button></div>`, m => {
    m.querySelector('#kOk').onclick = async () => { const r = await api('POST', '/api/keys', {name: m.querySelector('#kName').value}); m.querySelector('#kOk').classList.add('hide'); m.querySelector('#kRes').innerHTML = `<div class="note warn"><div>Kopier nøkkelen nå – den vises bare denne ene gangen:<br><code style="word-break:break-all;font-size:15px">${esc(r.key)}</code></div></div>`; loadKeys(); };
  });
}
function isoWeek(d){ const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(t.getUTCFullYear(),0,1)); return Math.ceil(((t - y0) / DAY + 1) / 7); }

/* ---------- dialoger, filer ---------- */
/* ===== Innkjøpskategorier (hovedkategori › underkategori) ===== */
const CAT_DEFAULT = [
  {name:'Mat', stocked:true, account:'', subs:[{name:'Ferskt', stor:'Kjøl'},{name:'Meieri', stor:'Kjøl'},{name:'Kjøtt og fisk', stor:'Kjøl'},{name:'Frukt og grønnsaker', stor:'Kjøl'},{name:'Garnityr', stor:'Kjøl'},{name:'Tørrvarer', stor:'Tørr'},{name:'Brød og bakst', stor:'Romtemp.'}]},
  {name:'Drikke', stocked:true, account:'', subs:[{name:'Alkoholfritt', stor:'Romtemp.'},{name:'Øl og cider', stor:'Kjøl'},{name:'Vin', stor:'Romtemp.'},{name:'Brennevin', stor:'Romtemp.'},{name:'Sirup & Mixers', stor:'Romtemp.'},{name:'Kaffe og te', stor:'Tørr'}]},
  {name:'Barutstyr & Forbruksmateriell', stocked:true, account:'', subs:[{name:'Barutstyr & Forbruksmateriell', stor:'Tørr'}]},
  {name:'Emballasje', stocked:true, account:'', subs:[{name:'Take-away', stor:'Tørr'},{name:'Folie og film', stor:'Tørr'}]},
  {name:'Rengjøring og hygiene', stocked:true, account:'', subs:[{name:'Renhold', stor:'Tørr'},{name:'Papir og hygiene', stor:'Tørr'}]},
  {name:'Driftsmateriell', stocked:true, account:'', subs:[{name:'Engangsutstyr', stor:'Tørr'},{name:'Småutstyr kjøkken og bar', stor:'Tørr'},{name:'Kontor', stor:'Tørr'}]},
  {name:'Inventar', stocked:false, account:'', subs:[{name:'Maskiner og utstyr', stor:'Romtemp.'},{name:'Møbler', stor:'Romtemp.'},{name:'Glass & Serveringsutstyr', stor:'Romtemp.'}]},
  {name:'Annet', stocked:true, account:'', subs:[{name:'Annet', stor:'Tørr'}]},
];
const FG = 'Frukt og grønnsaker';
const FG_OLD = ['Grønt', 'Frukt', 'Grønnsaker', 'Salat og urter', 'Poteter og rotgrønnsaker'];
/** Eldre oppsett: Mat › Grønt (eller en egen hovedkategori «Frukt og grønnsaker») blir Mat › Frukt og grønnsaker. */
// Endringer i standardkategoriene som legges inn én gang hos kunder med egne kategorier (merkes i settings.catsAdded).
// Sletter eller endrer kunden dem etterpå, får de være.
const NEW_GROUPS = [['Barutstyr & Forbruksmateriell', 'Drikke']];
const NEW_SUBS = [['Drikke', 'Sirup & Mixers', 'Brennevin', 'Romtemp.'], ['Mat', 'Garnityr', FG, 'Kjøl']];
const RENAMED_SUBS = [['Inventar', 'Servise og glass', 'Glass & Serveringsutstyr'], ['Rengjøring og hygiene', 'Vask og rengjøring', 'Renhold']];
const CAT_CHANGES = () => [...NEW_GROUPS.map(x => x[0]), ...NEW_SUBS.map(x => x[1]), ...RENAMED_SUBS.map(x => x[2])];
function catsMigrated(c){
  let out = c.filter(g => g.name !== FG).map(g => g.name === 'Mat' ? {...g, subs: g.subs.filter(x => x.name !== 'Fryst').map(x => x.name === 'Grønt' ? {...x, name: FG} : x)} : g);
  const mat = out.find(g => g.name === 'Mat');
  if (mat && !mat.subs.some(x => x.name === FG)){ const k = mat.subs.findIndex(x => x.name === 'Kjøtt og fisk'); mat.subs.splice(k >= 0 ? k + 1 : mat.subs.length, 0, {name: FG, stor: 'Kjøl'}); }
  // Nye underkategorier legges til én gang hos kunder som har egne kategorier. Sletter kunden dem etterpå, blir de borte.
  const seen = SET().catsAdded || [];
  NEW_GROUPS.forEach(([grp, after]) => { if (seen.includes(grp) || out.some(x => x.name === grp)) return; const def = CAT_DEFAULT.find(x => x.name === grp); const i = out.findIndex(x => x.name === after); out.splice(i >= 0 ? i + 1 : out.length, 0, JSON.parse(JSON.stringify(def))); });
  NEW_SUBS.forEach(([grp, sub, after, stor]) => { if (seen.includes(sub)) return; const g = out.find(x => x.name === grp); if (g && !g.subs.some(x => x.name === sub)){ const i = g.subs.findIndex(x => x.name === after); g.subs = g.subs.slice(); g.subs.splice(i >= 0 ? i + 1 : g.subs.length, 0, {name: sub, stor}); } });
  RENAMED_SUBS.forEach(([grp, from, to]) => { if (seen.includes(to)) return; const g = out.find(x => x.name === grp); if (g && !g.subs.some(x => x.name === to)) g.subs = g.subs.map(x => x.name === from ? {...x, name: to} : x); });
  return out;
}
let _catsSrc = null, _catsOut = null;
const CATS = () => { const c = SET().categories; if (!(Array.isArray(c) && c.length)) return CAT_DEFAULT; if (c !== _catsSrc){ _catsSrc = c; _catsOut = catsMigrated(c); } return _catsOut; };
const catLabel = (g, c) => g && c && g !== c ? `${g} › ${c}` : (c || g || 'Uten kategori');
const catOf = it => {
  // Varer lagret som Mat › Grønt (før egen hovedkategori) vises som Frukt og grønnsaker › Grønnsaker
  if ((it.group === FG || ((!it.group || it.group === 'Mat') && it.cat === 'Grønt')) && FG_OLD.concat(FG).includes(it.cat || 'Grønt') && !CATS().some(g => g.name === FG)) return {group: 'Mat', cat: FG};
  // Mat › Fryst er fjernet (frys styres av lagertypen): ny kategori ut fra varenavnet
  if (it.cat === 'Fryst' && (!it.group || it.group === 'Mat') && !CATS().some(g => g.subs.some(x => x.name === 'Fryst'))){ const g = guessCat(it.name || '', ''); return g.group === 'Mat' ? g : {group: 'Mat', cat: 'Ferskt'}; }
  if (!it.cat) return {group: '', cat: ''};
  const rn = RENAMED_SUBS.find(([g, from]) => it.cat === from && (!it.group || it.group === g));
  if (rn && !CATS().some(g => g.name === rn[0] && g.subs.some(x => x.name === rn[1])) && CATS().some(g => g.name === rn[0] && g.subs.some(x => x.name === rn[2]))) return {group: rn[0], cat: rn[2]};
  return {group: it.group || (CATS().find(g => g.subs.some(s => s.name === it.cat)) || {}).name || '', cat: it.cat};
};
const catStocked = g => (CATS().find(x => x.name === g) || {stocked:true}).stocked !== false;
const subStor = (g, c) => ((CATS().find(x => x.name === g) || {subs:[]}).subs.find(s => s.name === c) || {}).stor || '';
/** <option>er gruppert per hovedkategori. Verdi «Hoved|Under». */
function catOptions(group, cat){
  const cur = catOf({group, cat}); let found = false;
  const html = CATS().map(g => `<optgroup label="${esc(g.name)}">${g.subs.map(s => { const on = g.name === cur.group && s.name === cur.cat; if (on) found = true; return `<option value="${esc(g.name + '|' + s.name)}" ${on ? 'selected' : ''}>${esc(s.name)}</option>`; }).join('')}</optgroup>`).join('');
  return (!cat ? '<option value="" selected>– velg kategori –</option>' : found ? '' : `<option value="${esc((group || '') + '|' + cat)}" selected>${esc(catLabel(group, cat))}</option>`) + html;
}
const splitCat = v => { if (!v) return {group: '', cat: ''}; const [group, cat] = String(v).split('|'); return {group: group || '', cat: cat || group || ''}; };
const CAT_WORDS = [
  [/rørepinne|sugerør|cocktailpinne|drinkparasoll|parasoll|tannpirker|cocktailserviett|drinkspyd|engangshansk|ispose|coaster|glassbrikke|barutstyr/i, 'Barutstyr & Forbruksmateriell', 'Barutstyr & Forbruksmateriell'],
  [/\blime\b|sitron|appelsin|mynte|garnityr|cocktailbær|cocktailkirsebær|maraschino/i, 'Mat', 'Garnityr'],
  [/sirup|syrup|monin|\bmixer|tonic|ginger ?(beer|ale)|soda ?water|club soda|grenadine|bitters?\b|angostura|sour ?mix|cordial|fruktpur[ée]|bærpur[ée]|\bpur[ée]e?(r|n)?\b/i, 'Drikke', 'Sirup & Mixers'],
  [/meieri|ost\b|melk|fløte|smør|yoghurt|rømme|egg/i, 'Mat', 'Meieri'], [/kjøtt|kylling|svin|storfe|lam|bacon|pølse|fisk|laks|reke|sjømat|torsk/i, 'Mat', 'Kjøtt og fisk'],
  [/grønt|grønnsak|frukt|eple|appelsin|sitron|lime|banan|drue|bær|mango|ananas|pære|melon|kiwi|salat|isberg|rucola|spinat|urter|basilikum|persille|koriander|dill|mynte|potet|gulrot|rotgrønnsak|kålrot|rødbet|tomat|løk|agurk|sopp|paprika|brokkoli|blomkål|\bkål\b|squash|aubergine|avokado|chili|ingefær|asparges|purre/i, 'Mat', FG], 
  [/brød|bakst|bolle|brioche|bakeri|kake|baguette|surdeig/i, 'Mat', 'Brød og bakst'], [/tørr|mel\b|ris\b|pasta|sukker|krydder|olje|eddik|hermetikk|saus|nøtter|tørrvare/i, 'Mat', 'Tørrvarer'],
  [/øl\b|pils|\bipa\b|cider|lager ?øl|\bpilsner/i, 'Drikke', 'Øl og cider'], [/vin\b|rødvin|hvitvin|musserende|prosecco|champagne/i, 'Drikke', 'Vin'], [/vodka|gin\b|rom\b|whisk|likør|brennevin|tequila|akevitt/i, 'Drikke', 'Brennevin'],
  [/kaffe|espresso|\bte\b|kakao/i, 'Drikke', 'Kaffe og te'], [/drikke|brus|cola|juice|vann\b|mineralvann|energi|red bull|tonic|saft/i, 'Drikke', 'Alkoholfritt'],
  [/emballasje|take.?away|boks|beger|lokk|pose|kartong/i, 'Emballasje', 'Take-away'], [/folie|film|plastfolie|bakepapir/i, 'Emballasje', 'Folie og film'],
  [/rengjør|vask|såpe|oppvask|desinfek|klut|svamp/i, 'Rengjøring og hygiene', 'Renhold'], [/papir|serviett|tørkerull|toalett|håndkle/i, 'Rengjøring og hygiene', 'Papir og hygiene'],
  [/engangs|sugerør|hansker|pinner|bestikk.*engangs/i, 'Driftsmateriell', 'Engangsutstyr'], [/kontor|blekk|printer/i, 'Driftsmateriell', 'Kontor'],
  [/maskin|ovn|kjøleskap|fryser|oppvaskmaskin|blender|kaffemaskin|utstyr/i, 'Inventar', 'Maskiner og utstyr'], [/møbel|stol|bord\b|sofa/i, 'Inventar', 'Møbler'], [/glass|servise|tallerken|kopp|bestikk|mugge|shaker|jigger|barskje|cocktailsil/i, 'Inventar', 'Glass & Serveringsutstyr'],
];
/** Foreslår kategori fra tekst (navn, Claude-kategori) og lagertype. Finnes kategorien i oppsettet, brukes den. */
function guessCat(text, stor){
  const t = String(text || ''); const cats = CATS();
  for (const g of cats) for (const s of g.subs) if (s.name.length > 2 && new RegExp('\\b' + s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(t)) return {group: g.name, cat: s.name};
  for (const [re, g, c] of CAT_WORDS) if (re.test(t)){ const gg = cats.find(x => x.name === g); if (gg && gg.subs.some(s => s.name === c)) return {group: g, cat: c}; }
  const byStor = {Kjøl:['Mat','Ferskt'], Tørr:['Mat','Tørrvarer']}[stor];
  if (byStor){ const gg = cats.find(x => x.name === byStor[0]); if (gg && gg.subs.some(s => s.name === byStor[1])) return {group: byStor[0], cat: byStor[1]}; }
  const last = cats[cats.length - 1]; return {group: last.name, cat: last.subs[0]?.name || last.name};
}
/* ---- Forslag til kategori og lagertype. Finner Restoq ikke noe sikkert, foreslås ingenting (feltet merkes oransje). ---- */
const FROZEN_RE = /fryst|frossen|frosne|frozen|\bfrys\b|iskrem|sorbet|\bis\b(?!\s*te)|pommes|frites/i;
const storStrict = v => { const t = String(v || '').toLowerCase(); if (!t.trim()) return ''; if (/frys|frozen/.test(t)) return 'Frys'; if (/kjøl|kjol|fersk|chill/.test(t)) return 'Kjøl'; if (/rom|ambient/.test(t)) return 'Romtemp.'; if (/tørr|torr|dry/.test(t)) return 'Tørr'; return ''; };
function suggestCat(text){
  const t = String(text || ''); if (!t.trim()) return null; const cats = CATS();
  for (const g of cats) for (const x of g.subs) if (x.name.length > 2 && x.name !== 'Annet' && new RegExp('\\b' + x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(t)) return {group: g.name, cat: x.name};
  for (const [re, g, c] of CAT_WORDS) if (re.test(t)){ const gg = cats.find(x => x.name === g); if (gg && gg.subs.some(x => x.name === c)) return {group: g, cat: c}; }
  return null;
}
function suggestStor(text, cat, hint){
  if (FROZEN_RE.test(String(text || ''))) return 'Frys';
  const h = storStrict(hint); if (h) return h;
  if (cat && cat.cat){ const st = subStor(cat.group, cat.cat); if (st) return st; }
  if (/\b(fersk|kjølt)\b/i.test(String(text || ''))) return 'Kjøl';
  return '';
}
/** Kategori og lagertype fra varenavn (og evt. Claudes forslag fra fakturaen). Tomme felt = ikke tydet. */
function suggestCS(text, storHint){ const c = suggestCat(text); return {group: c ? c.group : '', cat: c ? c.cat : '', stor: suggestStor(text, c, storHint)}; }
/** Foreslå kategori og lagertype mens varenavnet skrives – til brukeren selv har valgt. */
function bindSuggest(scope, nameSel, catSel, storSel){
  const n = scope.querySelector(nameSel), c = scope.querySelector(catSel), st = scope.querySelector(storSel); if (!n) return;
  [c, st].forEach(el => el && el.addEventListener('change', e => { if (e.isTrusted) el.dataset.touched = '1'; }));
  const run = () => { const cs = suggestCS(n.value, ''); if (c && !c.dataset.touched) c.value = cs.cat ? cs.group + '|' + cs.cat : ''; if (st && !st.dataset.touched) st.value = cs.stor; };
  n.addEventListener('input', run); if (n.value) run();
}
const storOptions = cur => (STORES.includes(cur) ? '' : '<option value="" selected>– velg lager –</option>') + STORES.map(x => `<option value="${x}" ${cur === x ? 'selected' : ''}>${x}</option>`).join('');
/** Når underkategori velges, settes lagertype i samme rad/skjema. */
/** Kategori og lagertype er uavhengige: å bytte kategori endrer ikke lagertypen. (Beholdt for kompatibilitet.) */
function bindCatStor(scope, catSel, storSel){}
function categoriesModal(onSaved){
  let cats = JSON.parse(JSON.stringify(CATS()));
  const draw = m => {
    m.querySelector('#ctList').innerHTML = cats.map((g, gi) => `<div class="card catcard" data-g="${gi}"><div class="row" style="gap:8px;align-items:end"><label class="f" style="flex:2">Hovedkategori<input class="ct-g" value="${esc(g.name)}"></label><label class="f" style="flex:1">Konto i regnskap (valgfritt)<input class="ct-acc" value="${esc(g.account||'')}" placeholder="f.eks. 4300"></label><label class="row small" style="gap:6px;font-weight:600"><input type="checkbox" class="ct-st" ${g.stocked !== false ? 'checked' : ''} style="width:20px;height:20px"> Telles og bestilles</label><button class="btn sm danger ct-gdel" aria-label="Fjern hovedkategori">×</button></div>
      <div class="grid" style="gap:6px;margin-top:8px">${g.subs.map((s, si) => `<div class="row ct-sub" data-s="${si}" style="gap:6px;flex-wrap:nowrap"><span class="muted">›</span><input class="ct-s" value="${esc(s.name)}" style="flex:2"><select class="ct-stor" style="width:auto">${['', ...STORES].map(x => `<option value="${x}" ${s.stor === x ? 'selected' : ''}>${x || '– lager –'}</option>`).join('')}</select><button class="btn sm danger ct-sdel" aria-label="Fjern underkategori">×</button></div>`).join('')}<div><button class="btn sm ct-sadd">+ Underkategori</button></div></div></div>`).join('');
    const read = () => { cats = [...m.querySelectorAll('.catcard')].map(c => ({name: c.querySelector('.ct-g').value.trim(), account: c.querySelector('.ct-acc').value.trim(), stocked: c.querySelector('.ct-st').checked, subs: [...c.querySelectorAll('.ct-sub')].map(r => ({name: r.querySelector('.ct-s').value.trim(), stor: r.querySelector('.ct-stor').value})).filter(s => s.name)})).filter(g => g.name); };
    m._read = read;
    m.querySelectorAll('.ct-gdel').forEach(b => b.onclick = () => { read(); cats.splice(+b.closest('.catcard').dataset.g, 1); draw(m); });
    m.querySelectorAll('.ct-sdel').forEach(b => b.onclick = () => { read(); cats[+b.closest('.catcard').dataset.g].subs.splice(+b.closest('.ct-sub').dataset.s, 1); draw(m); });
    m.querySelectorAll('.ct-sadd').forEach(b => b.onclick = () => { read(); cats[+b.closest('.catcard').dataset.g].subs.push({name:'', stor:''}); draw(m); });
  };
  modal(`<h3>Kategorier for innkjøp</h3><div class="small muted">Hovedkategorier (f.eks. mat, drikke, inventar, driftsmateriell) med underkategorier (f.eks. ferskt, meieri, tørrvarer). Underkategorien kan ha en lagertype som brukes som forslag for nye varer. Å bytte kategori på en vare endrer ikke lagertypen. Kategorier som ikke «telles og bestilles» (f.eks. inventar) får ikke bestillingsforslag.</div>${S.canManage ? '' : '<div class="note warn small">Bare administrator kan endre kategoriene.</div>'}
    <div id="ctList" class="grid" style="gap:10px"></div>
    <div class="row between"><div class="row"><button class="btn sm" id="ctAdd">+ Hovedkategori</button><button class="btn sm" id="ctDef">Tilbakestill til standard</button></div><div class="row"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="ctOk" ${roM()}>Lagre kategorier</button></div></div>`, m => {
    draw(m);
    m.querySelector('#ctAdd').onclick = () => { m._read(); cats.push({name:'', stocked:true, account:'', subs:[{name:'', stor:''}]}); draw(m); };
    m.querySelector('#ctDef').onclick = () => { cats = JSON.parse(JSON.stringify(CAT_DEFAULT)); draw(m); };
    m.querySelector('#ctOk').onclick = async () => { m._read(); if (!cats.length){ toast('Legg inn minst én kategori.'); return; } cats.forEach(g => { if (!g.subs.length) g.subs = [{name: g.name, stor:''}]; }); const s = JSON.parse(JSON.stringify(SET())); s.categories = cats; s.catsAdded = [...new Set([...(s.catsAdded || []), ...CAT_CHANGES()])]; await saveSettings(s); closeModal(); toast('Kategoriene er lagret.'); onSaved ? onSaved() : render(); };
  });
}

/* ===== Leverandørregister ===== */
// Kontrollsiffer (modulus 11): org.nr (9 siffer) og norsk kontonummer (11 siffer)
function mod11ok(digits, weights){ if (digits.length !== weights.length + 1) return false; const s = weights.reduce((a, w, i) => a + w * +digits[i], 0); let k = 11 - (s % 11); if (k === 11) k = 0; if (k === 10) return false; return k === +digits[digits.length - 1]; }
const orgnrOk = v => { const d = String(v||'').replace(/\D/g,''); return d.length === 9 && mod11ok(d, [3,2,7,6,5,4,3,2]); };
const kontoOk = v => { const d = String(v||'').replace(/\D/g,''); return d.length === 11 && mod11ok(d, [5,4,3,2,7,6,5,4,3,2]); };
const fmtKonto = v => { const d = String(v||'').replace(/\D/g,''); return d.length === 11 ? `${d.slice(0,4)}.${d.slice(4,6)}.${d.slice(6)}` : String(v||''); };
const fmtOrg = v => { const d = String(v||'').replace(/\D/g,''); return d.length === 9 ? `${d.slice(0,3)} ${d.slice(3,6)} ${d.slice(6)}` : String(v||''); };
/** Betalingsmåte: faktura (standard) eller kontantleverandør – betalt med kort, utlegg eller kontant */
/** Hvordan bestillinger sendes til leverandøren */
const SUP_ORDER = [['epost','E-post'],['nettbutikk','Nettbutikk'],['telefon','Telefon']];
const supOrderVia = s => SUP_ORDER.some(p => p[0] === s?.orderVia) ? s.orderVia : (s?.shopUrl ? 'nettbutikk' : 'epost');
const SUP_PAY = [['faktura','Faktura'],['kort','Kort'],['utlegg','Utlegg'],['kontant','Kontant']];
const supPay = s => SUP_PAY.some(p => p[0] === s?.pay) ? s.pay : 'faktura';
const isCashSup = s => supPay(s) !== 'faktura';
const supPayLabel = s => isCashSup(s) ? 'Kontantleverandør · ' + SUP_PAY.find(p => p[0] === supPay(s))[1] : 'Fakturaleverandør';
const supPayPill = s => `<span class="pill ${isCashSup(s) ? 'p-cash' : 'p-inv'}">${esc(isCashSup(s) ? SUP_PAY.find(p => p[0] === supPay(s))[1] : 'Faktura')}</span>`;
/** Betalingsvalg rett i oversikten (for de som kan endre leverandører) */
const supPayPick = (c, s) => S.canManage && !isNoSup(c) ? `<select class="paypick ${isCashSup(s) ? 'p-cash' : 'p-inv'}" data-paypick="${esc(c)}" aria-label="Betaling">${SUP_PAY.map(([v, l]) => `<option value="${v}" ${supPay(s) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : supPayPill(s);
const SUP_FIELDS = [['orgnr','Org.nr.'],['address','Adresse'],['zip','Postnr.'],['city','Sted'],['bank','Kontonummer'],['iban','IBAN'],['bic','BIC/SWIFT'],['email','E-post (bestilling)'],['phone','Telefon'],['web','Nettside'],['customerNo','Vårt kundenummer']];
/** Felter som kan hentes fra en lest faktura. */
const supFromInvoice = inv => ({name: inv.supplierName || '', orgnr: inv.supplierOrgNo || '', address: inv.supplierAddress || '', zip: inv.supplierPostalCode || '', city: inv.supplierCity || '', bank: (inv.supplierBankAccount||'').replace(/\D/g,''), iban: inv.supplierIban || '', bic: inv.supplierBic || '', email: inv.supplierEmail || '', phone: inv.supplierPhone || '', web: inv.supplierWebsite || '', customerNo: inv.customerNo || '', contacts: inv.supplierContact ? [{name: inv.supplierContact, role:'', phone:'', email:''}] : []});

/** Skjema for leverandør (brukes alene og inne i fakturalesingen). Returnerer {html, bind(m) -> read()}. */
function supplierForm(s, opts = {}){
  s = {wd:[], interval:7, lead:1, safety:2, notes:'', contacts:[], ...s};
  const isNew = !opts.code;
  const chargeRow = (c, i) => (c = {...c, kind: kindFix(c.kind)}, `<div class="grid sf-charge" data-ci="${i ?? ''}" style="grid-template-columns:130px 1fr 130px auto;gap:6px;align-items:center"><select class="sf-chk">${CHARGE_KINDS.map(k => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select><input class="sf-chn" placeholder="Beskrivelse, f.eks. Frakt under 3000 kr" value="${esc(c.name||'')}"><input class="sf-cha" inputmode="decimal" placeholder="Beløp kr" value="${c.last != null ? String(c.last).replace('.', ',') : ''}"><button type="button" class="btn sm danger sf-chdel" aria-label="Fjern linje">×</button></div>${c.lastDate ? `<div class="small muted" style="margin-top:-4px">Sist ${fmtD(c.lastDate)}${c.n > 1 ? ` · ${c.n} ganger, ${kr(c.total)} totalt` : ''}${c.src ? ` · faktura <span translate="no">${esc(c.src)}</span>` : ''}</div>` : ''}`);
  const contactRow = c => `<div class="grid g4 sf-contact"><input class="sf-cn" placeholder="Navn" value="${esc(c.name||'')}"><input class="sf-cr" placeholder="Rolle, f.eks. selger" value="${esc(c.role||'')}"><input class="sf-cp" placeholder="Telefon" inputmode="tel" value="${esc(c.phone||'')}"><div class="row" style="flex-wrap:nowrap;gap:6px"><input class="sf-ce" placeholder="E-post" inputmode="email" value="${esc(c.email||'')}"><button type="button" class="btn sm danger sf-cdel" aria-label="Fjern kontaktperson">×</button></div></div>`;
  const html = `<div class="supform grid" style="gap:12px">
    <div class="grid g3">${isNew ? `<label class="f">Kode (2–4 tegn)<input class="sf-code" maxlength="4" value="${esc(opts.suggestCode||'')}" placeholder="f.eks. ASKO"></label>` : ''}<label class="f" style="${isNew?'':'grid-column:span 2'}">Navn<input class="sf-name" value="${esc(s.name||'')}"></label><label class="f">Org.nr.<input class="sf-orgnr" inputmode="numeric" value="${esc(fmtOrg(s.orgnr))}" placeholder="9 siffer – henter navn og adresse"><span class="small sf-orgchk"></span><span class="small sf-brreg"></span></label></div>
    <div class="f sf-paybox"><span>Betaling</span><div class="chips sf-pay" role="radiogroup" aria-label="Betaling">${SUP_PAY.map(([v, l]) => `<button type="button" class="chip ${supPay(s) === v ? 'on' : ''}" data-pay="${v}" role="radio" aria-checked="${supPay(s) === v}">${l}</button>`).join('')}</div><span class="small muted" style="font-weight:400">Faktura = fakturaleverandør. Kort, utlegg og kontant = kontantleverandør, trenger ikke kontonummer.</span></div>
    <div class="f sf-paybox"><span>Bestilling sendes via</span><div class="chips sf-ovia" role="radiogroup" aria-label="Bestilling sendes via">${SUP_ORDER.map(([v, l]) => `<button type="button" class="chip ${supOrderVia(s) === v ? 'on' : ''}" data-ovia="${v}" role="radio" aria-checked="${supOrderVia(s) === v}">${l}</button>`).join('')}</div><label class="f sf-shopbox" style="font-weight:600;${supOrderVia(s) === 'nettbutikk' ? '' : 'display:none'}">Adresse til nettbutikken<input class="sf-shop" inputmode="url" placeholder="https://…" value="${esc(s.shopUrl||'')}"></label><span class="small muted" style="font-weight:400">E-post: Restoq sender bestillingen som PDF og Excel til leverandørens bestillingsadresse. Nettbutikk: Restoq åpner nettbutikken og kopierer varelisten.</span></div>
    <div class="grid g3"><label class="f" style="grid-column:span 1">Adresse<input class="sf-address" value="${esc(s.address||'')}"></label><label class="f">Postnr.<input class="sf-zip" inputmode="numeric" value="${esc(s.zip||'')}"></label><label class="f">Sted<input class="sf-city" value="${esc(s.city||'')}"></label></div>
    <div class="grid g3"><label class="f">Kontonummer<input class="sf-bank" inputmode="numeric" value="${esc(fmtKonto(s.bank))}" placeholder="1234.56.78901"><span class="small sf-bankchk"></span></label><label class="f">IBAN (utenlandsk)<input class="sf-iban" value="${esc(s.iban||'')}"></label><label class="f">BIC/SWIFT<input class="sf-bic" value="${esc(s.bic||'')}"></label></div>
    <div class="grid g4"><label class="f">E-post (bestilling)<input class="sf-email" inputmode="email" value="${esc(s.email||'')}"></label><label class="f">Telefon<input class="sf-phone" inputmode="tel" value="${esc(s.phone||'')}"></label><label class="f">Nettside<input class="sf-web" value="${esc(s.web||'')}"></label><label class="f">Vårt kundenummer<input class="sf-cust" value="${esc(s.customerNo||'')}"></label></div>
    <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Kontaktpersoner<div class="sf-contacts grid" style="gap:8px">${(s.contacts||[]).map(contactRow).join('')}</div><div><button type="button" class="btn sm sf-cadd">+ Kontaktperson</button></div></div>
    <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Gebyrer og frakt <span class="small" style="font-weight:400">Legges på leverandøren og føres ikke på lager.</span><div class="sf-charges grid" style="gap:8px">${(s.charges||[]).map((c, i) => chargeRow(c, i)).join('')}</div><div><button type="button" class="btn sm sf-chadd">+ Gebyr eller frakt</button></div></div>
    <details ${isNew?'open':''}><summary style="cursor:pointer;font-weight:600">Levering og bestilling</summary>
      <div class="grid" style="gap:12px;margin-top:10px"><div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600;color:var(--muted)">Leveringsdager<div class="chips sf-wd">${[1,2,3,4,5,6,0].map(d=>`<button type="button" class="chip ${(s.wd||[]).includes(d)?'on':''}" data-d="${d}">${WD[d]}</button>`).join('')}</div></div>
      <div class="grid g3"><label class="f">Ledetid (dager)<input class="sf-lead" inputmode="decimal" value="${String(s.lead??1).replace('.',',')}"></label><label class="f">Sikkerhetsdager<input class="sf-safety" inputmode="decimal" value="${String(s.safety??2).replace('.',',')}"></label><label class="f">Minste ordre / gebyr (notat)<input class="sf-notes" value="${esc(s.notes||'')}"></label></div></div></details>
  </div>`;
  const bind = m => {
    const f = c => m.querySelector(c);
    m.querySelectorAll('.sf-ovia .chip').forEach(b => b.onclick = () => { m.querySelectorAll('.sf-ovia .chip').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); m.querySelector('.sf-shopbox').style.display = b.dataset.ovia === 'nettbutikk' ? '' : 'none'; });
    m.querySelectorAll('.sf-pay .chip').forEach(b => b.onclick = () => { m.querySelectorAll('.sf-pay .chip').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); });
    const chk = (inp, out, ok, label) => { const v = inp.value.replace(/\D/g,''); out.textContent = !v ? '' : ok(v) ? '✓ gyldig' : `✗ ugyldig ${label} (kontrollsiffer stemmer ikke)`; out.style.color = ok(v) ? 'var(--green)' : 'var(--red)'; out.style.fontWeight = '600'; };
    const oc = () => chk(f('.sf-orgnr'), f('.sf-orgchk'), orgnrOk, 'org.nr.'), bc = () => chk(f('.sf-bank'), f('.sf-bankchk'), kontoOk, 'kontonummer');
    // Gyldig org.nr.: hent navn og adresse fra Enhetsregisteret. Tomme felt fylles inn; ellers kan brukeren velge å bruke dem.
    let lastNr = '';
    const brreg = async () => {
      const nr = f('.sf-orgnr').value.replace(/\D/g,''); const out = f('.sf-brreg'); if (!out) return;
      if (!MODE_API || !orgnrOk(nr) || nr === lastNr) return; lastNr = nr;
      out.innerHTML = '<span class="spin"></span> <span>Henter fra Enhetsregisteret …</span>';
      try {
        const r = await api('GET', `/api/brreg/${nr}`);
        if (f('.sf-orgnr').value.replace(/\D/g,'') !== nr) return;
        if (!r.found){ out.innerHTML = '<span class="muted">Fant ikke org.nr. i Enhetsregisteret.</span>'; return; }
        const fill = {'.sf-name': r.name, '.sf-address': r.address, '.sf-zip': r.zip, '.sf-city': r.city, '.sf-web': r.web};
        const filled = [], differ = [];
        Object.entries(fill).forEach(([sel, v]) => { const el = f(sel); if (!el || !v) return; if (!el.value.trim()){ el.value = v; filled.push(sel); } else if (el.value.trim() !== v) differ.push(sel); });
        out.innerHTML = `<span style="color:var(--green);font-weight:600">✓</span> <span>Enhetsregisteret:</span> <b translate="no">${esc(r.name)}</b>${r.address || r.city ? `, <span translate="no">${esc([r.address, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</span>` : ''}${filled.length ? ' <span class="muted">– fylt inn.</span>' : ''}${differ.length ? ` <button type="button" class="btn sm sf-brreguse">Bruk navn og adresse herfra</button>` : ''}${r.warning ? `<div style="color:var(--red);font-weight:600">${esc(r.warning)}</div>` : ''}`;
        const ub = out.querySelector('.sf-brreguse'); if (ub) ub.onclick = () => { Object.entries(fill).forEach(([sel, v]) => { const el = f(sel); if (el && v) el.value = v; }); ub.remove(); };
        const cd = f('.sf-code'); if (cd && !cd.value.trim() && r.name) cd.value = suggestCode(r.name);
      } catch(e){ lastNr = ''; out.innerHTML = `<span class="muted">${esc(e.message || 'Kunne ikke hente fra Enhetsregisteret.')}</span>`; }
    };
    f('.sf-orgnr').oninput = () => { oc(); brreg(); }; f('.sf-bank').oninput = bc; oc(); bc();
    const bindDel = () => m.querySelectorAll('.sf-cdel').forEach(b => b.onclick = () => b.closest('.sf-contact').remove());
    f('.sf-cadd').onclick = () => { f('.sf-contacts').insertAdjacentHTML('beforeend', contactRow({})); bindDel(); }; bindDel();
    const bindChDel = () => m.querySelectorAll('.sf-chdel').forEach(b => b.onclick = () => { const r = b.closest('.sf-charge'); if (r.nextElementSibling && r.nextElementSibling.classList.contains('muted')) r.nextElementSibling.remove(); r.remove(); });
    f('.sf-chadd').onclick = () => { f('.sf-charges').insertAdjacentHTML('beforeend', chargeRow({kind:'Frakt'})); bindChDel(); }; bindChDel();
    const wd = new Set(s.wd || []); m.querySelectorAll('.sf-wd .chip').forEach(b => b.onclick = () => { const d = +b.dataset.d; wd.has(d) ? wd.delete(d) : wd.add(d); b.classList.toggle('on'); });
    return () => {
      const g = c => (f(c)?.value || '').trim();
      const days = [...wd].sort((a,b)=>((a+6)%7)-((b+6)%7));
      const out = {...s, name: g('.sf-name'), orgnr: g('.sf-orgnr').replace(/\D/g,''), address: g('.sf-address'), zip: g('.sf-zip'), city: g('.sf-city'), bank: g('.sf-bank').replace(/\D/g,''), iban: g('.sf-iban').replace(/\s/g,'').toUpperCase(), bic: g('.sf-bic').toUpperCase(), email: g('.sf-email'), phone: g('.sf-phone'), web: g('.sf-web'), customerNo: g('.sf-cust'), pay: (m.querySelector('.sf-pay .chip.on') || {}).dataset?.pay || 'faktura', orderVia: (m.querySelector('.sf-ovia .chip.on') || {}).dataset?.ovia || 'epost', shopUrl: (m.querySelector('.sf-shop') || {}).value?.trim() || '',
        contacts: [...m.querySelectorAll('.sf-contact')].map(r => ({name: r.querySelector('.sf-cn').value.trim(), role: r.querySelector('.sf-cr').value.trim(), phone: r.querySelector('.sf-cp').value.trim(), email: r.querySelector('.sf-ce').value.trim()})).filter(c => c.name || c.phone || c.email),
        charges: [...m.querySelectorAll('.sf-charge')].map(r => { const old = r.dataset.ci !== '' ? (s.charges || [])[+r.dataset.ci] || {} : {}; const kind = r.querySelector('.sf-chk').value, name = r.querySelector('.sf-chn').value.trim(); return {...old, kind, name, key: chargeKey(kind, name), last: num(r.querySelector('.sf-cha').value)}; }).filter(c => c.name || c.last != null),
        wd: days, days: days.length ? days.map(d => WDL[d]).join(', ') : (s.days || 'Etter avtale'), interval: days.length ? Math.round(7 / days.length * 10) / 10 : (s.interval || 7), lead: num(g('.sf-lead')) ?? 1, safety: num(g('.sf-safety')) ?? 2, notes: g('.sf-notes'), fees: s.fees || ''};
      const code = isNew ? g('.sf-code').toUpperCase().replace(/[^A-ZÆØÅ0-9]/g,'') : opts.code;
      const errs = [];
      if (!out.name) errs.push('Fyll inn navn.');
      if (isNew && (code.length < 2 || SET().suppliers[code])) errs.push(code.length < 2 ? 'Koden må ha 2–4 tegn.' : 'Koden er allerede i bruk.');
      if (out.orgnr && !orgnrOk(out.orgnr)) errs.push('Org.nr. er ugyldig.');
      if (out.bank && !kontoOk(out.bank)) errs.push('Kontonummeret er ugyldig.');
      return {code, sup: out, errs};
    };
  };
  return {html, bind};
}
function suggestCode(name){
  const set = SET(); const words = normName(name).replace(/\b(AS|ASA|AB|DA|ANS|NORGE)\b/g,'').split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || 'LEV')).slice(0,4); if (base.length < 2) base = (words[0] || 'LEV').slice(0,3);
  let code = base, i = 2; while (set.suppliers[code]) code = base.slice(0,3) + i++; return code;
}
async function saveSupplier(code, sup){ const set = JSON.parse(JSON.stringify(SET())); const old = set.suppliers[code]; if (old && old.bank && sup.bank && old.bank !== sup.bank) sup.bankChanged = {from: old.bank, at: C.today, by: S.me?.name || S.me?.email || ''}; set.suppliers[code] = sup; await saveSettings(set); }
/** Slett leverandør. Varer som er koblet til, flyttes til «Uten leverandør» (beholdning og historikk beholdes). */
function deleteSupplier(code, after){
  const set0 = SET(); const s = set0.suppliers[code]; if (!s || isNoSup(code) || !S.canManage) return;
  const its = getItems().filter(i => i.sup === code && !i.removed);
  const text = its.length
    ? `${s.name} har ${its.length} ${its.length === 1 ? 'vare' : 'varer'}. Varene flyttes til «Uten leverandør» med beholdning og historikk, så du kan koble dem til en annen leverandør senere. Fakturaer som allerede er registrert, beholdes.`
    : `${s.name} slettes fra leverandørkartoteket. Fakturaer som allerede er registrert, beholdes.`;
  confirmBox('Slette leverandøren?', text, 'Slett leverandør', async () => {
    const set = JSON.parse(JSON.stringify(SET()));
    if (its.length){
      ensureNoSup(set);
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov: {}})); cfg.ov = cfg.ov || {};
      its.forEach(i => { cfg.ov[i.id] = {...(cfg.ov[i.id] || {}), sup: NO_SUP}; });
      S.itemcfg = cfg; await saveItemCfg(cfg);
    }
    delete set.suppliers[code];
    await saveSettings(set);
    toast(its.length ? `Leverandøren er slettet. ${its.length} ${its.length === 1 ? 'vare er' : 'varer er'} flyttet til «Uten leverandør».` : 'Leverandøren er slettet.');
    after ? after() : render();
  });
}
/** Sveip til venstre (berøring) for å vise «Slett»; sveip til høyre eller trykk utenfor for å lukke. */
function bindSwipeDelete(el, onDelete){
  let x0 = null, y0 = 0, dx = 0, lock = null;
  const close = () => { el.classList.remove('swiped'); el.style.removeProperty('--sx'); };
  el.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; lock = null; el.classList.add('swiping'); }, {passive: true});
  el.addEventListener('touchmove', e => {
    if (x0 == null) return; const t = e.touches[0]; const ddx = t.clientX - x0, ddy = t.clientY - y0;
    if (lock == null && (Math.abs(ddx) > 8 || Math.abs(ddy) > 8)) lock = Math.abs(ddx) > Math.abs(ddy) ? 'x' : 'y';
    if (lock !== 'x') return;
    const base = el.classList.contains('swiped') ? -96 : 0; dx = Math.max(-120, Math.min(0, base + ddx));
    el.style.setProperty('--sx', dx + 'px');
  }, {passive: true});
  el.addEventListener('touchend', () => {
    el.classList.remove('swiping'); if (x0 == null || lock !== 'x'){ x0 = null; return; } x0 = null;
    if (dx < -48){ document.querySelectorAll('.swiped').forEach(o => { if (o !== el){ o.classList.remove('swiped'); o.style.removeProperty('--sx'); } }); el.classList.add('swiped'); el.style.setProperty('--sx', '-96px'); }
    else close();
  });
  const act = el.querySelector('.swipe-act'); if (act) act.onclick = e => { e.stopPropagation(); close(); onDelete(); };
}
function supplierEditModal(code, prefill, onSaved){
  const s = code ? SET().suppliers[code] : prefill || {};
  const form = supplierForm(s, {code, suggestCode: code ? '' : suggestCode(s.name || '')});
  modal(`<h3>${code ? 'Leverandør: <span translate="no">' + esc(s.name) + '</span>' : 'Ny leverandør'}</h3>${S.canManage ? '' : '<div class="note warn small">Bare leder kan endre leverandører.</div>'}${form.html}<div class="sf-err"></div>
    <div class="row" style="justify-content:flex-end">${code && S.canManage && !isNoSup(code) ? '<button class="btn danger" id="sfDel" style="margin-right:auto">Slett leverandør</button>' : ''}<button class="btn" data-close>Avbryt</button><button class="btn primary" id="sfOk" ${roM()}>${code ? 'Lagre' : 'Opprett leverandør'}</button></div>`, m => {
    const read = form.bind(m);
    const del = m.querySelector('#sfDel'); if (del) del.onclick = () => { closeModal(); deleteSupplier(code); };
    m.querySelector('#sfOk').onclick = async () => {
      const r = read(); if (r.errs.length){ m.querySelector('.sf-err').innerHTML = `<div class="note bad small">${r.errs.map(esc).join('<br>')}</div>`; return; }
      if (code && SET().suppliers[code]?.bank && r.sup.bank && SET().suppliers[code].bank !== r.sup.bank && !confirm(`Kontonummeret endres fra ${fmtKonto(SET().suppliers[code].bank)} til ${fmtKonto(r.sup.bank)}. Har du bekreftet endringen direkte med leverandøren (ikke bare via e-post eller faktura)?`)) return;
      await saveSupplier(r.code, r.sup); closeModal(); toast(code ? 'Leverandøren er lagret.' : 'Leverandøren er opprettet.'); onSaved ? onSaved(r.code) : render();
    };
  });
}
/* ───────── Leverandørkartotek: søk på leverandør, vare, kategori, org.nr., kontaktperson; liste eller kort ───────── */
const SUP_SEARCH_NORM = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
function supHay(c, s){
  return SUP_SEARCH_NORM([c, s.name, s.orgnr, fmtOrg(s.orgnr || ''), s.address, s.zip, s.city, s.email, s.phone, s.web, s.customerNo, s.days, s.notes, supPayLabel(s),
    ...(s.contacts || []).flatMap(k => [k.name, k.role, k.email, k.phone])].filter(Boolean).join(' '));
}
function vLeverandorer(){
  const set = SET(); const items = getItems();
  const bySup = {}; items.forEach(i => (bySup[i.sup] = bySup[i.sup] || []).push(i));
  const nItems = {}; Object.keys(bySup).forEach(c => nItems[c] = bySup[c].length);
  const lastInv = {}; S.invoices.forEach(i => { if (!lastInv[i.supplier] || (i.invoiceDate||'') > lastInv[i.supplier].invoiceDate) lastInv[i.supplier] = i; });
  const all = Object.keys(set.suppliers).sort((a,b) => set.suppliers[a].name.localeCompare(set.suppliers[b].name, 'nb'));
  const catKey = i => { const c = catOf(i); return catLabel(c.group, c.cat); };
  const catsOf = c => { const n = {}; (bySup[c] || []).forEach(i => { const k = catKey(i); n[k] = (n[k] || 0) + 1; }); return Object.entries(n).sort((a,b) => b[1] - a[1]); };
  const allCats = [...new Set(items.filter(i => set.suppliers[i.sup]).map(catKey))].sort((a,b) => a.localeCompare(b, 'nb'));
  const warnOf = s => [!s.orgnr && 'mangler org.nr.', s.orgnr && !orgnrOk(s.orgnr) && 'ugyldig org.nr.', !s.bank && !s.iban && !isCashSup(s) && 'mangler kontonummer', s.bank && !kontoOk(s.bank) && 'ugyldig kontonummer'].filter(Boolean);
  // Søk: hvert ord må finnes hos leverandøren eller i en av varene (navn, varenr., kategori, lagertype)
  const toks = SUP_SEARCH_NORM(UI.supQ || '').split(/\s+/).filter(Boolean);
  if (UI.supCat && !allCats.includes(UI.supCat)) UI.supCat = '';
  const hits = {};
  const codes = all.filter(c => {
    const s = set.suppliers[c];
    if (UI.supMiss && !warnOf(s).length) return false;
    if (UI.supPay === 'faktura' && isCashSup(s)) return false;
    if (UI.supPay === 'kontant' && !isCashSup(s)) return false;
    if (UI.supPay === 'utenkontant' && isCashSup(s)) return false;
    const its = (bySup[c] || []).filter(i => !UI.supCat || catKey(i) === UI.supCat);
    if (UI.supCat && !its.length) return false;
    if (!toks.length) return true;
    const sh = supHay(c, s);
    const rest = toks.filter(t => !sh.includes(t));
    if (!rest.length) return true;
    const m = its.filter(i => { const ih = SUP_SEARCH_NORM([i.name, i.no, catKey(i), i.stor, i.unit].join(' ')); return rest.every(t => ih.includes(t)); });
    if (m.length){ hits[c] = m; return true; }
    return false;
  });
  const viewMode = (UI.supView || (innerWidth < 700 ? 'kort' : 'liste')) === 'kort' ? 'kort' : 'liste';
  let h = `<div class="row between"><div><h2>Leverandører</h2><div class="muted">Leverandørkartoteket: hvem dere kjøper fra, hva dere kjøper der, kontaktinfo, kontonummer og leveringsdager.</div></div><div class="row"><button class="btn" data-go="komigang" ${roM()}>Kom i gang-veiviser</button><button class="btn primary" id="supNew" ${roM()}>+ Ny leverandør</button></div></div>`;
  // Kartoteket er hovedsaken: «Legg til leverandører» står over bare mens det er få leverandører
  if (all.length < 3) h += supAddOptionsHtml(all.length);
  if (all.length){
    h += `<div class="card grid" style="gap:10px" data-dtour="supsearch"><div class="row" style="gap:8px;align-items:center"><input type="search" id="supQ" placeholder="Søk på leverandør, vare, varenr., kategori, org.nr., sted eller kontaktperson" value="${esc(UI.supQ || '')}" style="flex:1;min-width:220px" aria-label="Søk i leverandørkartoteket">
      ${allCats.length > 1 ? `<select id="supCat" style="width:auto;max-width:260px" aria-label="Kategori"><option value="">Alle kategorier</option>${allCats.map(k => `<option value="${esc(k)}" ${UI.supCat === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>` : ''}
      <select id="supPay" style="width:auto" aria-label="Betaling"><option value="">Alle betalingsmåter</option><option value="faktura" ${UI.supPay === 'faktura' ? 'selected' : ''}>Fakturaleverandører</option><option value="kontant" ${UI.supPay === 'kontant' ? 'selected' : ''} title="Kort, utlegg eller kontant">Kontantleverandører</option></select>
      <label class="row small" style="gap:6px;flex-wrap:nowrap"><input type="checkbox" id="supMiss" ${UI.supMiss ? 'checked' : ''}> <span>Mangler info</span></label>
      <div class="chips" role="group" aria-label="Visning"><button class="chip ${viewMode === 'liste' ? 'on' : ''}" data-supview="liste">Liste</button><button class="chip ${viewMode === 'kort' ? 'on' : ''}" data-supview="kort">Kort</button></div></div>
      <div class="small muted"><b>${codes.length}</b> <span>av</span> ${all.length} <span>leverandører</span>${toks.length && Object.keys(hits).length ? ` · <span>treff i varer hos</span> ${Object.keys(hits).length}` : ''}${UI.supQ || UI.supCat || UI.supMiss || UI.supPay ? ` · <a href="#" id="supClear">Nullstill</a>` : ''}</div></div>`;
  }
  const hitHtml = c => { const m = hits[c]; if (!m) return ''; return `<div class="sup-hits small"><span class="muted">Varer som passer:</span> ${m.slice(0, 6).map(i => `<button type="button" class="chip sm" data-item="${esc(i.id)}" translate="no">${esc(i.name)}</button>`).join(' ')}${m.length > 6 ? ` <a href="#" data-supitems="${esc(c)}">+${m.length - 6} til</a>` : ''}</div>`; };
  const card = c => { const s = set.suppliers[c]; const warn = warnOf(s); const li = lastInv[c];
    const sw = S.canManage && !isNoSup(c);
    return `${sw ? `<div class="swipe-wrap" data-swipe="${esc(c)}"><button type="button" class="swipe-act" aria-label="Slett leverandør">Slett</button>` : ''}<div class="card grid swipe-body" style="gap:8px"><div class="row between"><div><h3 translate="no">${esc(s.name)}</h3><div class="small muted">${esc(c)}${s.orgnr?' · org.nr. '+esc(fmtOrg(s.orgnr)):''}</div></div><span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" data-supedit="${esc(c)}">${S.canManage?'Rediger':'Vis'}</button>${S.canManage && !nItems[c] && !isNoSup(c) ? `<button class="btn sm danger" data-supdel="${esc(c)}" title="Leverandøren har ingen varer">Fjern</button>` : ''}</span></div>
      <dl class="kv">${s.address||s.city?`<dt>Adresse</dt><dd translate="no">${esc([s.address, [s.zip, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</dd>`:''}${s.bank||s.iban?`<dt>Konto</dt><dd>${esc(s.bank?fmtKonto(s.bank):s.iban)}${s.bankChanged?` <span class="pill p-tell">endret ${fmtD(s.bankChanged.at)}</span>`:''}</dd>`:''}${s.email||s.phone?`<dt>Bestilling</dt><dd translate="no">${[s.email&&`<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`, s.phone&&`<a href="tel:${esc(s.phone)}">${esc(s.phone)}</a>`].filter(Boolean).join(' · ')}</dd>`:''}${(s.contacts||[]).length?`<dt>Kontakt</dt><dd translate="no">${s.contacts.map(k => `${esc(k.name)}${k.role?' ('+esc(k.role)+')':''}${k.phone?' · <a href="tel:'+esc(k.phone)+'">'+esc(k.phone)+'</a>':''}${k.email?' · <a href="mailto:'+esc(k.email)+'">'+esc(k.email)+'</a>':''}`).join('<br>')}</dd>`:''}<dt>Betaling</dt><dd>${S.canManage && !isNoSup(c) ? supPayPick(c, s) + ' <span class="small muted">' + (isCashSup(s) ? 'kontantleverandør' : 'fakturaleverandør') + '</span>' : esc(supPayLabel(s))}</dd><dt>Levering</dt><dd>${esc(s.days||'Etter avtale')} · ledetid ${q(s.lead??1)} d</dd>${s.customerNo?`<dt>Kundenr.</dt><dd>${esc(s.customerNo)}</dd>`:''}${catsOf(c).length?`<dt>Kategorier</dt><dd>${catsOf(c).slice(0,4).map(([k,n]) => `<span class="chgtag">${esc(k)} (${n})</span>`).join(' ')}</dd>`:''}</dl>
      ${(s.charges||[]).length ? `<div class="small"><b>Gebyrer og frakt:</b> ${s.charges.map(ch => `<span class="chgtag">${esc(kindFix(ch.kind))}: <span translate="no">${esc(ch.name)}</span>${ch.last != null ? ' ' + kr2(ch.last) : ''}</span>`).join(' ')}</div>` : ''}
      ${hitHtml(c)}
      <div class="row small"><a href="#varer" data-supitems="${esc(c)}">${nItems[c]||0} varer</a><span class="muted">·</span><span class="muted">${li?'siste faktura '+fmtDL(li.invoiceDate):'ingen fakturaer'}</span>${warn.map(w => `<span class="pill p-tell">${esc(w)}</span>`).join('')}</div></div>${sw ? '</div>' : ''}`; };
  const row = c => { const s = set.suppliers[c]; const warn = warnOf(s); const li = lastInv[c]; const cats = catsOf(c);
    const contact = [s.email && `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`, s.phone && `<a href="tel:${esc(s.phone)}">${esc(s.phone)}</a>`, ...(s.contacts || []).slice(0, 1).map(k => esc(k.name))].filter(Boolean);
    return `<tr${S.canManage && !isNoSup(c) ? ` class="swipe-row" data-swipe="${esc(c)}"` : ''}><td><div class="iname click" data-supedit="${esc(c)}" style="cursor:pointer" translate="no">${esc(s.name)}</div><div class="isub" translate="no">${esc(c)}${s.city ? ' · ' + esc(s.city) : ''}${s.orgnr ? ' · ' + esc(fmtOrg(s.orgnr)) : ''}</div>${hitHtml(c)}</td>
      <td>${supPayPick(c, s)}</td>
      <td class="small">${cats.slice(0, 3).map(([k]) => `<span class="chgtag">${esc(k)}</span>`).join(' ')}${cats.length > 3 ? ` <span class="muted">+${cats.length - 3}</span>` : ''}</td>
      <td class="n"><a href="#varer" data-supitems="${esc(c)}">${nItems[c] || 0}</a></td>
      <td class="small">${esc(s.days || 'Etter avtale')}<div class="isub">ledetid ${q(s.lead ?? 1)} d</div></td>
      <td class="small">${li ? fmtDL(li.invoiceDate) : '<span class="muted">–</span>'}</td>
      <td class="small" translate="no">${contact.join('<br>') || '<span class="muted">–</span>'}</td>
      <td>${warn.map(w => `<span class="pill p-tell">${esc(w)}</span>`).join(' ')}</td>
      <td style="white-space:nowrap">${S.canManage && !isNoSup(c) ? `<button class="btn sm danger swipe-act swipe-only">Slett</button> ` : ''}<button class="btn sm" data-supedit="${esc(c)}">${S.canManage ? 'Rediger' : 'Vis'}</button>${S.canManage && !nItems[c] && !isNoSup(c) ? ` <button class="btn sm danger" data-supdel="${esc(c)}" title="Leverandøren har ingen varer">Fjern</button>` : ''}</td></tr>`; };
  if (!all.length) h += '<div class="card"><div class="empty">Ingen leverandører ennå. Bruk et av valgene over.</div></div>';
  else if (!codes.length) h += '<div class="card"><div class="empty">Ingen leverandører passer søket.</div></div>';
  else if (viewMode === 'kort') h += `<div class="grid g2">${codes.map(card).join('')}</div>`;
  else h += `<div class="card flush"><div class="tblwrap"><table class="sup-tab"><thead><tr><th>Leverandør</th><th>Betaling</th><th>Kategorier</th><th class="n">Varer</th><th>Levering</th><th>Siste faktura</th><th>Kontakt</th><th>Mangler</th><th></th></tr></thead><tbody>${codes.map(row).join('')}</tbody></table></div></div>`;
  if (all.length >= 3) h += supAddOptionsHtml(all.length);
  h += auditCardHtml('leverandorer');
  $('#view').innerHTML = h;
  $('#supNew').onclick = () => supplierEditModal(null, {});
  document.querySelectorAll('[data-supedit]').forEach(b => b.onclick = () => supplierEditModal(b.dataset.supedit));
  bindSupAddOptions(); bindItemRows();
  const qi2 = $('#supQ'); if (qi2) qi2.oninput = () => { UI.supQ = qi2.value; const pos = qi2.selectionStart; render(); const n = $('#supQ'); if (n){ n.focus(); n.setSelectionRange(pos, pos); } };
  const sc = $('#supCat'); if (sc) sc.onchange = () => { UI.supCat = sc.value; render(); };
  const sp = $('#supPay'); if (sp) sp.onchange = () => { UI.supPay = sp.value; render(); };
  const sm = $('#supMiss'); if (sm) sm.onchange = () => { UI.supMiss = sm.checked; render(); };
  const cl = $('#supClear'); if (cl) cl.onclick = e => { e.preventDefault(); UI.supQ = ''; UI.supCat = ''; UI.supMiss = false; UI.supPay = ''; render(); };
  document.querySelectorAll('[data-supview]').forEach(b => b.onclick = () => { UI.supView = b.dataset.supview; render(); });
  document.querySelectorAll('[data-supdel]').forEach(b => b.onclick = () => deleteSupplier(b.dataset.supdel));
  document.querySelectorAll('[data-paypick]').forEach(sel => { sel.onclick = e => e.stopPropagation(); sel.onchange = async () => { const c = sel.dataset.paypick; await saveSupplier(c, {...SET().suppliers[c], pay: sel.value}); toast(`Betaling satt til ${SUP_PAY.find(p => p[0] === sel.value)[1].toLowerCase()}.`); render(); }; });
  document.querySelectorAll('[data-swipe]').forEach(el => bindSwipeDelete(el, () => deleteSupplier(el.dataset.swipe)));
  document.querySelectorAll('[data-supitems]').forEach(a => a.onclick = e => { e.preventDefault(); UI.vSup = a.dataset.supitems; UI.vTab = 'varer'; UI.vStatus = ''; UI.vSearch = ''; go('varer'); });
}

/** Etter lesing: ny leverandør (spør om opprettelse) eller kjent leverandør (oppdater detaljer, varsle om endret kontonummer). */
function supplierCheckHtml(inv, found){
  if (!found){
    if (!S.canManage) return `<div class="note warn small">Leverandøren <b translate="no">${esc(inv.supplierName||'')}</b> finnes ikke i Restoq. Be en leder opprette den, eller velg en eksisterende.</div>`;
    return `<div class="note info small sc-ask"><div><b>Ny leverandør: <span translate="no">${esc(inv.supplierName || 'ukjent')}</span>${inv.supplierOrgNo?' ('+esc(fmtOrg(inv.supplierOrgNo))+')':''}</b><br>Finnes ikke i Restoq. Vil du opprette den? Opplysningene fra fakturaen fylles inn.<div class="row" style="margin-top:8px"><button type="button" class="btn sm primary sc-yes">Ja, opprett leverandør</button><button type="button" class="btn sm sc-no">Nei, velg en eksisterende</button></div></div></div><div class="sc-form"></div>`;
  }
  const s = SET().suppliers[found]; const fromInv = supFromInvoice(inv);
  const bankInv = fromInv.bank, ibanInv = fromInv.iban.replace(/\s/g,'').toUpperCase();
  let h = '';
  if ((bankInv && s.bank && bankInv !== s.bank) || (ibanInv && s.iban && ibanInv !== s.iban.replace(/\s/g,'').toUpperCase()))
    h += `<div class="note bad small"><div><b>⚠ Kontonummeret på fakturaen (${esc(bankInv ? fmtKonto(bankInv) : ibanInv)}) er ikke det samme som registrert for <span translate="no">${esc(s.name)}</span> (${esc(s.bank ? fmtKonto(s.bank) : s.iban)}).</b> Dette er et vanlig tegn på fakturasvindel. Bekreft kontonummeret med leverandøren på et kjent telefonnummer før fakturaen betales.</div></div>`;
  const missing = SUP_FIELDS.filter(([k]) => !s[k] && fromInv[k]).map(([k, l]) => [k, l]);
  if (missing.length && S.canManage) h += `<label class="row small" style="gap:8px"><input type="checkbox" class="sc-fill" checked style="width:20px;height:20px"> Legg til fra fakturaen hos <span translate="no">${esc(s.name)}</span>: ${missing.map(([k,l]) => esc(l.toLowerCase()) + ' ' + esc(k==='bank'?fmtKonto(fromInv[k]):k==='orgnr'?fmtOrg(fromInv[k]):fromInv[k])).join(', ')}</label>`;
  return h + `<div class="small"><a href="#leverandorer" class="sc-link">Åpne leverandøren <span translate="no">${esc(s.name)}</span></a></div>`;
}
/** Binder spørsmålet. onCreated(code) kalles når ny leverandør er lagret. Returnerer async apply(code) som lagrer valgte tillegg. */
function bindSupplierCheck(box, inv, onCreated, onDecline){
  const yes = box.querySelector('.sc-yes'), no = box.querySelector('.sc-no');
  if (yes) yes.onclick = () => {
    const pre = supFromInvoice(inv); const form = supplierForm(pre, {suggestCode: suggestCode(pre.name)});
    box.querySelector('.sc-ask').remove();
    const fb = box.querySelector('.sc-form'); fb.innerHTML = `<div class="card" style="background:var(--surface2)"><h3 style="margin-bottom:8px">Ny leverandør</h3>${form.html}<div class="sf-err"></div><div class="row" style="justify-content:flex-end;margin-top:8px"><button type="button" class="btn primary sc-save">Opprett leverandør</button></div></div>`;
    const read = form.bind(fb);
    fb.querySelector('.sc-save').onclick = async () => { const r = read(); if (r.errs.length){ fb.querySelector('.sf-err').innerHTML = `<div class="note bad small">${r.errs.map(esc).join('<br>')}</div>`; return; } await saveSupplier(r.code, r.sup); fb.innerHTML = `<div class="note good small">Leverandøren <b translate="no">${esc(r.sup.name)}</b> (${esc(r.code)}) er opprettet.</div>`; onCreated && onCreated(r.code); };
  };
  if (no) no.onclick = () => { box.querySelector('.sc-ask').remove(); onDecline && onDecline(); };
  const link = box.querySelector('.sc-link'); if (link) link.onclick = e => { e.preventDefault(); closeModal(); go('leverandorer'); };
  return async code => {
    const fill = box.querySelector('.sc-fill'); if (!fill || !fill.checked || !code) return;
    const s = {...SET().suppliers[code]}; const fromInv = supFromInvoice(inv);
    SUP_FIELDS.forEach(([k]) => { if (!s[k] && fromInv[k]) s[k] = fromInv[k]; });
    if (!(s.contacts||[]).length && fromInv.contacts.length) s.contacts = fromInv.contacts;
    await saveSupplier(code, s);
  };
}

/* ===== Samme vare hos flere leverandører ===== */
const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(ML|CL|DL|L|LTR|G|GR|KG)\b/g;
function sizeKey(name){ const out = []; String(name||'').toUpperCase().replace(/(\d),(\d)/g,'$1.$2').replace(SIZE_RE, (m, n, u) => { const v = parseFloat(n); const ml = {ML:1, CL:10, DL:100, L:1000, LTR:1000}[u]; const g = {G:1, GR:1, KG:1000}[u]; out.push(ml ? Math.round(v*ml)+'ml' : Math.round(v*g)+'g'); return m; }); return out.sort().join('+'); }
const STOP = new Set(['STK','PK','PAK','PAKKE','KRT','KARTONG','BOKS','BX','FL','FLASKE','X','KG','G','L','ML','CL','DL','LTR','GR','STYKK','STK.','ENERGY','DRINK','ORIGINAL','NORSK','IMPORT','FERSK','FRYST','SKIVET','PRESSET','AV','OG','MED','I','TIL','DS','BOX']);
const nameTokens = n => new Set(String(n||'').toUpperCase().replace(/(\d),(\d)/g,'$1.$2').replace(SIZE_RE,' ').replace(/[^A-ZÆØÅ]+/g,' ').split(' ').filter(w => w.length >= 2 && !STOP.has(w)));
function sameProduct(a, b){
  if (a.sup === b.sup) return false;
  const na = a.notSame || [], nb = b.notSame || []; if (na.includes(b.id) || nb.includes(a.id)) return false;
  if ((a.same || []).includes(b.id) || (b.same || []).includes(a.id)) return true;
  if (a.gtin && b.gtin) return String(a.gtin) === String(b.gtin);
  const ta = nameTokens(a.name), tb = nameTokens(b.name); if (!ta.size || !tb.size) return false;
  let inter = 0; ta.forEach(t => { if (tb.has(t)) inter++; });
  const jac = inter / (ta.size + tb.size - inter);
  const sa = sizeKey(a.name), sb = sizeKey(b.name);
  if (sa && sb && sa !== sb) return false;
  return jac >= 0.6 || (inter >= 2 && Math.min(ta.size, tb.size) === inter);
}
let ALT_CACHE = null, ALT_KEY = '';
function altIndex(){
  const items = getItems().filter(i => i.active !== false);
  const key = items.length + ':' + JSON.stringify(S.itemcfg?.ov ? Object.keys(S.itemcfg.ov).length : 0) + ':' + items.reduce((s,i)=>s+(i.price||0),0).toFixed(2);
  if (ALT_CACHE && ALT_KEY === key) return ALT_CACHE;
  const idx = {}; const byTok = {};
  items.forEach(i => nameTokens(i.name).forEach(t => (byTok[t] ??= []).push(i)));
  items.forEach(i => { const cand = new Set(); nameTokens(i.name).forEach(t => (byTok[t]||[]).forEach(o => cand.add(o))); (i.same||[]).forEach(id => { const o = items.find(x => x.id === id); o && cand.add(o); }); const alts = [...cand].filter(o => o.id !== i.id && sameProduct(i, o)); if (alts.length) idx[i.id] = alts; });
  ALT_CACHE = idx; ALT_KEY = key; return idx;
}
const altsFor = item => altIndex()[item.id] || (getItems().some(i => i.id === item.id) ? [] : getItems().filter(o => o.active !== false && sameProduct(item, o)));
/** Innhold per enhet fra varenavnet: «24X250ML» = 6000 ml, «0,25L» = 250 ml, «5KG» = 5000 g. */
function contentOf(name){
  const n = String(name||'').toUpperCase().replace(/(\d),(\d)/g,'$1.$2');
  const conv = (v, u) => { const ml = {ML:1, CL:10, DL:100, L:1000, LTR:1000}[u]; return ml ? {dim:'ml', amt:v*ml} : {dim:'g', amt:v*({G:1, GR:1, KG:1000}[u])}; };
  let m = n.match(/(\d+)\s*[X×]\s*(\d+(?:\.\d+)?)\s*(ML|CL|DL|L|LTR|G|GR|KG)\b/);
  if (m){ const c = conv(parseFloat(m[2]), m[3]); return {dim:c.dim, amt:c.amt*parseInt(m[1]), each:c.amt, n:parseInt(m[1])}; }
  m = n.match(/(\d+(?:\.\d+)?)\s*(ML|CL|DL|L|LTR|G|GR|KG)\b/);
  if (m){ const c = conv(parseFloat(m[1]), m[2]); return {dim:c.dim, amt:c.amt, each:c.amt, n:1}; }
  return null;
}
const fmtAmt = (dim, a) => dim === 'ml' ? (a >= 1000 ? nf1.format(a/1000) + ' l' : nf0.format(a) + ' ml') : (a >= 1000 ? nf1.format(a/1000) + ' kg' : nf0.format(a) + ' g');
/** Sammenlignbar pris: andre varens pris omregnet til samme mengde som denne varen. */
function comparePrice(item, price, o){
  const a = contentOf(item.name), b = contentOf(o.name);
  if (a && b && a.dim === b.dim && a.amt > 0 && b.amt > 0 && (item.unit||'').toLowerCase() === (o.unit||'').toLowerCase()){
    const eq = o.price / b.amt * a.amt; return {eq, d: price ? (eq - price) / price * 100 : null, note: a.amt !== b.amt ? `<span translate="no">${fmtAmt(b.dim, b.amt)}${b.n > 1 ? ' (' + b.n + '×' + fmtAmt(b.dim, b.each) + ')' : ''}</span> <span>– tilsvarer</span> ${kr(eq)} <span>per</span> <span translate="no">${fmtAmt(a.dim, a.amt)}</span>` : ''};
  }
  const same = (o.unit||'').toLowerCase() === (item.unit||'').toLowerCase() && (o.pack||1) === (item.pack||1) && (!a || !b || a.amt === b.amt);
  return same ? {eq:o.price, d: price ? (o.price - price) / price * 100 : null, note:''} : {eq:null, d:null, note:'<span>annen enhet/pakning</span>'};
}
/** Kort varsel om samme vare hos andre leverandører, med pris og forskjell. */
function altNote(item, price){
  const alts = altsFor(item); if (!alts.length) return '';
  const p = price ?? item.price; const set = SET();
  return alts.map(o => { const c = comparePrice(item, p, o);
    return `<span class="altnote ${c.d != null && c.d < -2 ? 'cheaper' : ''}"><span>Kjøpes også hos</span> <b translate="no">${esc(set.suppliers[o.sup]?.name || o.sup)}</b> <span>til</span> ${kr(o.price)}<span translate="no">/${esc(o.unit)}</span>${c.note ? ' · ' + c.note : ''}${c.d != null && Math.abs(c.d) >= 0.5 ? ` (${c.d > 0 ? '+' : ''}${nf1.format(c.d)} %)` : ''}</span>`; }).join(' ');
}
/* ===== Fakturalesing med Claude og varer fra faktura ===== */
const normNo = s => String(s||'').replace(/[^A-Za-z0-9]/g,'').replace(/^0+/,'').toUpperCase();
const normName = s => String(s||'').toUpperCase().replace(/[^A-ZÆØÅ0-9]+/g,' ').trim();
const FEE_RE = /frakt|gebyr|pant|levering|transport|rabatt|miljøavgift|emballasjeavgift|småordre|drivstoff|porto|ekspedisjon/i;
/* ---- Gebyrer og frakt: egne linjer på leverandøren, ikke varer på lager ---- */
const CHARGE_KINDS = ['Frakt', 'Gebyr', 'Pant', 'Avgift', 'Rabatt', 'Annet'];
const kindFix = k => CHARGE_KINDS.includes(k) ? k : ({freight:'Frakt', fracht:'Frakt', transport:'Frakt', porte:'Frakt', fee:'Gebyr', 'gebühr':'Gebyr', 'opłata':'Gebyr', tasa:'Gebyr', deposit:'Pant', pfand:'Pant', kaucja:'Pant', 'depósito':'Pant', levy:'Avgift', abgabe:'Avgift', 'opłata środowiskowa':'Avgift', discount:'Rabatt', rabat:'Rabatt', descuento:'Rabatt', other:'Annet', sonstiges:'Annet', inne:'Annet', otros:'Annet'}[String(k || '').toLowerCase()] || 'Annet');
const chargeKind = t => { t = String(t || '').toLowerCase(); if (/frakt|transport|levering|drivstoff|porto/.test(t)) return 'Frakt'; if (/gebyr|småordre|ekspedisjon/.test(t)) return 'Gebyr'; if (/pant/.test(t)) return 'Pant'; if (/avgift/.test(t)) return 'Avgift'; if (/rabatt/.test(t)) return 'Rabatt'; return 'Annet'; };
const chargeKey = (kind, name) => kind + ':' + normName(name).replace(/[0-9.,%]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Slå sammen gebyr-/fraktlinjer inn i leverandøren. lines: [{kind, name, no, amount, date, src}] */
function mergeCharges(sup, lines){
  sup.charges = sup.charges || [];
  lines.forEach(l => {
    const key = chargeKey(l.kind, l.name); let c = sup.charges.find(x => x.key === key);
    if (!c){ c = {key, kind: l.kind, name: l.name, no: l.no || '', last: null, lastDate: '', n: 0, total: 0}; sup.charges.push(c); }
    if (l.amount != null && (!c.lastDate || (l.date || '') >= c.lastDate)){ c.last = Math.round(l.amount * 100) / 100; c.lastDate = l.date || c.lastDate; c.src = l.src || c.src; }
    c.n = (c.n || 0) + 1; c.total = Math.round(((c.total || 0) + (l.amount || 0)) * 100) / 100; if (l.no && !c.no) c.no = l.no;
  });
  return sup;
}
const chargeAmount = l => l.lineTotal ?? (l.unitPrice != null ? l.unitPrice * (l.qty ?? 1) : null);
function matchSupplier(set, inv){
  const org = String(inv.supplierOrgNo||'').replace(/\D/g,'');
  const codes = Object.keys(set.suppliers);
  if (org.length === 9){ const c = codes.find(c => String(set.suppliers[c].orgnr||'').replace(/\D/g,'') === org); if (c) return c; }
  const n = normName(inv.supplierName).replace(/\b(AS|ASA|AB|NORGE|NORWAY|DA|ANS)\b/g,'').trim();
  if (!n) return null;
  return codes.find(c => { const s = normName(set.suppliers[c].name).replace(/\b(AS|ASA|AB|NORGE|NORWAY|DA|ANS)\b/g,'').trim(); return s && (s === n || s.includes(n) || n.includes(s)); }) || null;
}
async function createSupplierFrom(inv){
  const set = JSON.parse(JSON.stringify(SET()));
  const words = normName(inv.supplierName).replace(/\b(AS|ASA|AB|DA|ANS)\b/g,'').split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || 'LEV')).slice(0,4);
  if (base.length < 2) base = (words[0] || 'LEV').slice(0,3);
  let code = base, i = 2; while (set.suppliers[code]) code = base.slice(0,3) + i++;
  set.suppliers[code] = {name: inv.supplierName || code, orgnr: inv.supplierOrgNo || '', wd:[], days:'Etter avtale', interval:7, lead:1, safety:2, notes:'', fees:''};
  await saveSettings(set);
  return code;
}
async function readInvoiceFile(fileId){
  const r = await apiWithRecovery('POST', '/api/invoices/read', {fileId}, note => toast(note));
  return r.invoice;
}
function supplierPicker(inv, id){
  const set = SET(); const found = matchSupplier(set, inv);
  const opts = realSupCodes(set).map(c => `<option translate="no" value="${esc(c)}" ${c===found?'selected':''}>${esc(c)} – ${esc(set.suppliers[c].name)}</option>`).join('');
  return `<label class="f">Leverandør${inv.supplierName?` <span style="font-weight:400">(på fakturaen: <span translate="no">${esc(inv.supplierName)}</span>${inv.supplierOrgNo?' · '+esc(inv.supplierOrgNo):''})</span>`:''}<select id="${id}">${S.canManage && inv.supplierName ? `<option value="__new" ${found?'':'selected'}>+ Ny leverandør: ${esc(inv.supplierName)}</option>` : ''}${opts}</select></label>`;
}
async function resolveSupplier(value, inv){ return value === '__new' ? await createSupplierFrom(inv) : value; }

/** Gjennomgang av fakturalinjer: opprett nye varer og oppdater priser. */
function reviewItemsModal(sup, inv, onDone){
  const items = getItems().filter(i => i.sup === sup);
  const rows = (inv.lines || []).filter(l => l.description || l.itemNo).map((l, i) => {
    const ex = items.find(it => l.itemNo && normNo(it.no) === normNo(l.itemNo)) || items.find(it => normName(it.name) === normName(l.description));
    const price = l.unitPrice ?? (l.qty ? (l.lineTotal ?? 0) / l.qty : null);
    const changed = ex && price != null && price > 0 && Math.abs(price - (ex.price || 0)) > Math.max(0.01, (ex.price || 0) * 0.005);
    const chg = FEE_RE.test(l.description || '');
    return {i, l, ex, price, changed: changed && !chg, chg, fee: chg || (l.qty ?? 0) < 0};
  });
  const nNew = rows.filter(r => !r.ex && !r.chg), nChg = rows.filter(r => r.changed), nSame = rows.filter(r => r.ex && !r.changed && !r.chg), nFee = rows.filter(r => r.chg);
  if (!nNew.length && !nChg.length && !nFee.length){ toast(`Alle ${rows.length} varene finnes allerede med riktig pris.`); onDone && onDone(); return; }
  if (!S.canManage){ toast(`Fakturaen har ${nNew.length} nye varer og ${nChg.length} prisendringer. Be en leder opprette dem under Varer.`); onDone && onDone(); return; }
  const set = SET();
  modal(`<h3>Varer fra fakturaen</h3><div class="small muted">${esc(set.suppliers[sup]?.name || sup)}${inv.invoiceNo?' · faktura '+esc(inv.invoiceNo):''}. ${nNew.length} nye varer, ${nChg.length} prisendringer${nSame.length?`, ${nSame.length} uendret`:''}. Sjekk og juster før du lagrer – lager, kategori og holdbarhet er forslag.</div>
    ${nNew.length ? `<div class="tblwrap"><table class="rvtbl"><thead><tr><th></th><th>Varenr</th><th>Navn</th><th>Enhet</th><th class="n">Pris</th><th>Lager</th><th>Kategori</th><th class="n">Holdbarhet</th><th class="n">Pakning</th></tr></thead><tbody>${nNew.map(r => `<tr data-rv="${r.i}"><td><input type="checkbox" class="rv-on" ${r.fee?'':'checked'} style="width:20px;height:20px"></td><td><input class="rv-no" value="${esc(r.l.itemNo||'')}" placeholder="RE-…" title="Uten varenummer fra leverandøren får varen et eget Restoq-nummer (RE-000001 …)" style="width:90px"></td><td><input class="rv-name" value="${esc((r.l.description||'').toUpperCase())}" style="min-width:200px">${altNote({id:'_new', sup, name:r.l.description, unit:(r.l.unit||'stk').toLowerCase(), pack:1, gtin:r.l.gtin, price:r.price}, r.price) || ''}</td><td><input class="rv-unit" value="${esc((r.l.unit||'stk').toLowerCase())}" style="width:60px"></td><td><input class="rv-price" inputmode="decimal" value="${r.price!=null?String(Math.round(r.price*100)/100).replace('.',','):''}" style="width:80px;text-align:right"></td><td>${(() => { const cs = suggestCS((r.l.description||'') + ' ' + (r.l.category||''), r.l.storage); return `<select class="rv-stor sug">${storOptions(cs.stor)}</select></td><td><select class="rv-cat sug">${catOptions(cs.group, cs.cat)}</select>`; })()}</td><td><input class="rv-shelf" inputmode="numeric" value="${r.l.shelfDays??''}" style="width:60px;text-align:right"></td><td><input class="rv-pack" inputmode="decimal" value="1" style="width:55px;text-align:right"></td></tr>`).join('')}</tbody></table></div>${rows.some(r => !r.ex && r.fee) ? '<div class="small muted">Frakt, pant, gebyrer og kreditlinjer er ikke krysset av.</div>' : ''}` : ''}
    ${nChg.length ? `<h3 style="margin-top:6px">Nye priser</h3><div class="tblwrap"><table><thead><tr><th></th><th>Vare</th><th class="n">Nå</th><th class="n">På fakturaen</th><th class="n">Endring</th></tr></thead><tbody>${nChg.map(r => { const d = (r.price - r.ex.price) / (r.ex.price || 1) * 100; return `<tr data-rc="${r.i}"><td><input type="checkbox" class="rc-on" checked style="width:20px;height:20px"></td><td><div class="iname">${esc(r.ex.name)}</div>${altNote(r.ex, r.price)}<div class="isub">${esc(r.ex.no)} · ${esc(r.ex.unit)}${r.l.unit && normName(r.l.unit) !== normName(r.ex.unit) ? ` · <b style="color:var(--amber)">fakturert i ${esc(r.l.unit)}</b>` : ''}</div></td><td class="n">${kr(r.ex.price)}</td><td class="n"><b>${kr(r.price)}</b></td><td class="n" style="color:${d>0?'var(--red)':'var(--green)'}">${d>0?'+':''}${nf1.format(d)} %</td></tr>`; }).join('')}</tbody></table></div>` : ''}
    ${nFee.length ? `<h3 style="margin-top:6px">Gebyrer og frakt</h3><div class="small muted">Legges på leverandøren og føres ikke på lager.</div><div class="tblwrap"><table><thead><tr><th></th><th>Type</th><th>Beskrivelse</th><th class="n">Beløp</th></tr></thead><tbody>${nFee.map(r => `<tr data-rf="${r.i}"><td><input type="checkbox" class="rf-on" checked style="width:20px;height:20px"></td><td><select class="rf-kind">${CHARGE_KINDS.map(k => `<option value="${k}" ${chargeKind(r.l.description) === k ? 'selected' : ''}>${k}</option>`).join('')}</select></td><td translate="no">${esc(r.l.description || '')}</td><td class="n">${chargeAmount(r.l) != null ? kr2(chargeAmount(r.l)) : '–'}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="row" style="justify-content:flex-end"><button class="btn" id="rvSkip">Hopp over</button><button class="btn primary" id="rvOk">Lagre</button></div>`, m => {
    bindCatStor(m, '.rv-cat', '.rv-stor');
    m.querySelector('#rvSkip').onclick = () => { closeModal(); onDone && onDone(); };
    m.querySelector('#rvOk').onclick = async () => {
      const b = m.querySelector('#rvOk'); b.disabled = true;
      const cfg = JSON.parse(JSON.stringify(S.itemcfg || {ov:{}})); cfg.ov = cfg.ov || {};
      const all = getItems(); let created = 0, updated = 0; const nextRe = reNoSeq(cfg);
      m.querySelectorAll('tr[data-rv]').forEach(tr => {
        if (!tr.querySelector('.rv-on').checked) return;
        const g = c => tr.querySelector(c).value.trim();
        const name = g('.rv-name'); if (!name) return;
        const no = itemNoFor(sup, g('.rv-no'), name, cfg, nextRe);
        const id = itemIdFor(sup, no, cfg);
        if (all.find(i => i.id === id && !cfg.ov[id]?.removed) && !cfg.ov[id]?.custom) return;
        const prev = cfg.ov[id] || {};
        cfg.ov[id] = {...prev, id, custom:true, removed:false, sup, no, name, unit:g('.rv-unit')||'stk', price:num(g('.rv-price'))||0, stor:g('.rv-stor'), ...splitCat(tr.querySelector('.rv-cat').value), area:prev.area||'Kjøkken', shelf:num(g('.rv-shelf')), pack:num(g('.rv-pack'))||1, manual:prev.manual??null, active: prev.active ?? catStocked(splitCat(tr.querySelector('.rv-cat').value).group), h100:prev.h100||0, b13:prev.b13||0, b6:prev.b6||0, ndel:prev.ndel||0, last:inv.invoiceDate||C.today, gtin: (rows.find(x => x.i === +tr.dataset.rv)?.l.gtin) || prev.gtin || '', source:'faktura', priceHist:[{d:inv.invoiceDate||C.today, p:num(g('.rv-price'))||0, inv:inv.invoiceNo||''}]};
        created++;
      });
      m.querySelectorAll('tr[data-rc]').forEach(tr => {
        if (!tr.querySelector('.rc-on').checked) return;
        const r = rows.find(x => x.i === +tr.dataset.rc); const id = r.ex.id; const o = cfg.ov[id] || {};
        const hist = [...(o.priceHist || [{d:'', p:r.ex.price}]), {d:inv.invoiceDate||C.today, p:Math.round(r.price*100)/100, inv:inv.invoiceNo||''}].slice(-12);
        cfg.ov[id] = {...o, price: Math.round(r.price*100)/100, priceHist: hist, last: inv.invoiceDate || o.last};
        updated++;
      });
      const fees = [...m.querySelectorAll('tr[data-rf]')].filter(tr => tr.querySelector('.rf-on').checked).map(tr => { const r = rows.find(x => x.i === +tr.dataset.rf); return {kind: tr.querySelector('.rf-kind').value, name: (r.l.description || '').toUpperCase(), no: r.l.itemNo || '', amount: chargeAmount(r.l), date: inv.invoiceDate || C.today, src: inv.invoiceNo || ''}; });
      if (fees.length && SET().suppliers[sup]){ const set2 = JSON.parse(JSON.stringify(SET())); mergeCharges(set2.suppliers[sup], fees); await saveSettings(set2); }
      try { await saveItemCfg(cfg); closeModal(); toast(`${created} nye varer${updated?` og ${updated} nye priser`:''} er lagret.`); onDone && onDone(); }
      catch(e){ b.disabled = false; toast(e.message || 'Kunne ikke lagre.'); }
    };
  });
}

/** Legg inn varer: manuelt eller fra faktura. */
function addItemsModal(){
  modal(`<h3>Legg inn varer</h3>
    <div class="grid g2">
      <button class="pickcard" id="aiManual"><b>Skriv inn manuelt</b><span class="small muted">Én vare om gangen, med navn, pris, lager og forbruk.</span></button>
      <button class="pickcard" id="aiInvoice"><b>Fra faktura</b><span class="small muted">${S.features?.readInvoice ? 'Last opp PDF, bilde eller EHF. Restoq leser varelinjene, og du godkjenner før de lagres.' : 'Automatisk lesing er ikke satt opp ennå (ANTHROPIC_API_KEY). Du kan registrere fakturaen og linjene manuelt.'}</span></button>
    </div>
    <div class="row between"><button class="btn sm" id="aiCsv">Importer vareliste (Excel/CSV)</button><button class="btn" data-close>Lukk</button></div>`, m => {
    m.querySelector('#aiManual').onclick = () => { closeModal(); newItemModal(); };
    m.querySelector('#aiCsv').onclick = () => { closeModal(); importItemsModal(); };
    m.querySelector('#aiInvoice').onclick = () => { closeModal(); S.features?.readInvoice ? itemsFromInvoiceModal() : invoiceModal(); };
  });
}
function itemsFromInvoiceModal(){
  modal(`<h3>Varer fra faktura</h3><div class="small muted">Last opp fakturaen. Restoq leser leverandør, varelinjer og priser – det tar 10–30 sekunder.</div>
    <div class="row"><label class="btn primary" style="cursor:pointer">📎 Velg faktura (PDF, bilde eller EHF)<input type="file" id="ifFile" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.xml" class="hide"></label><span id="ifStatus" class="small muted" translate="no"></span></div>
    <div id="ifRes"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary hide" id="ifOk">Gå videre til varene</button></div>`, m => {
    let file = null, inv = null, applySup = null;
    m.querySelector('#ifFile').onchange = async e => {
      const st = m.querySelector('#ifStatus'); st.textContent = 'Laster opp …';
      file = await uploadFile(e.target); if (!file){ st.textContent = ''; return; }
      st.innerHTML = '<span class="spin"></span> Leser fakturaen …';
      try { inv = await readInvoiceFile(file.id); } catch(err){ st.textContent = ''; m.querySelector('#ifRes').innerHTML = `<div class="note bad">${esc(err.message || 'Kunne ikke lese fakturaen.')}</div>`; return; }
      st.textContent = file.name;
      m.querySelector('#ifRes').innerHTML = `<div class="note good">Fant ${inv.lines.length} linjer${inv.invoiceNo?' på faktura '+esc(inv.invoiceNo):''}${inv.invoiceDate?' datert '+fmtDL(inv.invoiceDate):''}${inv.amount!=null?' · '+kr(inv.amount)+' inkl. mva':''}.</div>
        ${inv.warnings?.length ? `<div class="note warn small">${inv.warnings.map(esc).join('<br>')}</div>` : ''}
        <label class="f">Leverandør<select id="ifSup"><option value="">– velg –</option>${realSupCodes(SET()).map(c => `<option translate="no" value="${esc(c)}" ${c===matchSupplier(SET(), inv)?'selected':''}>${esc(c)} – ${esc(SET().suppliers[c].name)}</option>`).join('')}</select></label>
        <div class="supcheck">${supplierCheckHtml(inv, matchSupplier(SET(), inv))}</div>
        <label class="row small" style="gap:8px"><input type="checkbox" id="ifReg" checked style="width:20px;height:20px"> Registrer også fakturaen for kontroll mot bestilling og varemottak</label>`;
      applySup = bindSupplierCheck(m.querySelector('#ifRes .supcheck'), inv, c => { const sel = m.querySelector('#ifSup'); sel.insertAdjacentHTML('beforeend', `<option translate="no" value="${esc(c)}">${esc(c)} – ${esc(SET().suppliers[c].name)}</option>`); sel.value = c; }, () => m.querySelector('#ifSup').focus());
      m.querySelector('#ifOk').classList.remove('hide');
    };
    m.querySelector('#ifOk').onclick = async () => {
      const b = m.querySelector('#ifOk'); b.disabled = true;
      try {
        const sup = m.querySelector('#ifSup').value;
        if (!sup){ b.disabled = false; m.querySelector('#ifRes').insertAdjacentHTML('beforeend', '<div class="note bad small">Velg leverandør, eller opprett den nye først.</div>'); return; }
        if (applySup) await applySup(sup);
        let invId = null;
        if (m.querySelector('#ifReg').checked){
          const r = await api('POST', '/api/invoices', {supplier:sup, invoiceNo:inv.invoiceNo, kid:inv.kid, invoiceDate:inv.invoiceDate||C.today, dueDate:inv.dueDate||null, orderId:null, amountExVat:inv.amountExVat, vat:inv.vat, amount:inv.amount, fileId:file.id, lines:inv.lines.map(l => ({itemNo:l.itemNo, description:l.description, qty:l.qty??0, unitPrice:l.unitPrice}))});
          invId = r.invoice.id;
        }
        closeModal(); await apiLoad(true);
        reviewItemsModal(sup, inv, async () => { if (invId){ await apiLoad(true); go('faktura'); invoiceDrawer(invId); } else render(); });
      } catch(err){ b.disabled = false; m.querySelector('#ifRes').insertAdjacentHTML('beforeend', `<div class="note bad">${esc(err.message || 'Noe gikk galt.')}</div>`); }
    };
  });
}

/** Laget for dialoger og skuffer. Lages på nytt hvis det mangler (f.eks. fjernet av en nettleserutvidelse eller oversettelse). */
function LAYER(){ let l = document.getElementById('layer'); if (!l){ l = document.createElement('div'); l.id = 'layer'; document.body.appendChild(l); } return l; }
function modal(html, bind){ LAYER().innerHTML = `<div class="modal-bg" id="mbg"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`; const m = LAYER().querySelector('.modal'); m.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal); $('#mbg').onclick = e => { if (e.target.id === 'mbg') closeModal(); }; bind && bind(m); const f = m.querySelector('input,button.primary'); f && f.focus(); }
/* ───── Tofaktorinnlogging (TOTP). Kreves for brukere med tilgang til Personal (lib/mfa.ts). ───── */
function mfaSetupFlow(onDone){
  withPassword(pw => api('POST', '/api/mfa/oppsett', {password: pw}), {}).then(j => {
    modal(`<h3>Sett opp tofaktor</h3>
      <ol class="small" style="margin:0;padding-left:18px;display:grid;gap:4px"><li>Installer en autentiseringsapp på telefonen, for eksempel Microsoft Authenticator, Google Authenticator eller 1Password.</li><li>Skann QR-koden med appen. På telefonen kan du trykke «Åpne i appen» i stedet.</li><li>Skriv inn den sekssifrede koden appen viser.</li></ol>
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div style="width:220px;max-width:70vw;background:#fff;border-radius:8px;line-height:0" class="mfa-qr">${j.qr.replace('<svg ', '<svg style="width:100%;height:auto;display:block" ')}</div>
        <div class="small" style="display:grid;gap:6px"><a class="btn sm" href="${esc(j.url)}">Åpne i appen</a><div class="muted">Eller skriv inn nøkkelen:</div><code translate="no" style="user-select:all;word-break:break-all">${esc(j.secret)}</code></div></div>
      <label class="f">Kode fra appen<input id="mfaC" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456"></label><div id="mfaE"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="mfaOk">Slå på tofaktor</button></div>`, m => {
      const inp = m.querySelector('#mfaC'); setTimeout(() => inp.focus(), 0);
      const go = async () => { const b = m.querySelector('#mfaOk'); b.disabled = true;
        try { const r = await api('POST', '/api/mfa/aktiver', {code: inp.value}); showRecoveryCodes(r.codes, onDone); }
        catch(e){ m.querySelector('#mfaE').innerHTML = `<div class="note bad small"><div>${esc(e.message || 'Feil kode.')}</div></div>`; b.disabled = false; } };
      m.querySelector('#mfaOk').onclick = go; inp.onkeydown = ev => { if (ev.key === 'Enter') go(); };
    });
  }).catch(e => { if (e && e.message && !/Avbrutt/.test(e.message)) toast(e.message); });
}
function showRecoveryCodes(codes, onDone){
  const txt = `Reservekoder for Restoq (${S.me && S.me.email || ''})\nHver kode kan brukes én gang hvis du ikke har telefonen.\n\n${codes.join('\n')}\n`;
  modal(`<h3>Lagre reservekodene</h3><div class="small muted">Har du ikke telefonen, kan du logge inn med én av disse kodene. Hver kode virker én gang. Lagre dem et trygt sted, for eksempel i passordbehandleren – de vises ikke igjen.</div>
    <pre translate="no" style="display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;font-size:15px;margin:0;padding:10px;background:var(--surface2);color:var(--ink);border-radius:8px">${codes.map(c => `<span>${esc(c)}</span>`).join('')}</pre>
    <div class="row" style="gap:8px"><button class="btn sm" id="rcCopy">Kopier</button><button class="btn sm" id="rcDl">Last ned</button></div>
    <label class="row small" style="gap:8px;align-items:flex-start"><input type="checkbox" id="rcOk" style="width:20px;height:20px"> <span>Jeg har lagret reservekodene</span></label>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" id="rcDone" disabled>Ferdig</button></div>`, m => {
    m.querySelector('#rcCopy').onclick = () => { try { navigator.clipboard.writeText(txt); toast('Kopiert.'); } catch(e){} };
    m.querySelector('#rcDl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], {type: 'text/plain'})); a.download = 'restoq-reservekoder.txt'; a.click(); };
    const ok = m.querySelector('#rcOk'), d = m.querySelector('#rcDone'); ok.onchange = () => { d.disabled = !ok.checked; };
    d.onclick = () => { closeModal(); onDone && onDone(); };
  });
}
/** Ber om kode for å bekrefte økten (Personal spør på nytt etter 12 timer) */
function mfaVerifyBox(el, onDone){
  el.innerHTML = `<div class="card grid" style="gap:10px;max-width:460px"><h3>Bekreft med tofaktorkode</h3><div class="small muted">Personal inneholder lønn, kontonummer og sykefravær. Skriv inn koden fra autentiseringsappen for å åpne det (gjelder i 12 timer på denne enheten).</div>
    <label class="f">Kode<input id="mvC" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="123456"></label><div id="mvE"></div>
    <div><button class="btn primary" id="mvOk">Åpne Personal</button></div><div class="small muted">Uten telefonen kan du bruke en reservekode. Har du ingen, kan kundens administrator nullstille tofaktor for deg.</div></div>`;
  const inp = el.querySelector('#mvC'); setTimeout(() => inp.focus(), 0);
  const go = async () => { const b = el.querySelector('#mvOk'); b.disabled = true;
    try { await api('POST', '/api/mfa/bekreft', {code: inp.value}); onDone && onDone(); }
    catch(e){ el.querySelector('#mvE').innerHTML = `<div class="note bad small"><div>${esc(e.message || 'Feil kode.')}</div></div>`; b.disabled = false; } };
  el.querySelector('#mvOk').onclick = go; inp.onkeydown = ev => { if (ev.key === 'Enter') go(); };
}
async function mfaCard(){
  const box = $('#mfaCard'); if (!box) return;
  try {
    const s = await api('GET', '/api/mfa');
    box.innerHTML = `<h3>Tofaktorinnlogging</h3>
      <div class="small muted">${s.enabled ? `Slått på. Du skriver inn en kode fra autentiseringsappen når du logger inn. <span>Reservekoder igjen:</span> ${s.recoveryLeft}.` : (s.required ? 'Du har tilgang til Personal og må sette opp tofaktor før du kan åpne det.' : 'Ekstra sikkerhet: ved innlogging skriver du også inn en kode fra en autentiseringsapp på telefonen.')}</div>
      ${s.required ? '<div class="small muted">Kreves for alle med tilgang til Personal (Kontroll, Ansatte eller Kontraktsautomat), fordi registeret har lønn, kontonummer og sykefravær.</div>' : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap">${s.enabled ? `<button class="btn sm" id="mfaNew">Nye reservekoder …</button>${s.required ? '' : '<button class="btn sm" id="mfaOff">Slå av …</button>'}` : '<button class="btn primary sm" id="mfaOn">Sett opp tofaktor</button>'}</div>`;
    const on = box.querySelector('#mfaOn'); if (on) on.onclick = () => mfaSetupFlow(() => { toast('Tofaktor er slått på.'); mfaCard(); });
    const nw = box.querySelector('#mfaNew'); if (nw) nw.onclick = () => askCode('Nye reservekoder', 'De gamle reservekodene slutter å virke. Skriv inn koden fra appen.', false, async (code) => { const r = await api('POST', '/api/mfa/reservekoder', {code}); showRecoveryCodes(r.codes, mfaCard); });
    const off = box.querySelector('#mfaOff'); if (off) off.onclick = () => askCode('Slå av tofaktor', 'Skriv inn koden fra appen og passordet ditt.', true, async (code, pw) => { await api('POST', '/api/mfa/av', {code, password: pw}); closeModal(); toast('Tofaktor er slått av.'); mfaCard(); });
  } catch(e){ box.innerHTML = '<h3>Tofaktorinnlogging</h3><div class="small muted">Kunne ikke hente status.</div>'; }
}
function askCode(title, text, withPw, run){
  modal(`<h3>${esc(title)}</h3><div class="small muted">${esc(text)}</div><label class="f">Kode fra appen<input id="acC" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>${withPw ? '<label class="f">Passord<input type="password" id="acP" autocomplete="current-password"></label>' : ''}<div id="acE"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="acOk">OK</button></div>`, m => {
    setTimeout(() => m.querySelector('#acC').focus(), 0);
    m.querySelector('#acOk').onclick = async () => { const b = m.querySelector('#acOk'); b.disabled = true;
      try { await run(m.querySelector('#acC').value, withPw ? m.querySelector('#acP').value : undefined); }
      catch(e){ m.querySelector('#acE').innerHTML = `<div class="note bad small"><div>${esc(e.message || 'Feil.')}</div></div>`; b.disabled = false; } };
  });
}
window.mfaSetupFlow = mfaSetupFlow; window.mfaVerifyBox = mfaVerifyBox;
function closeModal(){ LAYER().innerHTML = ''; }
function drawer(html, bind){ LAYER().innerHTML = `<div class="drawer-bg" id="dbg"><div class="drawer" role="dialog" aria-modal="true">${html}</div></div>`; const d = LAYER().querySelector('.drawer'); d.querySelectorAll('[data-close]').forEach(b => b.onclick = closeLayer); $('#dbg').onclick = e => { if (e.target.id === 'dbg') closeLayer(); }; bind && bind(d); }
const closeLayer = closeModal;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
/** Nullstill kontoen: krever avkrysning og passord. Brukere, logo/farger og stedets side beholdes. */
function resetAccountModal(){
  const org = (S.me && S.me.org) || 'kontoen';
  modal(`<h3>Nullstill <span translate="no">${esc(org)}</span>?</h3>
    <div class="note bad small"><div>Alt av leverandører, varer, tellinger, bestillinger, avskrivninger, fakturaer, pakksedler, innstillinger og opplastede filer slettes for alle brukere. Dette kan ikke angres.</div></div>
    <div class="small muted">Beholdes: brukere, logo og farger, og stedets side.</div>
    <label class="row small" style="gap:8px;align-items:flex-start"><input type="checkbox" id="rsInteg" style="width:20px;height:20px"> <span>Koble også fra Tripletex og Planday</span></label>
    <label class="row small" style="gap:8px;align-items:flex-start"><input type="checkbox" id="rsOk" style="width:20px;height:20px"> <span><b>Jeg forstår at alt slettes og ikke kan gjenopprettes</b></span></label>
    <label class="f">Passordet ditt til Restoq<input type="password" id="rsPw" autocomplete="current-password"></label>
    <div class="small muted">Logger du inn med Google og har ikke eget passord? <a href="/bytt-passord">Velg et passord</a>.</div>
    <div id="rsErr"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn danger" id="rsGo" disabled>Nullstill kontoen</button></div>`, m => {
    const ok = m.querySelector('#rsOk'), pw = m.querySelector('#rsPw'), btn = m.querySelector('#rsGo');
    const upd = () => { btn.disabled = !(ok.checked && pw.value.length > 0); };
    ok.onchange = upd; pw.oninput = upd; setTimeout(() => ok.focus(), 0);
    btn.onclick = async () => {
      btn.disabled = true; m.querySelector('#rsErr').innerHTML = '';
      try {
        const r = await api('POST', '/api/reset', {confirm: true, password: pw.value, integrations: m.querySelector('#rsInteg').checked});
        try { wzClearDraft(); localStorage.removeItem('ac-dispo-draft'); } catch(e){}
        WZ = null; UI.draft = {}; closeModal();
        toast(`Kontoen er nullstilt (${r.docs} oppføringer og ${r.files} filer slettet).`);
        await apiLoad(true); go('oversikt');
      } catch(e){ m.querySelector('#rsErr').innerHTML = `<div class="note bad small"><div>${esc(e.message || 'Kunne ikke nullstille kontoen.')}</div></div>`; pw.value = ''; pw.focus(); upd(); }
    };
  });
}
function confirmBox(title, text, okLabel, fn){ modal(`<h3>${esc(title)}</h3><div>${esc(text)}</div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="cfOk">${esc(okLabel)}</button></div>`, m => { m.querySelector('#cfOk').onclick = async () => { const b = m.querySelector('#cfOk'); b.disabled = true; try { await fn(); } catch(e){} closeModal(); }; }); }
function showText(title, txt){ modal(`<h3>${esc(title)}</h3><textarea rows="12" readonly>${esc(txt)}</textarea><div class="small muted">Marker teksten og kopier.</div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Lukk</button></div>`); }
const csv = rows => '﻿' + rows.map(r => r.map(v => { const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s; }).join(';')).join('\r\n');
async function download(filename, data){
  if (MODE_API){ const blob = new Blob([data], {type: /\.json$/.test(filename) ? 'application/json' : 'text/csv;charset=utf-8'}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return; }
  let dl = null; try { dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null; } catch(e){}
  if (dl){ try { await dl.save({filename, data}); return; } catch(e){ if (e && e.code && /declin|cancel|abort/i.test(e.code)) return; } }
  showText('Kopier innholdet', data.replace(/^﻿/,''));
}
window.addEventListener('beforeunload', () => { if (countDirty) flushCount(); });

/* ---------- Feilrapportering og tilbakemelding (restoq.no) ---------- */
const RECENT_ERRORS = [], FAILED_CALLS = [];
if (MODE_API){
  const origFetch = window.fetch.bind(window);
  const remember = (input, init, status) => { try { const u = new URL(typeof input === 'string' ? input : input.url, location.href); if (u.pathname === '/api/errors' || u.pathname === '/api/feedback') return; FAILED_CALLS.push({m:(init && init.method || 'GET').toUpperCase(), u:u.pathname, s:status, t:Date.now()}); if (FAILED_CALLS.length > 6) FAILED_CALLS.shift(); } catch(e){} };
  window.fetch = async (input, init) => { try { const r = await origFetch(input, init); if (!r.ok && r.status >= 500) remember(input, init, 'HTTP ' + r.status); return r; } catch(e){ if (!(e && e.name === 'AbortError')) remember(input, init, navigator.onLine ? 'nettverksfeil' : 'frakoblet'); throw e; } };
  let sent = 0; const seen = new Set();
  const report = (message, stack) => {
    message = String(message || ''); if (!message || /ResizeObserver loop|Script error\.?$|extension:\/\//i.test(message + (stack || ''))) return;
    RECENT_ERRORS.push({t:new Date().toLocaleTimeString('nb-NO'), m:message.slice(0,300)}); if (RECENT_ERRORS.length > 5) RECENT_ERRORS.shift();
    if (sent >= 5 || seen.has(message)) return; seen.add(message); sent++;
    const calls = FAILED_CALLS.filter(f => Date.now() - f.t < 30000).map(f => `${f.m} ${f.u} – ${f.s}`).join('\n');
    origFetch('/api/errors', {method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin', keepalive:true, body: JSON.stringify({message, stack: (stack || '') + (calls ? '\n\nKall som feilet:\n' + calls : ''), path: '/app#' + view})}).catch(() => {});
  };
  window.addEventListener('error', e => report(e.message, e.error && e.error.stack));
  window.addEventListener('unhandledrejection', e => { const r = e.reason || {}; if (r.code === 'auth' || r.code === 'forbidden' || r.code === 'http') return; report(r.message || String(r), r.stack); });
}
const FB_KINDS = [['feil','Noe virker ikke'],['tall','Feil tall eller forslag'],['forslag','Forslag til forbedring'],['ros','Noe som fungerer bra'],['annet','Annet']];
async function shrinkImage(file){
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); const sc = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth*sc); c.height = Math.round(img.naturalHeight*sc); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(img,0,0,c.width,c.height); return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Bildet kunne ikke leses.')), 'image/jpeg', 0.85)); }
  finally { URL.revokeObjectURL(url); }
}
function feedbackModal(){
  const shots = [];
  modal(`<h3>Gi tilbakemelding</h3><div class="small muted">Si fra om feil, rare tall eller ideer. Utviklerne får med hvilken side du er på og nettleseren din.</div>
    <div class="chips" id="fbKinds">${FB_KINDS.map(([k,l],i) => `<button class="chip ${i===0?'on':''}" data-k="${k}">${l}</button>`).join('')}</div>
    <label class="f">Hva skjedde?<textarea id="fbMsg" rows="5" maxlength="4000" placeholder="F.eks. «Forslaget for smør er 40, men vi bruker 10 i uka» eller «Lagre-knappen gjør ingenting på iPad»"></textarea></label>
    <div class="row"><label class="btn" style="cursor:pointer">📷 Legg ved skjermbilde<input type="file" id="fbImg" accept="image/png,image/jpeg,image/webp" multiple class="hide"></label><span class="small muted">Høyst 3 bilder</span></div>
    <div class="row" id="fbShots"></div><div id="fbErr"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-close>Avbryt</button><button class="btn primary" id="fbSend">Send</button></div>`, m => {
    let kind = 'feil';
    m.querySelectorAll('#fbKinds .chip').forEach(b => b.onclick = () => { kind = b.dataset.k; m.querySelectorAll('#fbKinds .chip').forEach(x => x.classList.toggle('on', x === b)); });
    const draw = () => { m.querySelector('#fbShots').innerHTML = shots.map((s,i) => `<span style="position:relative"><img src="${s.url}" alt="Skjermbilde ${i+1}" style="height:70px;border-radius:8px;border:1px solid var(--line)"><button class="btn sm danger" data-rm="${i}" style="position:absolute;top:-8px;right:-8px;min-height:26px;padding:0 8px" aria-label="Fjern bilde">×</button></span>`).join(''); m.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { URL.revokeObjectURL(shots[+b.dataset.rm].url); shots.splice(+b.dataset.rm, 1); draw(); }); };
    m.querySelector('#fbImg').onchange = async e => { for (const f of [...e.target.files].slice(0, 3 - shots.length)){ try { const blob = await shrinkImage(f); shots.push({blob, url: URL.createObjectURL(blob)}); } catch(x){ toast('Bildet kunne ikke leses.'); } } e.target.value = ''; draw(); };
    m.querySelector('#fbSend').onclick = async () => {
      const msg = m.querySelector('#fbMsg').value.trim(); if (msg.length < 3){ m.querySelector('#fbErr').innerHTML = '<div class="note bad">Skriv litt om hva du vil si fra om.</div>'; return; }
      const b = m.querySelector('#fbSend'); b.disabled = true; b.textContent = 'Sender …';
      const ctx = [`Kunde: ${S.me?.org || '–'} · rolle: ${S.me?.role || '–'}`, `Visning: ${view} · skjerm ${innerWidth}×${innerHeight}`, `Varer: ${C ? C.items.length : 0} · bestillinger: ${S.orders.length} · siste telling: ${C && C.cur ? C.cur.date : 'ingen'}`];
      if (RECENT_ERRORS.length) ctx.push('Siste feil i nettleseren:\n' + RECENT_ERRORS.map(e => `${e.t} ${e.m}`).join('\n'));
      if (FAILED_CALLS.length) ctx.push('Kall som feilet:\n' + FAILED_CALLS.map(f => `${f.m} ${f.u} – ${f.s}`).join('\n'));
      const fd = new FormData(); fd.append('kind', kind); fd.append('message', msg); fd.append('path', '/app#' + view); fd.append('context', ctx.join('\n'));
      shots.forEach((s,i) => fd.append('image', s.blob, `skjermbilde-${i+1}.jpg`));
      try { const r = await fetch('/api/feedback', {method:'POST', body:fd, credentials:'same-origin'}); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Kunne ikke sende.'); shots.forEach(s => URL.revokeObjectURL(s.url)); closeModal(); toast('Takk! Tilbakemeldingen er sendt.'); }
      catch(e){ m.querySelector('#fbErr').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; b.disabled = false; b.textContent = 'Send'; }
    };
  });
}
if (MODE_API){
  const fb = document.createElement('button'); fb.className = 'fbfloat'; fb.type = 'button'; fb.setAttribute('aria-label', 'Gi tilbakemelding'); fb.innerHTML = '<span aria-hidden="true">💬</span><span class="fbtxt"> Gi tilbakemelding</span>';
  fb.onclick = feedbackModal; document.body.appendChild(fb);
}

render();
connect();
