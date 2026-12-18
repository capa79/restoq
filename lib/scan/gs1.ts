// Tolking av strekkoder fra skanner-appen (Restoq Skann).
// EAN-13, EAN-8, UPC-A og GTIN-14 (ITF-14) gir varenummeret (GTIN). GS1-128, GS1 DataMatrix og GS1 QR
// kan i tillegg ha best før-dato, siste forbruksdag, lot/batch, serienummer, antall og vekt (GS1 Application Identifiers).

export type Parsed = {
  /** Hva slags kode: ean = vanlig EAN/UPC/GTIN, gs1 = kode med Application Identifiers, other = noe annet (f.eks. internt nummer) */
  kind: "ean" | "gs1" | "other";
  raw: string;
  /** GTIN med 14 sifre (fylt ut med nuller foran), brukes til oppslag */
  gtin14: string | null;
  /** GTIN slik den vanligvis står på varen (13 sifre for EAN-13, 8 for EAN-8 osv.) */
  gtin: string | null;
  /** Kontrollsifferet stemmer */
  checkOk: boolean;
  /** (15) Best før */
  bestBefore: string | null;
  /** (17) Siste forbruksdag / utløpsdato */
  useBy: string | null;
  /** Tidligste av siste forbruksdag og best før – den Restoq bruker som utløpsdato */
  expiry: string | null;
  /** (11) Produksjonsdato, (13) pakkedato */
  produced: string | null;
  packed: string | null;
  /** (10) Lot/batch */
  lot: string | null;
  /** (21) Serienummer */
  serial: string | null;
  /** (30) eller (37) antall */
  count: number | null;
  /** (310n) nettovekt i kg */
  netKg: number | null;
  /** (00) SSCC (pall/kolli) */
  sscc: string | null;
  /** (02) GTIN for innholdet (på pall- eller transportetiketter) */
  contentGtin14: string | null;
};

const GS = "\u001d";

/** Kontrollsiffer for GTIN-8/12/13/14 og SSCC (modulus 10, vekt 3-1 fra høyre). */
export function checkDigitOk(digits: string): boolean {
  if (!/^\d{8,18}$/.test(digits)) return false;
  let sum = 0;
  const body = digits.slice(0, -1);
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** GTIN med 14 sifre, eller null om det ikke er en gyldig GTIN-lengde. */
export function toGtin14(code: string): string | null {
  const d = String(code || "").replace(/\s/g, "");
  if (!/^\d+$/.test(d) || ![8, 12, 13, 14].includes(d.length)) return null;
  return d.padStart(14, "0");
}

/** Kortest vanlige form: GTIN-14 med ledende nuller blir EAN-13 (eller EAN-8). */
export function shortGtin(g14: string): string {
  if (g14.startsWith("000000")) return g14.slice(6); // EAN-8
  if (g14.startsWith("0")) return g14.slice(1); // EAN-13 / UPC-A med 0 foran
  return g14;
}

/** Nøkkel for oppslag: 14 sifre for GTIN, ellers koden slik den er (store bokstaver, uten mellomrom). */
export function codeKey(code: string): string {
  const s = String(code || "").trim();
  return toGtin14(s) ?? s.replace(/\s+/g, "").toUpperCase();
}

/** ÅÅMMDD → ÅÅÅÅ-MM-DD. Dag 00 = siste dag i måneden. Århundre etter GS1 (glidende vindu −49 … +50 år). */
export function gs1Date(yymmdd: string, now = new Date()): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2)), mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  const cur = now.getUTCFullYear(), base = cur - (cur % 100);
  let year = base + yy;
  if (year - cur > 50) year -= 100;
  else if (cur - year > 49) year += 100;
  const last = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (dd === 0) dd = last;
  if (dd > last) return null;
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

// Faste lengder (uten selve AI-en) for AI-er vi kjenner. Andre AI-er med to sifre er variable (slutter ved GS eller slutt).
const FIXED2: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
const VAR2 = new Set(["10", "21", "22", "30", "37", "90", "91", "92", "93", "94", "95", "96", "97", "98", "99"]);

/** Deler en GS1-streng i (AI, verdi). Godtar FNC1 som GS-tegn, symbologi-prefiks (]C1, ]d2, ]Q3) og menneskelesbar form «(01)…(17)…». */
export function splitAIs(input: string): [string, string][] | null {
  let s = String(input || "").trim();
  if (!s) return null;
  // Menneskelesbar form med parenteser
  if (s.startsWith("(")) {
    const out: [string, string][] = [];
    const re = /\((\d{2,4})\)([^()]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) out.push([m[1], m[2].trim()]);
    return out.length ? out : null;
  }
  s = s.replace(/^\][A-Za-z]\d/, "").replace(/^\u001d/, "");
  const out: [string, string][] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) { i++; continue; }
    const two = s.slice(i, i + 2);
    if (!/^\d{2}$/.test(two)) return null;
    if (FIXED2[two] != null) {
      const v = s.slice(i + 2, i + 2 + FIXED2[two]);
      if (v.length !== FIXED2[two]) return null;
      out.push([two, v]); i += 2 + FIXED2[two]; continue;
    }
    const four = s.slice(i, i + 4);
    // 31nn–36nn: målte verdier (vekt, lengde, volum), 6 sifre
    if (/^3[1-6]\d{2}$/.test(four)) {
      const v = s.slice(i + 4, i + 10);
      if (!/^\d{6}$/.test(v)) return null;
      out.push([four, v]); i += 10; continue;
    }
    // 41n: lokasjonsnumre (GLN), 13 sifre
    const three = s.slice(i, i + 3);
    if (/^41\d$/.test(three)) { out.push([three, s.slice(i + 3, i + 16)]); i += 16; continue; }
    // 24n, 25n, 40n osv.: variable med tre sifre
    if (/^(24\d|25\d|40\d|42\d)$/.test(three)) {
      const end = s.indexOf(GS, i + 3);
      out.push([three, s.slice(i + 3, end < 0 ? s.length : end)]); i = end < 0 ? s.length : end + 1; continue;
    }
    if (VAR2.has(two)) {
      const end = s.indexOf(GS, i + 2);
      out.push([two, s.slice(i + 2, end < 0 ? s.length : end)]); i = end < 0 ? s.length : end + 1; continue;
    }
    return null; // ukjent AI: kan ikke vite lengden
  }
  return out.length ? out : null;
}

export function parseCode(raw: string, now = new Date()): Parsed {
  const base: Parsed = { kind: "other", raw: String(raw ?? "").slice(0, 300), gtin14: null, gtin: null, checkOk: false, bestBefore: null, useBy: null, expiry: null, produced: null, packed: null, lot: null, serial: null, count: null, netKg: null, sscc: null, contentGtin14: null };
  const s = base.raw.trim();
  if (!s) return base;
  // Vanlig EAN/UPC/GTIN (bare sifre, 8/12/13/14)
  const plain = s.replace(/^\][A-Za-z]\d/, "");
  const g = toGtin14(plain);
  if (g) return { ...base, kind: "ean", gtin14: g, gtin: shortGtin(g), checkOk: checkDigitOk(g) };
  // GS1: må ha GS-tegn, symbologi-prefiks, parenteser eller starte med en kjent AI og kunne tolkes helt
  const looksGs1 = s.includes(GS) || /^\][A-Za-z]\d/.test(s) || s.startsWith("(") || /^(00|01|02)\d/.test(s);
  const ais = looksGs1 ? splitAIs(s) : null;
  if (!ais) return base;
  const r: Parsed = { ...base, kind: "gs1" };
  for (const [ai, v] of ais) {
    if (ai === "01" && /^\d{14}$/.test(v)) { r.gtin14 = v; r.gtin = shortGtin(v); r.checkOk = checkDigitOk(v); }
    else if (ai === "02" && /^\d{14}$/.test(v)) r.contentGtin14 = v;
    else if (ai === "00" && /^\d{18}$/.test(v)) r.sscc = v;
    else if (ai === "10") r.lot = v.slice(0, 20) || null;
    else if (ai === "21") r.serial = v.slice(0, 20) || null;
    else if (ai === "11") r.produced = gs1Date(v, now);
    else if (ai === "13") r.packed = gs1Date(v, now);
    else if (ai === "15") r.bestBefore = gs1Date(v, now);
    else if (ai === "17") r.useBy = gs1Date(v, now);
    else if ((ai === "30" || ai === "37") && /^\d{1,8}$/.test(v)) r.count = Number(v);
    else if (/^310\d$/.test(ai)) r.netKg = Number(v) / 10 ** Number(ai[3]);
  }
  // Pall- og transportetiketter: GTIN for innholdet brukes når selve GTIN mangler
  if (!r.gtin14 && r.contentGtin14) { r.gtin14 = r.contentGtin14; r.gtin = shortGtin(r.contentGtin14); r.checkOk = checkDigitOk(r.contentGtin14); }
  r.expiry = [r.useBy, r.bestBefore].filter(Boolean).sort()[0] ?? null;
  return r;
}
