// Import av lagerbeholdning med hjelp fra Claude: finner kolonnene i fila og kobler rader som ikke
// fikk treff på varenummer/navn til riktig vare i Restoq. Bare forslag – brukeren godkjenner før noe lagres.
// Krever ANTHROPIC_API_KEY. Data som sendes: kolonnenavn, noen eksempelrader, radene uten treff og kundens vareliste.

export type AiItem = { id: string; no: string; name: string; sup: string; unit: string };
export type AiRow = { i: number; no: string; name: string; sup: string; qty: string; unit: string };
export type AiColumns = { no: number | null; name: number | null; sup: number | null; qty: number | null; exp: number | null; unit: number | null; headRow: number };
export type AiMatch = { row: number; itemId: string | null; confidence: "høy" | "middels" | "lav"; reason: string; unitNote: string };

const SCHEMA = {
  type: "object",
  properties: {
    columns: {
      type: "object",
      description: "Kolonneindeks (0-basert) for hvert felt i fila, eller null hvis feltet ikke finnes. headRow er raden med kolonnenavn (0-basert).",
      properties: {
        headRow: { type: "integer" },
        no: { type: ["integer", "null"], description: "Varenummer/artikkelnummer hos leverandøren" },
        name: { type: ["integer", "null"], description: "Varenavn/beskrivelse" },
        sup: { type: ["integer", "null"], description: "Leverandør (navn eller kode)" },
        qty: { type: ["integer", "null"], description: "Antall som står på lager nå (beholdning/talt). IKKE kjøpt/solgt/bestilt antall, pris eller beløp." },
        exp: { type: ["integer", "null"], description: "Utløpsdato / best før" },
        unit: { type: ["integer", "null"], description: "Enhet antallet er oppgitt i" },
      },
      required: ["headRow", "no", "name", "sup", "qty", "exp", "unit"],
      additionalProperties: false,
    },
    matches: {
      type: "array",
      description: "Én oppføring per rad i «Rader uten treff».",
      items: {
        type: "object",
        properties: {
          row: { type: "integer", description: "Radnummeret (i) fra lista" },
          itemId: { type: ["string", "null"], description: "id til varen i Restoq som raden gjelder, eller null hvis ingen passer godt nok" },
          confidence: { type: "string", enum: ["høy", "middels", "lav"] },
          reason: { type: "string", description: "Kort begrunnelse på norsk (maks 12 ord)" },
          unitNote: { type: "string", description: "Tom, eller kort advarsel på norsk hvis enheten i fila ser ut til å være en annen enn varens enhet i Restoq (f.eks. kartong mot stk)" },
        },
        required: ["row", "itemId", "confidence", "reason", "unitNote"],
        additionalProperties: false,
      },
    },
    notes: { type: "array", items: { type: "string" }, description: "Korte merknader på norsk om fila (f.eks. at antall ser ut som kjøpt mengde), ellers tom" },
  },
  required: ["columns", "matches", "notes"],
  additionalProperties: false,
};

export async function aiStockImport(input: { head: string[]; sample: string[][]; rows: AiRow[]; items: AiItem[] }) {
  const items = input.items.slice(0, 3000);
  const rows = input.rows.slice(0, 400);
  const text = [
    "Første rader i fila (rad: celler, skilt med ¦):",
    ...input.sample.slice(0, 15).map((r, n) => `${n}: ${r.map((c) => String(c).slice(0, 60)).join(" ¦ ")}`),
    "",
    `Varene i Restoq (id | leverandørkode | varenr | navn | enhet), ${items.length} stk:`,
    ...items.map((i) => `${i.id} | ${i.sup} | ${i.no} | ${i.name} | ${i.unit}`),
    "",
    rows.length ? `Rader uten treff (i | varenr | navn | leverandør | antall | enhet), ${rows.length} stk:` : "Rader uten treff: ingen.",
    ...rows.map((r) => `${r.i} | ${r.no} | ${r.name} | ${r.sup} | ${r.qty} | ${r.unit}`),
    "",
    "Finn kolonnene, og koble hver rad uten treff til riktig vare. Lever svaret med verktøyet save_mapping.",
  ].join("\n");
  const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.RESTOQ_IMPORT_MODEL || process.env.RESTOQ_INVOICE_MODEL || "claude-sonnet-5-5",
      max_tokens: 16000,
      system:
        "Du hjelper en norsk restaurant eller bar med å importere lagerbeholdning fra et regneark til lagersystemet Restoq. " +
        "Varenavn i fila og i Restoq kan være skrevet forskjellig: forkortelser (MLK = melk, FL = flaske), store/små bokstaver, størrelse foran eller bak (0,5L / 50cl / 500 ml), merkenavn, leverandørens varenummer med eller uten innledende nuller. " +
        "Koble bare når du er rimelig sikker på at det er samme vare og samme størrelse. Ulik størrelse eller variant (f.eks. lettmelk mot helmelk, 1 l mot 0,5 l) er IKKE samme vare. " +
        "Bruk «høy» bare når varenummer eller navn + størrelse stemmer tydelig. Er du usikker, sett itemId til null. Hver vare i Restoq bør normalt bare kobles til én rad. " +
        "Kolonnen for antall skal være beholdning nå, ikke kjøpt/solgt mengde, pris eller beløp. Bruk alltid verktøyet save_mapping.",
      messages: [{ role: "user", content: text }],
      tools: [{ name: "save_mapping", description: "Lagre kolonnene og koblingene. Kalles nøyaktig én gang.", input_schema: SCHEMA, strict: true }],
      tool_choice: { type: "auto" },
    }),
    signal: AbortSignal.timeout(150_000),
  }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? "Claude brukte for lang tid. Prøv igjen, eller del opp fila." : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (/credit balance is too low|purchase credits/i.test(t)) throw new Error("Claude-kontoen til Restoq er tom for kreditt, så AI-hjelpen er ikke tilgjengelig akkurat nå. Restoq-administrator må fylle på i Claude Console (Settings → Billing → Buy credits).");
    if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
    throw new Error(`AI-hjelpen feilet (HTTP ${res.status}).`);
  }
  const j = await res.json();
  const out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as { columns: AiColumns; matches: AiMatch[]; notes: string[] } | undefined;
  if (!out) throw new Error("Fikk ikke noe svar fra Claude. Prøv igjen.");
  // Bare id-er som finnes, og bare rader vi sendte
  const ids = new Set(items.map((i) => i.id));
  const rowSet = new Set(rows.map((r) => r.i));
  out.matches = (out.matches ?? []).filter((m) => rowSet.has(m.row)).map((m) => ({ ...m, itemId: m.itemId && ids.has(m.itemId) ? m.itemId : null }));
  const width = Math.max(0, ...input.sample.map((r) => r.length));
  const col = (v: number | null) => (v != null && Number.isInteger(v) && v >= 0 && v < width ? v : null);
  const c = out.columns;
  out.columns = { headRow: Math.max(0, Math.min(14, Number(c?.headRow) || 0)), no: col(c?.no), name: col(c?.name), sup: col(c?.sup), qty: col(c?.qty), exp: col(c?.exp), unit: col(c?.unit) };
  out.notes = (out.notes ?? []).slice(0, 5);
  return out;
}
