import type { PoolClient } from "pg";
import { db } from "../db";

export async function inTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await (await db()).connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const validDate = (s: unknown) => typeof s === "string" && DATE_RE.test(s) && !isNaN(Date.parse(s));
export const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const numIn = (v: unknown) => { const n = Number(String(v ?? "").replace(",", ".")); return v == null || v === "" || !isFinite(n) ? null : n; };
