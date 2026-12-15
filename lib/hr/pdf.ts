// HTML → PDF med Chromium (samme oppsett som kassehentingen i lib/katria.ts). Brukes til dokumenter som signeres med BankID.
// Lokalt kan CHROME_PATH peke på en installert Chrome.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

export async function htmlToPdf(html: string): Promise<Buffer> {
  const browser = await puppeteer.launch({
    args: [...chromium.args, "--single-process", "--no-zygote", "--disable-extensions", "--no-first-run", "--disable-background-networking", "--renderer-process-limit=1", "--js-flags=--max-old-space-size=160"],
    executablePath: process.env.CHROME_PATH || (await chromium.executablePath()),
    headless: true,
  });
  try {
    const page = await browser.newPage();
    // Ingen nettverk: dokumentet er selvstendig (logo som data-URL)
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().startsWith("data:") || r.url() === "about:blank" ? r.continue() : r.abort()));
    await page.setContent(html, { waitUntil: "load", timeout: 20_000 });
    const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, timeout: 30_000 });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}
