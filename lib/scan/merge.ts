// Appen i nettleseren lagrer hele dokumenter (en telling, varelista). Skanneren skriver i de samme dokumentene.
// Disse funksjonene brukes når nettleseren lagrer, så den ikke sletter det skanneren har registrert i mellomtiden.

type Line = Record<string, unknown> & { sc?: number };
type Item = Record<string, unknown> & { gs?: number; gtin?: string; gtinAlt?: string[] };

/**
 * Telling: linjer registrert med skanneren har sc (tidspunkt). Har nettleseren en eldre utgave av linjen
 * (lavere eller ingen sc), eller mangler linjen, beholdes skannerens. Har nettleseren samme sc, har brukeren
 * sett linjen og eventuelt endret den i nettleseren – da gjelder nettleserens.
 */
export function mergeCount(prev: Record<string, unknown> | null, next: Record<string, unknown>): { data: Record<string, unknown>; unseen: number } {
  const pl = (prev?.lines ?? null) as Record<string, Line> | null;
  if (!pl || typeof pl !== "object") return { data: next, unseen: 0 };
  const nl = { ...((next.lines ?? {}) as Record<string, Line>) };
  let unseen = 0;
  for (const [id, l] of Object.entries(pl)) {
    if (!l || typeof l !== "object" || !l.sc) continue;
    const n = nl[id];
    if (!n || !n.sc || Number(n.sc) < Number(l.sc)) { nl[id] = l; unseen++; }
  }
  return { data: unseen ? { ...next, lines: nl } : next, unseen };
}

/** Varelista: strekkoder koblet fra skanneren (gs = tidspunkt) beholdes når nettleseren lagrer en eldre utgave av varen. */
export function mergeItemsCfg(prev: Record<string, unknown> | null, next: Record<string, unknown>): Record<string, unknown> {
  const po = (prev?.ov ?? null) as Record<string, Item> | null;
  const no = next.ov as Record<string, Item> | undefined;
  if (!po || !no || typeof no !== "object") return next;
  let changed = false;
  const ov = { ...no };
  for (const [id, p] of Object.entries(po)) {
    if (!p || !p.gs) continue;
    const n = ov[id];
    if (!n) { if (p.source === "skanner") { ov[id] = p; changed = true; } continue; }
    if (!n.gs || Number(n.gs) < Number(p.gs)) { ov[id] = { ...n, gtin: p.gtin ?? "", gtinAlt: p.gtinAlt ?? [], gs: p.gs }; changed = true; }
  }
  return changed ? { ...next, ov } : next;
}
