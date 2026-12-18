// Farger i resultatregnskapet (P/L, budsjett og utskrifter). Kundens farger brukes, men ikke rødt: i et regnskap leses
// rødt som tap eller avvik, så en rød merkefarge (som About Contrasts' #BC0E0E) gjør at helt vanlige linjer ser negative ut.
// Rødlige farger byttes da mot nøytrale (mørk skifer og stålblå). Samme regel finnes i lib/pl/client.js (plSafeColor).
export const PL_NEUTRAL_HEAD = "#1F2933";
export const PL_NEUTRAL_ACCENT = "#3D5A73";

function hsl(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
/** Rød, rosa eller rødbrun nok til å leses som «negativt» (svært mørke og nesten grå farger regnes som nøytrale) */
export function isReddish(hex: string): boolean {
  const c = hsl(hex);
  if (!c) return false;
  const [h, s, l] = c;
  return (h <= 20 || h >= 335) && s >= 0.3 && l >= 0.1 && l <= 0.85;
}
/** Kundens farge, eller den nøytrale når kundens er rødlig */
export const plSafe = (hex: string, neutral: string) => (isReddish(hex) ? neutral : hex);
