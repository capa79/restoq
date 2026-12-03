// Felles kall til Claude for P/L-modulen: strukturert svar via verktøy (strict), eller fritekst.
import { AiCreditError, isCreditMessage } from "../invoice-reader";

const base = () => process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
export const plModel = () => process.env.RESTOQ_PL_MODEL || process.env.RESTOQ_AUDIT_MODEL || process.env.RESTOQ_INVOICE_MODEL || "claude-sonnet-5-5";

async function post(body: unknown, timeoutMs: number, what: string) {
  const res = await fetch(`${base()}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((e) => { throw new Error(e?.name === "TimeoutError" ? `${what} tok for lang tid. Prøv igjen.` : "Fikk ikke kontakt med Claude. Prøv igjen om litt."); });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (isCreditMessage(t)) throw new AiCreditError();
    if (res.status === 429 || res.status === 529) throw new Error("Claude er opptatt akkurat nå. Prøv igjen om litt.");
    if (res.status === 413 || /too long|too many tokens|prompt is too long/i.test(t)) throw new Error("Dokumentet er for stort til å leses på én gang. Del det opp (f.eks. ett år per fil).");
    throw new Error(`${what} feilet (HTTP ${res.status}).`);
  }
  return res.json();
}

/** Ber Claude levere svaret med et verktøy med fast skjema. tool_choice «auto» + strict (Sonnet 5.5 godtar ikke tvungen verktøybruk); én ny runde hvis kallet mangler. */
export async function callTool<T>(o: { system: string; content: unknown[]; tool: string; schema: unknown; maxTokens: number; timeoutMs: number; what: string }): Promise<T> {
  const messages: unknown[] = [{ role: "user", content: o.content }];
  for (let attempt = 0; attempt < 2; attempt++) {
    const j = await post({
      model: plModel(), max_tokens: o.maxTokens, system: o.system, messages,
      tools: [{ name: o.tool, description: "Lever resultatet. Skal kalles nøyaktig én gang.", input_schema: o.schema, strict: true }],
      tool_choice: { type: "auto" },
    }, o.timeoutMs, o.what);
    const out = j?.content?.find((c: { type: string }) => c.type === "tool_use")?.input as T | undefined;
    if (out) return out;
    if (j?.stop_reason === "max_tokens") throw new Error(`${o.what}: svaret ble for langt. Del dokumentet opp i mindre perioder.`);
    if (j?.stop_reason === "refusal") throw new Error("Claude kunne ikke lese dette dokumentet.");
    messages.push({ role: "assistant", content: j?.content ?? [] }, { role: "user", content: `Lever resultatet med verktøyet ${o.tool} nå.` });
  }
  throw new Error(`${o.what}: fikk ikke noe svar fra Claude. Prøv igjen.`);
}

export async function callText(o: { system: string; content: unknown[]; maxTokens: number; timeoutMs: number; what: string }): Promise<string> {
  const j = await post({ model: plModel(), max_tokens: o.maxTokens, system: o.system, messages: [{ role: "user", content: o.content }] }, o.timeoutMs, o.what);
  const text = (j?.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("\n").trim();
  if (!text) throw new Error(`${o.what}: fikk ikke noe svar fra Claude. Prøv igjen.`);
  return text;
}

export const LANG_NAME: Record<string, string> = { nb: "norsk bokmål", en: "English", de: "Deutsch", pl: "polski", es: "español" };
export const langLine = (lang: string) => `Skriv all tekst på ${LANG_NAME[lang] ?? "norsk bokmål"}${lang !== "nb" && LANG_NAME[lang] ? " (brukerens språk), men behold norske navn på kontoer og poster slik de står i regnskapet" : ""}.`;
