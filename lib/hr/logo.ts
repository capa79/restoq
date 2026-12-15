import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { dataUrlBuffer } from "../brand";
import { db } from "../db";
import type { Logo } from "./contract";

/** Kundens logo (whitelabel-profilen) som PNG – øverst i avtalene. Ingen logo = ingen feil. */
export async function loadLogo(orgId: number | string): Promise<Logo> {
  try {
    const brand = (await (await db()).query("SELECT data FROM docs WHERE org_id = $1 AND col = 'config' AND id = 'brand'", [orgId])).rows[0]?.data as { logo?: string | null } | undefined;
    const src = brand?.logo;
    if (typeof src !== "string") return null;
    let raw: Buffer | null = null;
    if (src.startsWith("data:image/")) raw = dataUrlBuffer(src);
    else if (/^\/[\w./-]+$/.test(src) && !src.includes("..")) raw = await readFile(path.join(process.cwd(), "public", src));
    if (!raw) return null;
    const png = await sharp(raw, { density: 300 }).resize(600, 600, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const m = await sharp(png).metadata();
    if (!m.width || !m.height) return null;
    return { png, w: m.width, h: m.height, dataUrl: `data:image/png;base64,${png.toString("base64")}` };
  } catch { return null; }
}
