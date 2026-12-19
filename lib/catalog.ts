// Felles EAN-database (strekkoder) for alle kunder i Restoq.
//
// Når en kunde kobler en strekkode til en vare (skanner, faktura, import eller Varer), deles produktopplysningene
// – navn, størrelse, enhet, lagertype, kategori og holdbarhet – med de andre kundene. Pris, leverandør, varenummer,
// beholdning og hvem som har varen deles aldri. Når en annen kunde skanner samme strekkode, får de forslag til navn
// og kategori, og kan koble koden til sin vare eller legge inn varen på et øyeblikk.
//
// Hver kunde har ett bidrag per strekkode (ean_contrib). Forslaget er navnet flest kunder bruker. Restoq-admin kan
// rette en strekkode (ean_products), og da gjelder rettelsen foran bidragene, eller sperre den.
// Strekkoder for intern bruk (vektvarer og butikkens egne koder, GS1-prefiks 02, 04 og 20–29) deles ikke,
// fordi de ikke er unike på tvers av steder. Kunder kan slå av deling under Innstillinger (settings.shareEan = false).
import { db } from "./db";
import { itemsOf } from "./stock";
import { checkDigitOk, toGtin14 } from "./scan/gs1";

export type CatalogEntry = {
  gtin: string;
  name: string;
  size: string;
  unit: string;
  storage: string;
  category: string;
  subcategory: string;
  shelfDays: number | null;
  /** Antall steder som har registrert strekkoden */
  places: number;
  /** Antall steder som bruker navnet over */
  agree: number;
  /** Rettet og godkjent av Restoq */
  verified: boolean;
};

/** GTIN med 14 sifre som kan deles: gyldig kontrollsiffer, ikke intern/vektvare-kode. Ellers null. */
export function shareableGtin(code: unknown): string | null {
  const g = toGtin14(String(code ?? "").replace(/\s/g, ""));
  if (!g || !checkDigitOk(g) || /^0+$/.test(g)) return null;
  if (g.startsWith("000000")) return /^[02]/.test(g.slice(6)) ? null : g; // GTIN-8: 0 og 2 er interne (RCN-8)
  const g13 = g.slice(1);
  if (g[0] === "0" && (g13.startsWith("2") || g13.startsWith("02") || g13.startsWith("04"))) return null; // RCN-13 / vektvarer
  return g;
}

/** EAN-13 (eller EAN-8) slik den står på varen */
export const displayGtin = (g14: string) => (g14.startsWith("000000") ? g14.slice(6) : g14.startsWith("0") ? g14.slice(1) : g14);

const normName = (s: string) => String(s || "").toUpperCase().replace(/\s+/g, " ").trim();
const SIZE_RE = /(\d+(?:[.,]\d+)?)\s?(KG|G|GR|L|LTR|DL|CL|ML|STK|PK)\b/i;
export const sizeOf = (name: string) => { const m = SIZE_RE.exec(name || ""); return m ? `${m[1].replace(".", ",")} ${m[2].toLowerCase().replace("gr", "g").replace("ltr", "l")}` : ""; };

type Row = { name: string; size: string; unit: string; storage: string; category: string; subcategory: string; shelf_days: number | null };

/** Kundens bidrag, ut fra varelista: én rad per strekkode (første vare med koden vinner). */
function contribFromItems(ov: unknown): Map<string, Row> {
  const out = new Map<string, Row>();
  for (const it of itemsOf(ov as Parameters<typeof itemsOf>[0]) as (ReturnType<typeof itemsOf>[number] & { gtinAlt?: string[] })[]) {
    const name = normName(it.name);
    if (!name || name.length < 2) continue;
    for (const c of [it.gtin, ...(it.gtinAlt || [])]) {
      const g = shareableGtin(c);
      if (!g || out.has(g)) continue;
      out.set(g, { name: name.slice(0, 120), size: sizeOf(name), unit: String(it.unit || "").slice(0, 20), storage: String(it.stor || "").slice(0, 20), category: String(it.group || "").slice(0, 60), subcategory: String(it.cat || "").slice(0, 60), shelf_days: it.shelf != null && isFinite(Number(it.shelf)) ? Math.round(Number(it.shelf)) : null });
    }
  }
  return out;
}

const same = (a: Row, b: Row) => a.name === b.name && a.size === b.size && a.unit === b.unit && a.storage === b.storage && a.category === b.category && a.subcategory === b.subcategory && (a.shelf_days ?? null) === (b.shelf_days ?? null);

/**
 * Oppdaterer kundens bidrag til fellesdatabasen fra varelista. Kalles etter at varelista er lagret.
 * Demokunder, arkiverte kunder og kunder som har slått av deling, bidrar ikke (og eventuelle bidrag fjernes).
 */
export async function syncOrgCatalog(orgId: number): Promise<{ upserted: number; removed: number }> {
  const p = await db();
  const org = (await p.query("SELECT archived_at, COALESCE(modules->>'demo', '') AS demo FROM orgs WHERE id = $1", [orgId])).rows[0];
  const docs = (await p.query("SELECT id, data FROM docs WHERE org_id = $1 AND col = 'config' AND id IN ('items', 'settings')", [orgId])).rows;
  const settings = docs.find((d) => d.id === "settings")?.data ?? {};
  const want = !org || org.archived_at || org.demo === "true" || settings.shareEan === false ? new Map<string, Row>() : contribFromItems(docs.find((d) => d.id === "items")?.data?.ov);
  const have = new Map<string, Row>((await p.query("SELECT gtin, name, size, unit, storage, category, subcategory, shelf_days FROM ean_contrib WHERE org_id = $1", [orgId])).rows.map((r) => [r.gtin, r]));
  const gone = [...have.keys()].filter((g) => !want.has(g));
  const changed = [...want].filter(([g, r]) => !have.has(g) || !same(have.get(g)!, r));
  if (gone.length) await p.query("DELETE FROM ean_contrib WHERE org_id = $1 AND gtin = ANY($2)", [orgId, gone]);
  for (let i = 0; i < changed.length; i += 200) {
    const part = changed.slice(i, i + 200);
    const vals: unknown[] = [];
    const rows = part.map(([g, r], j) => { vals.push(g, orgId, r.name, r.size, r.unit, r.storage, r.category, r.subcategory, r.shelf_days); const b = j * 9; return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},now())`; });
    await p.query(
      `INSERT INTO ean_contrib (gtin, org_id, name, size, unit, storage, category, subcategory, shelf_days, updated_at) VALUES ${rows.join(",")}
       ON CONFLICT (gtin, org_id) DO UPDATE SET name = EXCLUDED.name, size = EXCLUDED.size, unit = EXCLUDED.unit, storage = EXCLUDED.storage,
         category = EXCLUDED.category, subcategory = EXCLUDED.subcategory, shelf_days = EXCLUDED.shelf_days, updated_at = now()`,
      vals
    );
  }
  return { upserted: changed.length, removed: gone.length };
}

/** Som syncOrgCatalog, men uten å vente og uten å stoppe lagringen ved feil. */
export function syncOrgCatalogLater(orgId: number) {
  syncOrgCatalog(orgId).catch((e) => console.error("EAN-database", orgId, e?.message ?? e));
}

let backfill: Promise<void> | null = null;
/** Første gang etter oppstart: bygg bidrag fra alle kunders varelister (fanger opp strekkoder registrert før databasen fantes). */
export function ensureCatalogBuilt(): Promise<void> {
  backfill ??= (async () => {
    const p = await db();
    const orgs = (await p.query("SELECT DISTINCT org_id FROM docs WHERE col = 'config' AND id = 'items'")).rows;
    for (const o of orgs) await syncOrgCatalog(Number(o.org_id)).catch(() => {});
  })();
  return backfill;
}

const mode = <T,>(xs: T[]): T | undefined => {
  const n = new Map<T, number>();
  for (const x of xs) if (x !== "" && x != null) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** Slår opp strekkoder i fellesdatabasen. Arkiverte kunder og demokunder telles ikke. */
export async function catalogLookupMany(codes: string[]): Promise<Map<string, CatalogEntry>> {
  const out = new Map<string, CatalogEntry>();
  const gs = [...new Set(codes.map((c) => shareableGtin(c)).filter((g): g is string => !!g))];
  if (!gs.length) return out;
  const p = await db();
  const [verified, contrib] = await Promise.all([
    p.query("SELECT * FROM ean_products WHERE gtin = ANY($1)", [gs]),
    p.query(
      `SELECT c.* FROM ean_contrib c JOIN orgs o ON o.id = c.org_id
        WHERE c.gtin = ANY($1) AND o.archived_at IS NULL AND COALESCE(o.modules->>'demo', '') <> 'true'`,
      [gs]
    ),
  ]);
  const byG = new Map<string, Row[]>();
  for (const r of contrib.rows) byG.set(r.gtin, [...(byG.get(r.gtin) ?? []), r]);
  for (const g of gs) {
    const v = verified.rows.find((r) => r.gtin === g);
    if (v?.blocked) continue;
    const rows = byG.get(g) ?? [];
    if (!v && !rows.length) continue;
    // Navnet flest steder bruker; ved likt antall det lengste (oftest med merke og variant)
    const groups = new Map<string, Row[]>();
    for (const r of rows) groups.set(r.name, [...(groups.get(r.name) ?? []), r]);
    const best = [...groups.values()].sort((a, b) => b.length - a.length || b[0].name.length - a[0].name.length)[0] ?? [];
    const pick = <K extends keyof Row>(k: K) => (mode(best.map((r) => r[k])) ?? mode(rows.map((r) => r[k])) ?? "") as Row[K];
    out.set(g, {
      gtin: displayGtin(g),
      name: v?.name || best[0]?.name || "",
      size: v?.size || pick("size") || "",
      unit: v?.unit || pick("unit") || "",
      storage: v?.storage || pick("storage") || "",
      category: v?.category || pick("category") || "",
      subcategory: v?.subcategory || pick("subcategory") || "",
      shelfDays: v?.shelf_days ?? ((pick("shelf_days") as number | null) || null),
      places: rows.length,
      agree: v ? rows.filter((r) => r.name === v.name).length : best.length,
      verified: !!v,
    });
  }
  return out;
}

export async function catalogLookup(code: string): Promise<CatalogEntry | null> {
  await ensureCatalogBuilt();
  const g = shareableGtin(code);
  return g ? (await catalogLookupMany([g])).get(g) ?? null : null;
}

/** Søk på navn (alle ord må finnes). Brukes for å finne strekkoden til egne varer som mangler den. */
export async function catalogSearch(q: string, limit = 20): Promise<CatalogEntry[]> {
  await ensureCatalogBuilt();
  const words = normName(q).split(" ").filter((w) => w.length >= 2).slice(0, 6);
  if (!words.length) return [];
  const p = await db();
  const params = words.map((w) => `%${w.replace(/[%_\\]/g, "\\$&")}%`);
  const where = params.map((_, i) => `name ILIKE $${i + 1}`).join(" AND ");
  const { rows } = await p.query(
    `SELECT gtin FROM (SELECT gtin, name FROM ean_contrib UNION SELECT gtin, name FROM ean_products WHERE NOT blocked) x WHERE ${where} GROUP BY gtin LIMIT ${Math.min(Math.max(limit, 1), 50)}`,
    params
  );
  const m = await catalogLookupMany(rows.map((r) => r.gtin));
  return [...m.values()].sort((a, b) => b.places - a.places);
}

const tokens = (name: string) => new Set(normName(name).replace(/[^A-ZÆØÅ0-9,]+/g, " ").split(" ").filter((w) => w.length >= 2));

/**
 * Forslag til strekkoder for egne varer som mangler strekkode: varer der navnet (ordene) og størrelsen stemmer
 * med en strekkode andre steder har registrert. Brukeren velger hvilke som skal legges inn.
 */
export async function suggestForOrg(orgId: number, limit = 300) {
  await ensureCatalogBuilt();
  const p = await db();
  const row = (await p.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'items'", [orgId])).rows[0];
  const items = (itemsOf(row?.data?.ov as Parameters<typeof itemsOf>[0]) as (ReturnType<typeof itemsOf>[number] & { gtinAlt?: string[] })[]).filter((i) => !shareableGtin(i.gtin) && !(i.gtinAlt || []).some((c) => shareableGtin(c)));
  if (!items.length) return [];
  const own = new Set((await p.query("SELECT gtin FROM ean_contrib WHERE org_id = $1", [orgId])).rows.map((r) => r.gtin));
  const cand = (await p.query(
    `SELECT c.gtin, c.name FROM ean_contrib c JOIN orgs o ON o.id = c.org_id WHERE c.org_id <> $1 AND o.archived_at IS NULL AND COALESCE(o.modules->>'demo', '') <> 'true'
     UNION SELECT gtin, name FROM ean_products WHERE NOT blocked AND name <> '' LIMIT 100000`,
    [orgId]
  )).rows.filter((r) => !own.has(r.gtin)).map((r) => ({ gtin: r.gtin as string, t: tokens(r.name), size: sizeOf(r.name) }));
  const out: { itemId: string; itemName: string; gtin14: string; score: number }[] = [];
  for (const it of items) {
    const t = tokens(it.name), size = sizeOf(it.name);
    if (t.size < 2) continue;
    let best: { gtin: string; score: number } | null = null;
    for (const c of cand) {
      if (size && c.size && size !== c.size) continue;
      let inter = 0;
      for (const w of t) if (c.t.has(w)) inter++;
      const score = inter / (t.size + c.t.size - inter);
      if (score >= 0.75 && (!best || score > best.score)) best = { gtin: c.gtin, score };
    }
    if (best) out.push({ itemId: it.id, itemName: it.name, gtin14: best.gtin, score: Math.round(best.score * 100) / 100 });
    if (out.length >= limit) break;
  }
  const info = await catalogLookupMany(out.map((o) => o.gtin14));
  return out.filter((o) => info.has(o.gtin14)).map((o) => ({ itemId: o.itemId, itemName: o.itemName, gtin: displayGtin(o.gtin14), entry: info.get(o.gtin14)!, score: o.score }));
}
