// Henting fra Katria (kassasystemet) uten API: Restoq logger inn på admin.katria.no som en vanlig bruker med
// innloggingen fra hvelvet, åpner dashbordet og leser dagens og gårsdagens tall (netto salg, kvitteringer, gjester,
// brutto, rabatter, mva). Katria krypterer API-svarene sine, så tallene leses fra siden slik en bruker ser dem.
// Kjøres hver natt (GitHub Actions → /api/cron?bare=katria) og når administrator trykker «Hent nå».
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
  const m = /Showing\s+\S+\s+(\d{1,2})\.\s*([a-zæøå]{3})\w*\.?\s+(\d{4})/i.exec(t);
  if (!m || !MON[m[2].toLowerCase()]) return null;
  const date = `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const after = (label: string) => { const r = new RegExp(`${label}\\s*\\n(?:i\\s*\\n)?\\s*([−\\-]?\\s?[\\d\\s\\u00a0\\u202f.,]+?)\\s*(kr)?\\s*\\n`, "i").exec(t); return r ? num(r[1]) : null; };
  const lastYear = (label: string) => { const r = new RegExp(`${label}[\\s\\S]{0,120}?vs\\s+([\\d\\s\\u00a0\\u202f.,]+?)\\s*(kr)?\\s+last year`, "i").exec(t); return r ? num(r[1]) : null; };
  const disc = /Discounts\s*\n\s*[−-]?\s*([\d\s  .,]+)\s*kr/i.exec(t), vat = /VAT\s*\n\s*[−-]?\s*([\d\s  .,]+)\s*kr/i.exec(t);
  return {
    date, net: after("Net sales"), gross: after("Gross sales"), discounts: disc ? num(disc[1]) : null, vat: vat ? num(vat[1]) : null,
    tickets: after("Tickets"), guests: after("Guests"), netLastYear: lastYear("Net sales"), ticketsLastYear: lastYear("Tickets"),
  };
}

async function clickText(page: Page, text: string) {
  const ok = await page.evaluate((t) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === t); if (b) { (b as HTMLButtonElement).click(); return true; } return false; }, text);
  if (!ok) throw new Error(`Fant ikke knappen «${text}» i Katria.`);
}
async function readPeriod(page: Page, label: "Today" | "Yesterday") {
  await clickText(page, label);
  // Vent til dashbordet viser riktig periode og tallene er lastet
  await page.waitForFunction((l) => { const t = document.body.innerText; return /Showing\s/.test(t) && /Net sales\s*\n/.test(t) && (l === "Today" || /yesterday/i.test(t)); }, { timeout: 45_000 }, label);
  await new Promise((r) => setTimeout(r, 2500));
  return parseKatriaText(await page.evaluate(() => document.body.innerText));
}

/** Logg inn i Katria, les i dag og i går, og lagre. Returnerer dagene som ble hentet. */
export async function syncKatria(orgId: number): Promise<{ days: KatriaDay[] }> {
  const v = await useVaultSecret(orgId, "katria");
  if (!v) throw new Error("Legg inn Katria-innloggingen i hvelvet (Innstillinger → Hvelv).");
  const doc = await getKatria(orgId);
  doc.lastRun = new Date().toISOString();
  const browser = await puppeteer.launch({ args: [...chromium.args, "--single-process", "--no-zygote"], executablePath: await chromium.executablePath(), headless: true, defaultViewport: { width: 1366, height: 900 } });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(45_000);
    await page.goto(`${BASE}/sign-in`, { waitUntil: "networkidle2" });
    await page.waitForSelector("#email");
    await page.type("#email", v.secret.username, { delay: 20 });
    await page.type("#password", v.secret.password, { delay: 20 });
    await page.keyboard.press("Enter");
    try {
      await page.waitForFunction(() => location.pathname.startsWith("/dashboard") || /Here's how your restaurants/i.test(document.body.innerText), { timeout: 45_000 });
    } catch {
      const msg = await page.evaluate(() => document.body.innerText.slice(0, 300));
      throw new Error(/wrong|invalid|feil|incorrect/i.test(msg) ? "Katria avviste innloggingen. Sjekk brukernavn og passord i hvelvet." : "Kom ikke inn i Katria (innloggingen svarte ikke som ventet).");
    }
    if (!page.url().includes("/dashboard")) await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle2" });
    const got: KatriaDay[] = [];
    const now = new Date().toISOString();
    for (const p of ["Yesterday", "Today"] as const) {
      const d = await readPeriod(page, p);
      if (!d || d.net == null) throw new Error(`Kunne ikke lese tallene for ${p === "Today" ? "i dag" : "i går"} i Katria (siden kan ha endret seg).`);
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
