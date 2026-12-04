// Hvelv: innlogginger kunden lagrer i Restoq (f.eks. til kassasystemets nettside) så Restoq kan hente tall automatisk.
// Brukernavn og passord krypteres med AES-GCM (lib/crypto.ts, SECRET_KEY) og sendes aldri tilbake til nettleseren –
// bare til serverkoden som bruker dem (f.eks. henting fra Katria). Bare administrator kan se listen og endre.
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { decrypt, encrypt } from "./crypto";

export const VAULT_COL = "vault";
export type VaultKind = "katria" | "annet";
type Stored = { id: string; name: string; kind: VaultKind; url: string; note: string; secret: string; userHint: string; createdAt: string; updatedAt: string; updatedBy: string; lastUsedAt?: string | null; lastResult?: string | null };
export type VaultItem = Omit<Stored, "secret">;
export type VaultSecret = { username: string; password: string };

const hint = (u: string) => (u.length <= 3 ? "•••" : u.includes("@") ? u.replace(/^(.).*(@.*)$/, "$1•••$2") : `${u.slice(0, 2)}•••${u.slice(-1)}`);
const pub = (s: Stored): VaultItem => { const { secret: _secret, ...rest } = s; void _secret; return rest; };
export const cleanUrl = (u: unknown) => { const s = String(u ?? "").trim(); if (!s) return ""; try { const x = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : ""; } catch { return ""; } };

async function all(orgId: number): Promise<Stored[]> {
  return (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = $2 ORDER BY id", [orgId, VAULT_COL])).rows.map((r) => r.data as Stored);
}
async function put(orgId: number, s: Stored) {
  await (await db()).query(
    `INSERT INTO docs (org_id, col, id, data, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (org_id, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [orgId, VAULT_COL, s.id, JSON.stringify(s)]);
}

export const listVault = async (orgId: number) => (await all(orgId)).map(pub);

/** Lagre ny eller endre. Tomt passord ved endring beholder det gamle. */
export async function saveVault(orgId: number, by: string, x: { id?: string; name?: string; kind?: string; url?: string; note?: string; username?: string; password?: string }): Promise<VaultItem> {
  const items = await all(orgId);
  const prev = x.id ? items.find((i) => i.id === x.id) : undefined;
  if (x.id && !prev) throw new Error("Fant ikke innloggingen.");
  if (!prev && items.length >= 30) throw new Error("Hvelvet har plass til 30 innlogginger.");
  const old: VaultSecret = prev ? (JSON.parse(decrypt(prev.secret)) as VaultSecret) : { username: "", password: "" };
  const username = x.username != null && String(x.username).trim() !== "" ? String(x.username).trim().slice(0, 200) : old.username;
  const password = x.password != null && String(x.password) !== "" ? String(x.password).slice(0, 500) : old.password;
  if (!username || !password) throw new Error("Fyll inn brukernavn og passord.");
  const name = String(x.name ?? prev?.name ?? "").trim().slice(0, 80);
  if (!name) throw new Error("Gi innloggingen et navn.");
  const now = new Date().toISOString();
  const s: Stored = {
    id: prev?.id ?? "v" + Date.now().toString(36) + randomBytes(3).toString("hex"),
    name, kind: (x.kind === "katria" ? "katria" : x.kind === "annet" ? "annet" : prev?.kind ?? "annet") as VaultKind,
    url: x.url != null ? cleanUrl(x.url) : prev?.url ?? "", note: String(x.note ?? prev?.note ?? "").slice(0, 500),
    secret: encrypt(JSON.stringify({ username, password })), userHint: hint(username),
    createdAt: prev?.createdAt ?? now, updatedAt: now, updatedBy: by, lastUsedAt: prev?.lastUsedAt ?? null, lastResult: prev?.lastResult ?? null,
  };
  await put(orgId, s);
  return pub(s);
}

export async function deleteVault(orgId: number, id: string) {
  await (await db()).query("DELETE FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [orgId, VAULT_COL, id]);
}

/** Bare for serverkode: hent innloggingen (f.eks. første av typen «katria») og noter bruken */
export async function useVaultSecret(orgId: number, kind: VaultKind): Promise<{ item: VaultItem; secret: VaultSecret } | null> {
  const s = (await all(orgId)).find((i) => i.kind === kind);
  if (!s) return null;
  return { item: pub(s), secret: JSON.parse(decrypt(s.secret)) as VaultSecret };
}
export async function noteVaultUse(orgId: number, id: string, result: string) {
  const s = (await all(orgId)).find((i) => i.id === id);
  if (!s) return;
  s.lastUsedAt = new Date().toISOString(); s.lastResult = result.slice(0, 300);
  await put(orgId, s);
}
