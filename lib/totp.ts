// Tidsbaserte engangskoder (TOTP, RFC 6238 / RFC 4226): 6 sifre, 30 sekunder, HMAC-SHA1 – det autentiseringsapper
// som Google Authenticator, Microsoft Authenticator, 1Password og Authy bruker.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

export const stepNow = (t = Date.now()) => Math.floor(t / 1000 / 30);

/** Gir tidssteget koden gjelder for (±1 steg for klokkeavvik), eller null. Steg som er brukt før, avvises (lastStep). */
export function verifyTotp(secretB32: string, code: string, lastStep: number | null, t = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const now = stepNow(t);
  for (const s of [now, now - 1, now + 1]) {
    if (lastStep != null && s <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(c))) return s;
  }
  return null;
}

export function otpauthUrl(secretB32: string, account: string, issuer = "Restoq") {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Reservekoder: 10 koder på formen xxxx-xxxx (brukes én gang hver) */
export function newRecoveryCodes(n = 10): string[] {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: n }, () => { const b = randomBytes(8); return Array.from(b, (x) => a[x % a.length]).join("").replace(/^(.{4})/, "$1-"); });
}
