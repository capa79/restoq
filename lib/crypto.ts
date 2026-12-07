import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// AES-256-GCM med nøkkel avledet fra SECRET_KEY (minst 32 tegn, settes i Render).
function key(): Buffer {
  const s = process.env.SECRET_KEY ?? "";
  if (s.length < 32) throw new Error("SECRET_KEY mangler eller er kortere enn 32 tegn.");
  return createHash("sha256").update(s).digest();
}
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}
/** Binærfiler (arbeidsavtaler i personalregisteret): «RQE1» + iv (12) + tag (16) + kryptert innhold, AES-256-GCM */
const MAGIC = Buffer.from("RQE1");
export function encryptBuf(data: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), enc]);
}
export function isEncryptedBuf(data: Buffer) { return data.length > 32 && data.subarray(0, 4).equals(MAGIC); }
export function decryptBuf(data: Buffer): Buffer {
  const d = createDecipheriv("aes-256-gcm", key(), data.subarray(4, 16));
  d.setAuthTag(data.subarray(16, 32));
  return Buffer.concat([d.update(data.subarray(32)), d.final()]);
}
export function decrypt(blob: string): string {
  const [v, iv, tag, enc] = blob.split(".");
  if (v !== "v1") throw new Error("Ukjent format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
