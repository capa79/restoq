// Varer for skanner-appen: oppslag på strekkode, kobling av strekkode til vare og nye varer.
// Varene ligger i docs (config/items, felt ov), samme sted som i appen. Endringer gjøres i en transaksjon med lås,
// og feltet gs (tidspunkt for siste strekkodeendring) gjør at appen i nettleseren ikke skriver over en kobling
// den ikke har sett (se mergeItemsCfg i lib/scan/merge.ts).
import type { PoolClient } from "pg";
import { audit, db } from "../db";
import { inTx } from "./tx";
import { syncOrgCatalogLater } from "../catalog";
import { itemsOf, normNo, STORES, type ItemCfg } from "../stock";
import { codeKey } from "./gs1";

export type ScanItem = ItemCfg & { gtinAlt?: string[]; gs?: number; area?: string };
type Sup = { name?: string; placeholder?: boolean };

export const NO_SUP = "UTEN";

/** Alle strekkoder på en vare (hovedkode + ekstra koder, f.eks. for kartong og enkeltpakning) */
export const codesOf = (it: ScanItem): string[] => [it.gtin, ...(it.gtinAlt || [])].filter((c): c is string => !!c && !!String(c).trim());

export async function loadCatalog(orgId: number) {
  const p = await db();
  const { rows } = await p.query("SELECT id, data, extract(epoch from updated_at)*1000 AS ts FROM docs WHERE org_id = $1 AND col = 'config' AND id IN ('items', 'settings')", [orgId]);
  const itemsRow = rows.find((r) => r.id === "items"), setRow = rows.find((r) => r.id === "settings");
  const items = itemsOf(itemsRow?.data?.ov) as ScanItem[];
  const sups = (setRow?.data?.suppliers ?? {}) as Record<string, Sup>;
  const version = Math.round(Math.max(Number(itemsRow?.ts ?? 0), Number(setRow?.ts ?? 0)));
  return { items, sups, settings: (setRow?.data ?? {}) as Record<string, unknown>, version };
}

/** Varen slik skanneren trenger den */
export function itemView(it: ScanItem, sups: Record<string, Sup>, withPrice: boolean) {
  return {
    id: it.id, name: it.name, itemNo: it.no || "", supplier: it.sup, supplierName: sups[it.sup]?.name || it.sup,
    unit: it.unit || "stk", pack: Number(it.pack) > 0 ? Number(it.pack) : 1, storage: it.stor || null,
    category: it.group || null, subcategory: it.cat || null, shelfDays: it.shelf ?? null,
    gtin: it.gtin || null, gtinAlt: it.gtinAlt || [], active: it.active !== false,
    ...(withPrice ? { price: Number(it.price) || 0 } : {}),
  };
}

/** Varer med denne strekkoden (normalt én). */
export function findByCode(items: ScanItem[], code: string): ScanItem[] {
  const k = codeKey(code);
  if (!k) return [];
  return items.filter((i) => codesOf(i).some((c) => codeKey(c) === k));
}

/** Finn varen fra itemId eller strekkode. Feilmelding hvis den ikke finnes eller koden er tvetydig. */
export function resolveItem(items: ScanItem[], ref: { itemId?: unknown; code?: unknown }): { item: ScanItem } | { error: string } {
  if (ref.itemId) {
    const it = items.find((i) => i.id === String(ref.itemId));
    return it ? { item: it } : { error: "Fant ikke varen." };
  }
  const code = String(ref.code ?? "").trim();
  if (!code) return { error: "Mangler vare (itemId eller code)." };
  const hits = findByCode(items, code);
  if (!hits.length) return { error: `Strekkoden ${code} er ikke koblet til noen vare.` };
  if (hits.length > 1) return { error: `Strekkoden ${code} er koblet til flere varer. Velg vare i appen.` };
  return { item: hits[0] };
}

async function lockItems(c: PoolClient, orgId: number): Promise<Record<string, ScanItem>> {
  await c.query("INSERT INTO docs (org_id, col, id, data) VALUES ($1, 'config', 'items', '{\"ov\":{}}') ON CONFLICT DO NOTHING", [orgId]);
  const r = (await c.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'items' FOR UPDATE", [orgId])).rows[0];
  return ((r?.data?.ov ?? {}) as Record<string, ScanItem>);
}

export class ScanError extends Error {
  constructor(message: string, public status = 422, public extra: Record<string, unknown> = {}) { super(message); }
}

/**
 * Kobler en strekkode til en vare. Har varen ingen strekkode, blir dette hovedkoden; ellers legges den til som ekstra kode.
 * Er koden koblet til en annen vare, kreves move = true (og administrator), så flyttes den.
 */
export async function linkCode(orgId: number, itemId: string, rawCode: string, opts: { move: boolean; canManage: boolean; actor: string }) {
  const code = String(rawCode || "").replace(/\s+/g, "").slice(0, 60);
  if (!code) throw new ScanError("Strekkoden mangler.");
  const key = codeKey(code);
  const res = await inTx(async (c) => {
    const ov = await lockItems(c, orgId);
    const it = ov[itemId];
    if (!it || it.removed || !it.custom) throw new ScanError("Fant ikke varen.", 404);
    const others = Object.values(ov).filter((o) => o && o.custom && !o.removed && o.id !== itemId && codesOf(o).some((x) => codeKey(x) === key));
    if (others.length && !opts.move) throw new ScanError(`Strekkoden er allerede koblet til ${others.map((o) => o.name).join(", ")}.`, 409, { linkedTo: others.map((o) => ({ id: o.id, name: o.name })) });
    if (others.length && !opts.canManage) throw new ScanError("Bare administrator kan flytte en strekkode fra en vare til en annen.", 403);
    const now = Date.now();
    for (const o of others) {
      if (o.gtin && codeKey(o.gtin) === key) { o.gtin = (o.gtinAlt || [])[0] || ""; o.gtinAlt = (o.gtinAlt || []).slice(1); }
      else o.gtinAlt = (o.gtinAlt || []).filter((x) => codeKey(x) !== key);
      o.gs = now;
    }
    if (codesOf(it).some((x) => codeKey(x) === key)) return { item: it, added: false, moved: [] as string[] };
    if (!it.gtin) it.gtin = code;
    else it.gtinAlt = [...(it.gtinAlt || []), code].slice(-10);
    it.gs = now;
    await c.query("UPDATE docs SET data = jsonb_set(data, '{ov}', $2::jsonb), updated_at = now() WHERE org_id = $1 AND col = 'config' AND id = 'items'", [orgId, JSON.stringify(ov)]);
    return { item: it, added: true, moved: others.map((o) => o.name) };
  });
  if (res.added) syncOrgCatalogLater(orgId);
  if (res.added) await audit(opts.actor, "koblet strekkode til vare", `${code} → ${res.item.name}${res.moved.length ? ` (flyttet fra ${res.moved.join(", ")})` : ""}`, orgId);
  return res;
}

/** Fjerner en strekkode fra en vare. */
export async function unlinkCode(orgId: number, itemId: string, rawCode: string, actor: string) {
  const key = codeKey(rawCode);
  const it = await inTx(async (c) => {
    const ov = await lockItems(c, orgId);
    const it = ov[itemId];
    if (!it || it.removed || !it.custom) throw new ScanError("Fant ikke varen.", 404);
    if (!codesOf(it).some((x) => codeKey(x) === key)) return it;
    if (it.gtin && codeKey(it.gtin) === key) { it.gtin = (it.gtinAlt || [])[0] || ""; it.gtinAlt = (it.gtinAlt || []).slice(1); }
    else it.gtinAlt = (it.gtinAlt || []).filter((x) => codeKey(x) !== key);
    it.gs = Date.now();
    await c.query("UPDATE docs SET data = jsonb_set(data, '{ov}', $2::jsonb), updated_at = now() WHERE org_id = $1 AND col = 'config' AND id = 'items'", [orgId, JSON.stringify(ov)]);
    return it;
  });
  syncOrgCatalogLater(orgId);
  await audit(actor, "fjernet strekkode fra vare", `${rawCode} ← ${it.name}`, orgId);
  return it;
}

export type NewItem = { name?: unknown; supplier?: unknown; itemNo?: unknown; unit?: unknown; price?: unknown; storage?: unknown; category?: unknown; subcategory?: unknown; pack?: unknown; shelfDays?: unknown; code?: unknown };

const num = (v: unknown) => { const n = Number(String(v ?? "").replace(",", ".")); return v == null || v === "" || !isFinite(n) ? null : n; };

/** Ny vare fra skanneren (administrator). Samme felt og nummerering som «+ Ny vare» i appen. */
export async function createItem(orgId: number, b: NewItem, actor: string) {
  const name = String(b.name ?? "").trim().toUpperCase().slice(0, 120);
  if (!name) throw new ScanError("Fyll inn varenavn.");
  const code = String(b.code ?? "").replace(/\s+/g, "").slice(0, 60);
  const stor = (STORES as readonly string[]).includes(String(b.storage)) ? String(b.storage) : "";
  const item = await inTx(async (c) => {
    const setRow = (await c.query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'settings' FOR UPDATE", [orgId])).rows[0];
    const settings = (setRow?.data ?? { suppliers: {} }) as { suppliers?: Record<string, Sup & Record<string, unknown>>; cats?: { name: string; stocked?: boolean }[] };
    settings.suppliers = settings.suppliers || {};
    let sup = String(b.supplier ?? "").trim().toUpperCase();
    if (sup && !settings.suppliers[sup]) throw new ScanError("Ukjent leverandør.");
    if (!sup) {
      // Uten leverandør: plassholderen «Uten leverandør», som i Kom i gang (kobles til riktig leverandør senere under Varer)
      sup = NO_SUP;
      if (!settings.suppliers[NO_SUP]) {
        settings.suppliers[NO_SUP] = { name: "Uten leverandør", placeholder: true, orgnr: "", wd: [], days: "", interval: 7, lead: 1, safety: 2, notes: "Varer importert uten leverandør. Koble dem til riktig leverandør under Varer.", fees: "", contacts: [] };
        await c.query(
          `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, 'config', 'settings', $2, now())
           ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [orgId, JSON.stringify(settings)]
        );
      }
    }
    const ov = await lockItems(c, orgId);
    const live = Object.values(ov).filter((o) => o && o.custom && !o.removed);
    if (code && live.some((o) => codesOf(o).some((x) => codeKey(x) === codeKey(code)))) throw new ScanError("Strekkoden er allerede koblet til en vare.", 409);
    // Varenummer: leverandørens, ellers samme vare (samme navn) sitt, ellers nytt RE-nummer
    let no = String(b.itemNo ?? "").trim().slice(0, 40);
    const nn = name.replace(/[^A-ZÆØÅ0-9]+/g, " ").trim();
    if (!no) no = live.find((o) => o.sup === sup && String(o.name || "").toUpperCase().replace(/[^A-ZÆØÅ0-9]+/g, " ").trim() === nn && o.no)?.no || "";
    if (!no) {
      let max = 0;
      Object.values(ov).forEach((o) => { const m = String(o?.no || "").match(/^RE-(\d{6})$/i); if (m) max = Math.max(max, Number(m[1])); });
      no = "RE-" + String(max + 1).padStart(6, "0");
    }
    const ex = live.find((o) => o.sup === sup && normNo(o.no) === normNo(no));
    if (ex) throw new ScanError(`Varen finnes allerede: ${ex.name}.`, 409, { itemId: ex.id });
    let id = sup + "-" + no.replace(/[^A-Za-z0-9]/g, "");
    if (ov[id] && !ov[id].removed) throw new ScanError("Varen finnes allerede.", 409, { itemId: id });
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) id = sup + "-" + Date.now().toString(36);
    const group = String(b.category ?? "").slice(0, 60), cat = String(b.subcategory ?? "").slice(0, 60);
    const stocked = (settings.cats || []).find((x) => x.name === group)?.stocked !== false;
    const it: ScanItem = {
      id, custom: true, removed: false, sup, no, name, unit: String(b.unit ?? "stk").trim().toLowerCase().slice(0, 20) || "stk",
      price: Math.round((num(b.price) ?? 0) * 100) / 100, stor, group, cat, active: stocked, area: "Kjøkken",
      manual: null, shelf: num(b.shelfDays), pack: num(b.pack) || 1, h100: 0, gtin: code, ...(code ? { gs: Date.now() } : {}),
    };
    Object.assign(it, { b13: 0, b6: 0, ndel: 0, last: null, source: "skanner", priceHist: [] });
    ov[id] = it;
    await c.query("UPDATE docs SET data = jsonb_set(data, '{ov}', $2::jsonb), updated_at = now() WHERE org_id = $1 AND col = 'config' AND id = 'items'", [orgId, JSON.stringify(ov)]);
    return it;
  });
  syncOrgCatalogLater(orgId);
  await audit(actor, "la til vare fra skanner", `${item.name}${item.gtin ? ` (${item.gtin})` : ""}`, orgId);
  return item;
}
