// Henting fra Katria (kassasystemet) uten API: Restoq logger inn på admin.katria.no som en vanlig bruker med
// innloggingen fra hvelvet, åpner dashbordet og leser dagens og gårsdagens tall (netto salg, kvitteringer, gjester,
// brutto, rabatter, mva). Katria krypterer API-svarene sine, så tallene leses fra siden slik en bruker ser dem.
// Kjøres hver time (GitHub Actions → /api/cron?bare=katria) og når administrator trykker «Hent nå».
import chromium from "@sparticuz/chromium";
import puppeteer, { type Page } from "puppeteer-core";
import { db } from "./db";
import { noteVaultUse, useVaultSecret } from "./vault";

export type KatriaDay = { date: string; net: number | null; gross: number | null; discounts: number | null; vat: number | null; tickets: number | null; guests: number | null; netLastYear: number | null; ticketsLastYear: number | null; fetchedAt: string };
export type KatriaDoc = { days: Record<string, KatriaDay>; lastRun?: string; lastOk?: string; lastError?: string | null };
const COL = "pos", ID = "katria";
const BASE = "https://admin.katria.no";
const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };

export async function getKatria(orgId: number): Promise<KatriaDoc> {
  const r = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, COL, ID])).rows[0];
  return (r?.data as KatriaDoc) ?? { days: {} };
}
async function putKatria(orgId: number, d: KatriaDoc) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, COL, ID, JSON.stringify(d)]);
}

const num = (s: string | undefined) => { if (s == null) return null; const t = s.replace(/[\s  ]/g, "").replace(/−/g, "-").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."); const n = Number(t); return Number.isFinite(n) ? n : null; };
/** Leser tallene fra dashbordets tekst (engelsk grensesnitt, som Katria viser i dag) */
export function parseKatriaText(text: string): Omit<KatriaDay, "fetchedAt"> | null {
  const t = text.replace(/\r/g, "");
  // Norsk datoformat («Showing fre. 4. des. 2026») eller engelsk («Showing Fri, Dec 4, 2026»)
  let d: string | undefined, mo: string | undefined, y: string | undefined;
  const no = /Showing\s+\S+\s+(\d{1,2})\.\s*([a-zæøå]{3})\w*\.?\s+(\d{4})/i.exec(t);
  const en = /Showing\s+\S+,?\s+([a-z]{3})\w*\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(t);
  if (no) [d, mo, y] = [no[1], no[2], no[3]]; else if (en) [d, mo, y] = [en[2], en[1], en[3]];
  if (!d || !mo || !y || !MON[mo.toLowerCase()]) return null;
  const date = `${y}-${String(MON[mo.toLowerCase()]).padStart(2, "0")}-${d.padStart(2, "0")}`;
  // Ingen salg den dagen (f.eks. «i dag» før åpning)
  if (/No sales recorded/i.test(t) && !/Net sales\s*\n(?:i\s*\n)?\s*[\d−-]/i.test(t)) return { date, net: 0, gross: 0, discounts: 0, vat: 0, tickets: 0, guests: 0, netLastYear: null, ticketsLastYear: null };
  const after = (label: string) => { const r = new RegExp(`${label}\\s*\\n(?:i\\s*\\n)?\\s*([−\\-]?\\s?[\\d\\s\\u00a0\\u202f.,]+?)\\s*(kr)?\\s*\\n`, "i").exec(t); return r ? num(r[1]) : null; };
  const lastYear = (label: string) => { const r = new RegExp(`${label}[\\s\\S]{0,120}?vs\\s+([\\d\\s\\u00a0\\u202f.,]+?)\\s*(kr)?\\s+last year`, "i").exec(t); return r ? num(r[1]) : null; };
  const disc = /Discounts\s*\n\s*[−-]?\s*([\d\s  .,]+)\s*kr/i.exec(t), vat = /VAT\s*\n\s*[−-]?\s*([\d\s  .,]+)\s*kr/i.exec(t);
  return {
    date, net: after("Net sales"), gross: after("Gross sales"), discounts: disc ? num(disc[1]) : null, vat: vat ? num(vat[1]) : null,
    tickets: after("Tickets"), guests: after("Guests"), netLastYear: lastYear("Net sales"), ticketsLastYear: lastYear("Tickets"),
  };
}

const LABELS: Record<string, string[]> = { Today: ["Today", "I dag"], Yesterday: ["Yesterday", "I går"] };
async function clickText(page: Page, text: string) {
  const names = (LABELS[text] ?? [text]).map((x) => x.toLowerCase());
  // Katria har byttet mellom knapper, faner og en nedtrekksliste for perioden. Vi leter etter et klikkbart element med
  // nøyaktig den teksten; finnes det ikke, åpnes periodevelgeren (elementet etter «PERIOD») og valget søkes i listen.
  const find = (n: string[]) => {
    const norm = (x: Element) => (x.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    const sel = 'button, [role="tab"], [role="button"], [role="option"], [role="menuitem"], [role="radio"], mat-option, mat-button-toggle, li, a, label, option';
    const hit = [...document.querySelectorAll(sel)].find((x) => n.includes(norm(x)) && (x as HTMLElement).offsetParent !== null)
      || [...document.querySelectorAll("span, div")].find((x) => x.children.length === 0 && n.includes(norm(x)) && (x as HTMLElement).offsetParent !== null && !!x.closest(sel + ', [class*="toggle"], [class*="tab"], [class*="chip"], [class*="option"], [class*="period"]'));
    if (!hit) return false;
    const opt = hit.closest("option") as HTMLOptionElement | null;
    if (opt && opt.parentElement instanceof HTMLSelectElement) { opt.parentElement.value = opt.value; opt.parentElement.dispatchEvent(new Event("change", { bubbles: true })); return true; }
    ((hit.closest('button, [role="tab"], [role="button"], [role="option"], [role="menuitem"], mat-option, a, label') || hit) as HTMLElement).click();
    return true;
  };
  await page.waitForFunction(() => /Net sales|No sales recorded|PERIOD/i.test(document.body.innerText), { timeout: 45_000 }).catch(() => {});
  let ok = await page.evaluate(find, names);
  if (!ok) {
    // Åpne periodevelgeren: det første klikkbare elementet etter teksten «PERIOD»/«Periode»
    const opened = await page.evaluate(() => {
      const all = [...document.querySelectorAll("*")];
      const lab = all.find((x) => x.children.length === 0 && /^(period|periode)$/i.test((x.textContent || "").trim()));
      if (!lab) return false;
      const after = all.slice(all.indexOf(lab) + 1).find((x) => x.matches('button, [role="button"], [role="combobox"], mat-select, select, [aria-haspopup], [class*="select"], [class*="dropdown"]'));
      if (!after) return false;
      (after as HTMLElement).click();
      after.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      return true;
    });
    if (opened) { await new Promise((r) => setTimeout(r, 1200)); ok = await page.evaluate(find, names); }
  }
  if (!ok) {
    const t = await page.evaluate(() => {
      const ctl = [...document.querySelectorAll('button, [role="tab"], [role="button"], [role="combobox"], select, mat-select, [aria-haspopup]')].map((x) => (x.textContent || "").replace(/\s+/g, " ").trim().slice(0, 25)).filter(Boolean).slice(0, 25).join(" | ");
      return `${location.pathname}; kontroller: ${ctl}`;
    });
    throw new Error(`Fant ikke perioden «${text}» i Katria (${t.slice(0, 400)}).`);
  }
}
async function readPeriod(page: Page, label: "Today" | "Yesterday", want: string) {
  const before = await page.evaluate(() => (/Showing[^\n]*/.exec(document.body.innerText) || [""])[0]);
  await clickText(page, label);
  // Vent til dashbordet har byttet periode (ny «Showing»-linje) og tallene er lastet
  await page.waitForFunction((b) => { const t = document.body.innerText; const sh = (/Showing[^\n]*/.exec(t) || [""])[0]; return !!sh && sh !== b && (/Net sales\s*\n/.test(t) || /No sales recorded/i.test(t)); }, { timeout: 20_000 }, before).catch(() => {});
  // Les til tallene er stabile og hører til riktig dato. Dashbordet bytter dato før tallene er ferdig lastet, så en
  // tidlig lesing kan gi 0 kr med gjester fra den nye dagen (det skjedde 18.12.2026 for 17.12.).
  let last: ReturnType<typeof parseKatriaText> = null;
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    const d = parseKatriaText(await page.evaluate(() => document.body.innerText));
    const sane = d && d.date === want && !(d.net === 0 && ((d.guests ?? 0) > 0 || (d.tickets ?? 0) > 0));
    if (sane && last && JSON.stringify(last) === JSON.stringify(d)) return d;
    last = sane ? d : null;
  }
  return last;
}

/** Hentinger som pågår per kunde: cron, «Hent nå» og automatisk henting deler samme kjøring (én nettleser om gangen). */
const RUNNING = new Map<number, Promise<{ days: KatriaDay[] }>>();
/** Logg inn i Katria, les i dag og i går, og lagre. Returnerer dagene som ble hentet. */
export function syncKatria(orgId: number): Promise<{ days: KatriaDay[] }> {
  const cur = RUNNING.get(orgId); if (cur) return cur;
  const p = runSync(orgId).finally(() => RUNNING.delete(orgId));
  RUNNING.set(orgId, p);
  return p;
}
export const katriaSyncing = (orgId: number) => RUNNING.has(orgId);
const osloDate = (t: string | Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date(t));
/** Er tallene gamle nok til å hentes på nytt? Mer enn en time siden sist, eller gårsdagen mangler / ble hentet før dagen var over.
 *  Etter en feil ventes det 30 minutter før neste forsøk, så en feil innlogging ikke prøves om og om igjen. */
export function katriaStale(doc: KatriaDoc, now = new Date()): boolean {
  const last = doc.lastRun ? now.getTime() - new Date(doc.lastRun).getTime() : Infinity;
  if (doc.lastError && last < 30 * 60_000) return false;
  if (last > 60 * 60_000) return true;
  const yd = osloDate(new Date(now.getTime() - 864e5));
  const y = doc.days[yd];
  return last > 10 * 60_000 && (!y || !y.fetchedAt || osloDate(y.fetchedAt) <= yd);
}
/** Starter en henting i bakgrunnen når tallene er gamle (brukes når noen åpner appen). Venter ikke på svaret. */
export function katriaAutoSync(orgId: number, doc: KatriaDoc): boolean {
  if (RUNNING.has(orgId)) return true;
  if (!katriaStale(doc)) return false;
  syncKatria(orgId).catch(() => {}); // feilen lagres i doc.lastError og vises i appen
  return true;
}
async function runSync(orgId: number): Promise<{ days: KatriaDay[] }> {
  const v = await useVaultSecret(orgId, "katria");
  if (!v) throw new Error("Legg inn Katria-innloggingen i hvelvet (Innstillinger → Hvelv).");
  const doc = await getKatria(orgId);
  doc.lastRun = new Date().toISOString();
  const browser = await puppeteer.launch({ args: [...chromium.args, "--single-process", "--no-zygote", "--lang=en-US", "--js-flags=--max-old-space-size=160", "--disable-extensions", "--mute-audio", "--no-first-run", "--disable-background-networking", "--renderer-process-limit=1"], executablePath: await chromium.executablePath(), headless: true, defaultViewport: { width: 1100, height: 800 } });
  try {
    // Katria viser nå lokalt vær i toppfeltet. I en hodeløs nettleser kan et spørsmål om posisjon bli stående ubesvart,
    // så vi gir tillatelse og setter Oslo som posisjon.
    await browser.defaultBrowserContext().overridePermissions(BASE, ["geolocation"]).catch(() => {});
    const page = await browser.newPage();
    await page.setGeolocation({ latitude: 59.9139, longitude: 10.7522 }).catch(() => {});
    const pageErrs: string[] = [];
    page.on("pageerror", (e) => { if (pageErrs.length < 3) pageErrs.push(String((e as Error)?.message ?? e).slice(0, 120)); });
    page.on("error", (e) => pageErrs.push(`siden krasjet: ${String((e as Error)?.message ?? e).slice(0, 80)}`));
    // Spar minne (serveren har lite): ikke last bilder, video eller sporing (skrifter lastes, ikoner i knappene kan være skrifter)
    await page.setRequestInterception(true);
    page.on("request", (r) => { const t = r.resourceType(); if (t === "image" || t === "media" || /google-analytics|googletagmanager|hotjar|sentry|intercom/i.test(r.url())) r.abort().catch(() => {}); else r.continue().catch(() => {}); });
    page.setDefaultTimeout(45_000);
    // Vanlig nettleser med engelsk grensesnitt (som Katria-dashbordet tolkes etter) og Oslo-tid
    await page.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-US,en;q=0.9" });
    await page.emulateTimezone("Europe/Oslo");
    await page.goto(`${BASE}/sign-in`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const sel = '#email, input[formcontrolname="email"], input[type="email"]';
    await page.waitForFunction((s) => !!document.querySelector(s) || location.pathname.startsWith("/dashboard"), { timeout: 60_000 }, sel);
    if (!page.url().includes("/dashboard")) {
      await page.type(sel, v.secret.username, { delay: 20 });
      await page.type('#password, input[formcontrolname="password"], input[type="password"]', v.secret.password, { delay: 20 });
      const filled = await page.evaluate(() => { const e = document.querySelector('#email, input[type="email"]') as HTMLInputElement | null, p = document.querySelector('#password, input[type="password"]') as HTMLInputElement | null; return { e: e?.value.length ?? 0, p: p?.value.length ?? 0 }; });
      if (!filled.e || !filled.p) throw new Error("Klarte ikke å fylle ut innloggingsskjemaet i Katria.");
      // Klikk knappen som heter «Sign in» (ikke «Sign in with passkey»)
      const clicked = await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => /^\s*(sign in|logg inn)\s*$/i.test(x.textContent || "")) as HTMLButtonElement | undefined; if (b) { b.click(); return true; } return false; });
      if (!clicked) await page.keyboard.press("Enter");
      // Følg med i opptil 60 sek og noter eventuelle feilmeldinger som dukker opp underveis (de forsvinner ofte etter noen sekunder)
      let seenErr = "";
      const until = Date.now() + 60_000;
      let ok = false;
      while (Date.now() < until) {
        const st = await page.evaluate(() => ({ path: location.pathname, text: document.body.innerText.replace(/\s+/g, " ") }));
        if (st.path.startsWith("/dashboard") || /Here's how your restaurants/i.test(st.text)) { ok = true; break; }
        const m = /[^.]{0,80}(wrong|invalid|incorrect|not found|failed|too many|locked|verify|verification|code|feil|ugyldig)[^.]{0,80}/i.exec(st.text.replace(/Forgot password\?|What's a passkey\?|No password needed\./gi, ""));
        if (m && !seenErr) seenErr = m[0].trim();
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (!ok) {
        const info = await page.evaluate(() => ({ path: location.pathname, text: document.body.innerText.replace(/\s+/g, " ").slice(0, 160) }));
        throw new Error(seenErr ? `Katria svarte: «${seenErr.slice(0, 160)}». Sjekk innloggingen i hvelvet.` : `Kom ikke inn i Katria – innloggingen ble ikke godtatt uten feilmelding (side ${info.path}, knapp ${clicked ? "klikket" : "ikke funnet"}). Sjekk e-post og passord i hvelvet.`);
      }
    }
    if (!page.url().includes("/dashboard")) await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle2" });
    // Vent til periodevelgeren («PERIOD» / «Showing …») er på plass. 19.–20.12.2026 lastet bare topplinjen (varsler og
    // sted) på serveren, uten periodevelger. Da lastes dashbordet på nytt én gang før vi gir opp.
    const hero = () => page.waitForFunction(() => /\bPERIOD\b|Showing\s/i.test(document.body.innerText), { timeout: 45_000 }).then(() => true).catch(() => false);
    if (!(await hero())) {
      await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle2", timeout: 60_000 }).catch(() => {});
      if (!(await hero())) {
        const info = await page.evaluate(() => ({ path: location.pathname, text: document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 160), mem: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0 })).catch(() => ({ path: "?", text: "", mem: 0 }));
        throw new Error(`Katria-dashbordet lastet ikke periodevelgeren (side ${info.path}; tekst: «${info.text}»${info.mem ? `; minne ${Math.round(info.mem / 1048576)} MB` : ""}${pageErrs.length ? `; feil på siden: ${pageErrs.join(" / ")}` : ""}).`);
      }
    }
    const got: KatriaDay[] = [];
    const now = new Date().toISOString();
    const todayO = osloDate(new Date()), ydO = osloDate(new Date(Date.now() - 864e5));
    for (const p of ["Yesterday", "Today"] as const) {
      const want = p === "Today" ? todayO : ydO;
      const d = await readPeriod(page, p, want);
      if (!d || d.net == null) throw new Error(`Kunne ikke lese tallene for ${p === "Today" ? "i dag" : "i går"} i Katria (tallene ble ikke ferdig lastet eller siden har endret seg).`);
      // En dag som allerede har salg, overskrives ikke med 0 kr (tegn på at tallene ikke var lastet)
      const prev = doc.days[d.date];
      if (d.net === 0 && !d.tickets && prev && (prev.net ?? 0) > 0) { got.push(prev); continue; }
      const day = { ...d, fetchedAt: now };
      doc.days[d.date] = day; got.push(day);
    }
    // Behold siste 800 dager
    const keys = Object.keys(doc.days).sort(); for (const k of keys.slice(0, Math.max(0, keys.length - 800))) delete doc.days[k];
    doc.lastOk = now; doc.lastError = null;
    await putKatria(orgId, doc);
    await noteVaultUse(orgId, v.item.id, `OK – ${got.map((g) => g.date).join(", ")}`);
    return { days: got };
  } catch (e) {
    doc.lastError = e instanceof Error ? e.message : String(e);
    await putKatria(orgId, doc);
    await noteVaultUse(orgId, v.item.id, `Feil: ${doc.lastError}`);
    throw e;
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Kunder som har Katria-innlogging i hvelvet */
export async function katriaOrgs(): Promise<number[]> {
  return (await (await db()).query("SELECT DISTINCT d.org_id FROM docs d JOIN orgs o ON o.id = d.org_id WHERE d.col = 'vault' AND d.data->>'kind' = 'katria' AND o.archived_at IS NULL")).rows.map((r) => Number(r.org_id));
}
