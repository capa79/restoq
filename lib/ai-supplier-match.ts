// Koble varer uten leverandør til riktig leverandør med hjelp fra Claude.
// Grunnlag: fakturalinjene kunden har registrert (varenr, tekst, pris per leverandør) og varene som allerede ligger hos hver leverandør.
// Bare forslag – brukeren godkjenner før noe lagres. Krever ANTHROPIC_API_KEY.
import { AiCreditError } from "./invoice-reader";

export type SmItem = { id: string; no: string; name: string; unit: string; cat: string };
export type SmSupplier = { code: string; name: string; known: string[] };
export type SmLine = { i: number; sup: string; no: string; text: string; price: number | null; unit: string; date: string };
export type SmMatch = { itemId: string; sup: string | null; line: number | null; confidence: "høy" | "middels" | "lav"; reason: string; unitNote: string };

const SCHEMA = {
  type: "object",
  properties: {
    matches: {
      type: "array",
      description: "Én oppføring per vare i «Varer uten leverandør».",
      items: {
        type: "object",
        properties: {
          itemId: { type: "string", description: "id til varen fra lista" },
          sup: { type: ["string", "null"], description: "Leverandørkoden, eller null hvis du ikke kan si det med rimelig grunnlag" },
          line: { type: ["integer", "null"], description: "Nummeret (i) på fakturalinjen som er samme vare, eller null hvis ingen fakturalinje passer" },
          confidence: { type: "string", enum: ["høy", "middels", "lav"] },
          reason: { type: "string", description: "Kort begrunnelse på norsk (maks 12 ord)" },
          unitNote: { type: "string", description: "Tom, eller kort advarsel på norsk hvis størrelse/enhet på fakturalinjen avviker fra varen (f.eks. 70 cl mot 1 l, kartong mot stk)" },
        },
        required: ["itemId", "sup", "line", "confidence", "reason", "unitNote"],
        additionalProperties: false,
      },
    },
  },
  required: ["matches"],
  additionalProperties: false,
};

export async function aiSupplierMatch(input: { items: SmItem[]; suppliers: SmSupplier[]; lines: SmLine[] }) {
  const items = input.items.slice(0, 150);
  const lines = input.lines.slice(0, 2500);
  const sups = input.suppliers.slice(0, 80);
  const text = [
    `Leverandører (kode | navn | eksempler på varer som allerede ligger hos leverandøren), ${sups.length} stk:`,
    ...sups.map((s) => `${s.code} | ${s.name} | ${s.known.slice(0, 40).join("; ") || "–"}`),
    "",
    lines.length ? `Fakturalinjer (i | leverandørkode | varenr | tekst | pris per enhet | enhet | dato), ${lines.length} stk:` : "Fakturalinjer: ingen registrert.",
    ...lines.map((l) => `${l.i} | ${l.sup} | ${l.no} | ${l.text} | ${l.price ?? ""} | ${l.unit} | ${l.date}`),
    "",
    `Varer uten leverandør (id | varenr | navn | enhet | kategori), ${items.length} stk:`,
    ...items.map((i) => `${i.id} | ${i.no} | ${i.name} | ${i.unit} | ${i.cat}`),
    "",
    "Foreslå leverandør for hver vare. Lever svaret med verktøyet save_matches.",
  ].join("\n");
  const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.RESTOQ_IMPORT_MODEL || process.env.RESTOQ_INVOICE_MODEL || "claude-sonnet-5-5",
      max_tokens: 16000,
      system:
        "Du hjelper en norsk restaurant eller bar i lagersystemet Restoq med å finne hvilken leverandør varer kjøpes fra. " +
        "Varene ble importert fra en telleliste uten leverandør. Finn fakturalinjen som er samme vare: varenummer (med eller uten innledende nuller), eller navn + størrelse. " +
        "Navn skrives ulikt på faktura og telleliste: store bokstaver, forkortelser (FL = flaske, KRT = kartong), alkoholprosent og årgang, størrelse som 0,7L / 70cl / 700 ml, norsk mot engelsk navn. " +
        "Ulik størrelse eller variant (12 år mot 18 år, 0,5 l mot 1 l, lettmelk mot helmelk) er IKKE samme vare – da kan leverandøren likevel være riktig, men sett line til null og forklar i unitNote. " +
        "«høy»: fakturalinje med samme varenr, eller tydelig samme navn og størrelse. «middels»: fakturalinje som nesten sikkert er samme vare, eller ingen fakturalinje men bare én leverandør selger denne typen varer (f.eks. eneste leverandør med brennevin på fakturaene). " +
        "«lav»: bare en gjetning ut fra varetype når flere leverandører er mulige. Finnes det ikke noe grunnlag i fakturaene eller leverandørenes varer, sett sup til null – ikke gjett ut fra allmenn kunnskap om merker. " +
        "Fakturalinjer for frakt, pant, gebyrer og rabatter er aldri en vare. Bruk alltid verktøyet save_matches.",
      messages: [{ role: "user", content: text }],
      tools: [{ name: "save_matches", description: "Lagre forslagene. Kalles nøyaktig én gang.", input_schema: SCHEMA, strict: true }],
      tool_choice: { type: "auto" },
    }),
    signal: AbortSignal.timeout(170_000),
  }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? "Claude brukte for lang tid. Prøv igjen." : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (/credit balance is too low|purchase credits/i.test(t)) throw new AiCreditError();
    if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
    throw new Error(`AI-hjelpen feilet (HTTP ${res.status}).`);
  }
  const j = await res.json();
  const out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as { matches: SmMatch[] } | undefined;
  if (!out) throw new Error("Fikk ikke noe svar fra Claude. Prøv igjen.");
  // Bare varer vi sendte, leverandører som finnes og linjer som hører til leverandøren
  const ids = new Set(items.map((i) => i.id));
  const codes = new Set(sups.map((s) => s.code));
  const lineBy = new Map(lines.map((l) => [l.i, l]));
  const seen = new Set<string>();
  const matches = (out.matches ?? []).filter((m) => ids.has(m.itemId) && !seen.has(m.itemId) && seen.add(m.itemId)).map((m) => {
    const sup = m.sup && codes.has(m.sup) ? m.sup : null;
    const l = m.line != null ? lineBy.get(m.line) : undefined;
    const line = sup && l && l.sup === sup ? l.i : null;
    // Uten fakturalinje er «høy» ikke mulig
    const confidence = !sup ? "lav" : line == null && m.confidence === "høy" ? "middels" : m.confidence;
    return { itemId: m.itemId, sup, line, confidence, reason: String(m.reason || "").slice(0, 160), unitNote: String(m.unitNote || "").slice(0, 160) } as SmMatch;
  });
  return { matches };
}
