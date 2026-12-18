// Innlogging for skanner-appen (Restoq Skann).
// Telefonen kobles til en bruker ved å skanne en QR-kode i Restoq (engangskode, 10 minutter).
// Appen får da et eget enhetstoken (rs_…) som bare gjelder Restoq-registreringer for den kunden.
// Tilgangene leses fra brukeren ved hvert kall, så endrede tilganger gjelder med en gang, og tokenet kan trekkes tilbake i Restoq.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "../db";
import { permsOf, type Perms } from "../perms";

export type ScanUser = {
  id: number;
  email: string;
  name: string;
  role: string;
  perms: Perms;
  orgId: number;
  orgName: string;
  deviceId: number;
  deviceName: string;
  /** Til hendelsesloggen og «registrert av» */
  label: string;
  canWrite: boolean;
  canManage: boolean;
};

export const PAIR_MINUTES = 10;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export const sjson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

// Uten tegn som er lette å blande (0/O, 1/I/L)
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const normCode = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Lager en engangskode for å koble en telefon til brukeren (vises som QR-kode og som tekst). */
export async function createPairing(userId: number, orgId: number) {
  let code = "";
  for (let i = 0; i < 10; i++) code += ALPHA[randomInt(ALPHA.length)];
  const p = await db();
  await p.query("DELETE FROM scan_pairings WHERE expires_at < now() - interval '1 day'");
  // Bare én gyldig kode per bruker om gangen
  await p.query("DELETE FROM scan_pairings WHERE user_id = $1 AND used_at IS NULL", [userId]);
  const r = await p.query(`INSERT INTO scan_pairings (code_hash, user_id, org_id, expires_at) VALUES ($1, $2, $3, now() + ($4 || ' minutes')::interval) RETURNING expires_at`, [hash(code), userId, orgId, String(PAIR_MINUTES)]);
  return { code, expiresAt: new Date(r.rows[0].expires_at).toISOString() };
}

/** Bytter en engangskode mot et enhetstoken. Null hvis koden er ukjent, brukt eller utløpt. */
export async function redeemPairing(code: string, deviceName: string) {
  const c = normCode(code);
  if (c.length !== 10) return null;
  const p = await db();
  const r = (await p.query(
    `UPDATE scan_pairings SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id, org_id`,
    [hash(c)]
  )).rows[0];
  if (!r) return null;
  const token = "rs_" + randomBytes(32).toString("base64url");
  const name = deviceName.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 60) || "iPhone";
  const d = (await p.query("INSERT INTO scan_devices (user_id, org_id, name, token_hash) VALUES ($1, $2, $3, $4) RETURNING id", [r.user_id, r.org_id, name, hash(token)])).rows[0];
  return { token, deviceId: Number(d.id), userId: Number(r.user_id), orgId: Number(r.org_id), name };
}

/** Skanner-brukeren fra Authorization: Bearer rs_…  write = kallet registrerer noe (krever Restoq «Registrere»). */
export async function scanAuth(req: Request, write = false): Promise<ScanUser | NextResponse> {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(rs_[A-Za-z0-9_-]{30,})$/.exec(h.trim());
  if (!m) return sjson({ error: "unauthorized", message: "Telefonen er ikke koblet til Restoq. Skann QR-koden i Restoq på nytt." }, 401);
  const p = await db();
  const r = (await p.query(
    `SELECT d.id AS device_id, d.name AS device_name, d.org_id, d.last_used_at, o.name AS org_name,
            u.id, u.email, u.name, u.role, u.modules, u.must_change_password, u.org_id AS user_org
       FROM scan_devices d JOIN users u ON u.id = d.user_id JOIN orgs o ON o.id = d.org_id
      WHERE d.token_hash = $1 AND d.revoked_at IS NULL AND o.archived_at IS NULL`,
    [hash(m[1])]
  )).rows[0];
  // Brukeren må fortsatt høre til kunden (Restoq-administratorer kan koble seg til en hvilken som helst kunde)
  if (!r || (r.role !== "admin" && Number(r.user_org) !== Number(r.org_id))) return sjson({ error: "unauthorized", message: "Koblingen er fjernet. Skann QR-koden i Restoq på nytt." }, 401);
  if (r.must_change_password) return sjson({ error: "forbidden", message: "Logg inn i Restoq og velg eget passord først." }, 403);
  const perms = permsOf(r.role, Array.isArray(r.modules) ? r.modules : []);
  if (perms.restoq === "none") return sjson({ error: "forbidden", message: "Du har ikke tilgang til Restoq. Spør administratoren." }, 403);
  if (write && perms.restoq !== "write") return sjson({ error: "forbidden", message: "Du har bare lesetilgang i Restoq." }, 403);
  if (!r.last_used_at || Date.now() - new Date(r.last_used_at).getTime() > 5 * 60 * 1000) {
    p.query("UPDATE scan_devices SET last_used_at = now() WHERE id = $1", [r.device_id]).catch(() => {});
  }
  return {
    id: Number(r.id), email: r.email, name: r.name || r.email, role: r.role, perms,
    orgId: Number(r.org_id), orgName: r.org_name, deviceId: Number(r.device_id), deviceName: r.device_name,
    label: `${r.email} (skanner)`,
    canWrite: perms.restoq === "write",
    canManage: r.role === "owner" || r.role === "admin",
  };
}

/**
 * Samme registrering sendt to ganger (f.eks. etter nettbrudd) skal bare telle én gang.
 * Appen sender en unik opId per registrering; svaret lagres og sendes igjen ved ny sending.
 */
export async function onceOp(orgId: number, opId: unknown, fn: () => Promise<{ status: number; body: Record<string, unknown> }>) {
  const id = typeof opId === "string" && /^[A-Za-z0-9_.:-]{8,80}$/.test(opId) ? opId : null;
  if (!id) return sjson({ error: "invalid", message: "opId mangler (unik id per registrering, 8–80 tegn)." }, 422);
  const p = await db();
  const prev = (await p.query("SELECT result FROM scan_ops WHERE org_id = $1 AND op_id = $2", [orgId, id])).rows[0];
  if (prev) return sjson({ ...prev.result, duplicate: true }, 200);
  const res = await fn();
  if (res.status < 300) {
    await p.query("INSERT INTO scan_ops (org_id, op_id, result) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [orgId, id, JSON.stringify(res.body)]);
    p.query("DELETE FROM scan_ops WHERE created_at < now() - interval '30 days'").catch(() => {});
  }
  return sjson(res.body, res.status);
}
