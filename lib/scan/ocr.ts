// Leser datoer og annen trykt tekst fra et bilde av en vare (best før, siste forbruksdag, lot, strekkode) med Claude.
// Brukes av skanner-appen når datoen bare står som tekst og ikke ligger i strekkoden. Brukeren bekrefter alltid i appen.
import sharp from "sharp";
import { AiCreditError, isCreditMessage } from "../invoice-reader";

export type OcrDate = { date: string; kind: "best_before" | "use_by" | "packed" | "produced" | "other"; text: string; confidence: "sikker" | "trolig" | "usikker" };
export type OcrResult = { dates: OcrDate[]; lot: string; gtin: string; productName: string; netWeight: string; text: string; warnings: string[] };

const SCHEMA = {
  type: "object",
  properties: {
    dates: {
      type: "array",
      description: "Alle datoer som står på bildet",
      items: {
        type: "object",
        properties: {
          date: { type: "string", description: "YYYY-MM-DD. Står bare måned og år (f.eks. 05/2027), bruk siste dag i måneden." },
          kind: { type: "string", enum: ["best_before", "use_by", "packed", "produced", "other"], description: "best_before = Best før / Bäst före / BBE / MHD / Minst holdbar til. use_by = Siste forbruksdag / Sista förbrukningsdag / Use by / Verbrauchen bis / EXP. packed = Pakket. produced = Produsert / Prod." },
          text: { type: "string", description: "Teksten slik den står, f.eks. «Best før 12.03.27»" },
          confidence: { type: "string", enum: ["sikker", "trolig", "usikker"] },
        },
        additionalProperties: false,
        required: ["date", "kind", "text", "confidence"],
      },
    },
    lot: { type: "string", description: "Lot/batch/parti-nummer (L:, LOT, Batch, Parti), ellers tom" },
    gtin: { type: "string", description: "EAN/GTIN-nummeret under strekkoden hvis det er lesbart, bare sifre, ellers tom" },
    productName: { type: "string", description: "Produktnavn hvis det synes, ellers tom" },
    netWeight: { type: "string", description: "Nettovekt/volum hvis det synes, f.eks. «500 g», ellers tom" },
    text: { type: "string", description: "Annen lesbar tekst på etiketten, kort" },
    warnings: { type: "array", items: { type: "string" }, description: "Korte merknader på norsk, f.eks. hvis datoen er uskarp eller kan leses på flere måter" },
  },
  additionalProperties: false,
  required: ["dates", "lot", "gtin", "productName", "netWeight", "text", "warnings"],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function readLabel(img: Buffer, today: string): Promise<OcrResult> {
  const jpeg = await sharp(img, { pages: 1 }).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const messages: unknown[] = [{
    role: "user",
    content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
      { type: "text", text: `Les datoene og merkingen på varen. I dag er ${today}. Norske, svenske, danske, tyske og engelske etiketter er vanlige. Datoer skrives ofte DD.MM.ÅÅ, DD/MM/ÅÅÅÅ eller DD MMM ÅÅ. Lever resultatet med verktøyet save_label.` },
    ],
  }];
  let out: OcrResult | undefined;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.RESTOQ_SCAN_MODEL || "claude-haiku-5-5",
        max_tokens: 2000,
        system: "Du leser etiketter på matvarer for en norsk restaurant. Les nøyaktig det som står. Ikke gjett: er en dato uleselig, ta den ikke med, og skriv en merknad. Bruk alltid verktøyet save_label.",
        messages,
        tools: [{ name: "save_label", description: "Lagre det som står på etiketten. Skal alltid kalles nøyaktig én gang.", input_schema: SCHEMA, strict: true }],
        tool_choice: { type: "auto" },
      }),
      signal: AbortSignal.timeout(60_000),
    }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? "Claude brukte for lang tid. Prøv igjen." : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      let msg = "";
      try { msg = JSON.parse(t)?.error?.message ?? ""; } catch { msg = t; }
      if (isCreditMessage(msg)) throw new AiCreditError();
      if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
      console.error("Claude API (etikett)", res.status, msg.slice(0, 300));
      throw new Error(`Kunne ikke lese bildet (HTTP ${res.status}).`);
    }
    const j = await res.json();
    out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as OcrResult | undefined;
    if (!out) messages.push({ role: "assistant", content: j?.content ?? [] }, { role: "user", content: "Lever resultatet med verktøyet save_label nå." });
  }
  if (!out) throw new Error("Fant ingen tekst i bildet. Prøv igjen med bedre lys, eller skriv inn datoen.");
  out.dates = (out.dates ?? []).filter((d) => d && DATE_RE.test(d.date) && !isNaN(Date.parse(d.date))).slice(0, 10);
  out.gtin = String(out.gtin ?? "").replace(/\D/g, "");
  out.warnings = out.warnings ?? [];
  return out;
}

/** Datoen Restoq foreslår som utløpsdato: siste forbruksdag foran best før, ellers tidligste dato fram i tid. */
export function suggestedExpiry(r: OcrResult, today: string): string | null {
  const pick = (k: OcrDate["kind"]) => r.dates.filter((d) => d.kind === k).map((d) => d.date).sort()[0];
  return pick("use_by") || pick("best_before") || r.dates.filter((d) => d.kind === "other" && d.date >= today).map((d) => d.date).sort()[0] || null;
}
