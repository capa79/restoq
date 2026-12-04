// Årsregnskap fra Regnskapsregisteret i Brønnøysund (åpent API, samme kilde som Proff bruker).
// https://data.brreg.no/regnskapsregisteret/regnskap/{orgnr} – siste innsendte årsregnskap per år.
export type BrregYear = {
  year: number; from: string; to: string;
  driftsinntekter: number | null; salg: number | null; driftskostnad: number | null; driftsresultat: number | null;
  finansinntekt: number | null; finanskostnad: number | null; resultatForSkatt: number | null; aarsresultat: number | null;
  eiendeler: number | null; omlop: number | null; anlegg: number | null; egenkapital: number | null; gjeld: number | null; kortsiktig: number | null; langsiktig: number | null;
};
const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const cache = new Map<string, { at: number; data: BrregYear[] }>();

export async function brregRegnskap(orgnr: string): Promise<BrregYear[]> {
  const nr = String(orgnr ?? "").replace(/\D/g, "");
  if (!/^\d{9}$/.test(nr)) return [];
  const hit = cache.get(nr);
  if (hit && Date.now() - hit.at < 12 * 3600_000) return hit.data;
  const r = await fetch(`https://data.brreg.no/regnskapsregisteret/regnskap/${nr}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r || !r.ok) return hit?.data ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const arr = (await r.json().catch(() => [])) as any[];
  const data: BrregYear[] = (Array.isArray(arr) ? arr : []).map((x) => {
    const rr = x?.resultatregnskapResultat ?? {}, dr = rr.driftsresultat ?? {}, fr = rr.finansresultat ?? {}, e = x?.eiendeler ?? {}, eg = x?.egenkapitalGjeld ?? {}, g = eg.gjeldOversikt ?? {};
    const to = String(x?.regnskapsperiode?.tilDato ?? "");
    return {
      year: Number(to.slice(0, 4)), from: String(x?.regnskapsperiode?.fraDato ?? ""), to,
      driftsinntekter: n(dr.driftsinntekter?.sumDriftsinntekter), salg: n(dr.driftsinntekter?.salgsinntekter), driftskostnad: n(dr.driftskostnad?.sumDriftskostnad),
      driftsresultat: n(dr.driftsresultat), finansinntekt: n(fr.finansinntekt?.sumFinansinntekter), finanskostnad: n(fr.finanskostnad?.sumFinanskostnad),
      resultatForSkatt: n(rr.ordinaertResultatFoerSkattekostnad), aarsresultat: n(rr.aarsresultat),
      eiendeler: n(e.sumEiendeler), omlop: n(e.omloepsmidler?.sumOmloepsmidler), anlegg: n(e.anleggsmidler?.sumAnleggsmidler),
      egenkapital: n(eg.egenkapital?.sumEgenkapital), gjeld: n(g.sumGjeld), kortsiktig: n(g.kortsiktigGjeld?.sumKortsiktigGjeld), langsiktig: n(g.langsiktigGjeld?.sumLangsiktigGjeld),
    };
  }).filter((y) => y.year > 1990).sort((a, b) => a.year - b.year);
  cache.set(nr, { at: Date.now(), data });
  return data;
}
