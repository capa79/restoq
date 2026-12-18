import { apiUser, json } from "@/lib/api-auth";

// Oppslag i Enhetsregisteret (Brønnøysund) på org.nr. – fyller inn navn og adresse når en leverandør legges inn for hånd.
// Bare offentlige opplysninger; ingenting lagres her.
type Addr = { adresse?: string[]; postnummer?: string; poststed?: string; land?: string };
const cache = new Map<string, { at: number; v: unknown }>();

export async function GET(req: Request, ctx: { params: Promise<{ orgnr: string }> }) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const nr = (await ctx.params).orgnr.replace(/\D/g, "");
  if (nr.length !== 9) return json({ error: "Org.nr. må ha 9 siffer." }, 400);
  const hit = cache.get(nr);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return json(hit.v);
  const r = await fetch(`https://data.brreg.no/enhetsregisteret/api/enheter/${nr}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6000) }).catch(() => null);
  if (!r) return json({ error: "Fikk ikke kontakt med Enhetsregisteret. Prøv igjen senere." }, 502);
  if (r.status === 404 || r.status === 410) return json({ found: false });
  if (!r.ok) return json({ error: `Enhetsregisteret svarte ${r.status}.` }, 502);
  const e = await r.json().catch(() => null);
  if (!e) return json({ error: "Ugyldig svar fra Enhetsregisteret." }, 502);
  const a: Addr = e.forretningsadresse ?? e.postadresse ?? {};
  const v = {
    found: true,
    orgnr: nr,
    name: String(e.navn ?? ""),
    address: (a.adresse ?? []).filter(Boolean).join(", "),
    zip: a.postnummer ?? "",
    city: a.poststed ?? "",
    web: e.hjemmeside ? String(e.hjemmeside) : "",
    // Varsler: konkurs, avvikling eller slettet
    warning: e.slettedato ? "Enheten er slettet i Enhetsregisteret." : e.konkurs ? "Enheten er registrert konkurs." : e.underAvvikling || e.underTvangsavviklingEllerTvangsopplosning ? "Enheten er under avvikling." : "",
  };
  cache.set(nr, { at: Date.now(), v });
  return json(v);
}
