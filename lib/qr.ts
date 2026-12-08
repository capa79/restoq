// Liten QR-kodegenerator (ISO/IEC 18004) for oppsett av tofaktor: byte-modus, feilretting M, versjon 1–10.
// Uten eksterne pakker. Gir SVG.

// [totalt antall kodeord, ec per blokk, [[antall blokker, dataord per blokk], ...]]
const M_TABLE: [number, number, [number, number][]][] = [
  [26, 10, [[1, 16]]], [44, 16, [[1, 28]]], [70, 26, [[1, 44]]], [100, 18, [[2, 32]]], [134, 24, [[2, 43]]],
  [172, 16, [[4, 27]]], [196, 18, [[4, 31]]], [242, 22, [[2, 38], [2, 39]]], [292, 22, [[3, 36], [2, 37]]], [346, 26, [[4, 43], [1, 44]]],
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// GF(256), primitivt polynom 0x11D
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsEc(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); }
    gen = next;
  }
  const res = new Array(n).fill(0);
  for (const d of data) {
    const f = d ^ res[0];
    res.shift(); res.push(0);
    for (let j = 0; j < n; j++) res[j] ^= mul(gen[j + 1], f);
  }
  return res;
}

function bch(value: number, poly: number, bits: number) {
  const deg = (p: number) => 31 - Math.clz32(p);
  let v = value << (deg(poly));
  while (deg(v) >= deg(poly)) v ^= poly << (deg(v) - deg(poly));
  return (value << bits) | v;
}

export function qrMatrix(text: string): boolean[][] {
  const bytes = Array.from(Buffer.from(text, "utf8"));
  let ver = 0;
  for (; ver < 10; ver++) {
    const dataCap = M_TABLE[ver][2].reduce((s, [b, d]) => s + b * d, 0);
    const bits = 4 + (ver < 9 ? 8 : 16) + bytes.length * 8;
    if (bits <= dataCap * 8) break;
  }
  if (ver >= 10) throw new Error("For lang tekst for QR-koden");
  const [total, ecLen, groups] = M_TABLE[ver];
  const dataCap = groups.reduce((s, [b, d]) => s + b * d, 0);

  // Databiter
  const bits: number[] = [];
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, ver < 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, dataCap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0; data.length < dataCap; pad++) data.push(pad % 2 ? 0x11 : 0xec);

  // Blokker, feilretting og fletting
  const blocks: number[][] = [], ecs: number[][] = [];
  let off = 0;
  for (const [count, len] of groups) for (let i = 0; i < count; i++) { const b = data.slice(off, off + len); off += len; blocks.push(b); ecs.push(rsEc(b, ecLen)); }
  const code: number[] = [];
  const maxLen = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) code.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) code.push(e[i]);
  if (code.length !== total) throw new Error("QR: feil lengde");

  const size = 17 + 4 * (ver + 1);
  const m: (boolean | null)[][] = Array.from({ length: size }, () => new Array(size).fill(null));
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r: number, c: number, v: boolean) => { m[r][c] = v; fixed[r][c] = true; };

  // Finnermønstre med skiller
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const rr = r0 + r, cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      set(rr, cc, on);
    }
  }
  // Justeringsmønstre
  const al = ALIGN[ver];
  for (const r of al) for (const c of al) {
    if (fixed[r][c]) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  // Tidsmønstre
  for (let i = 8; i < size - 8; i++) { if (!fixed[6][i]) set(6, i, i % 2 === 0); if (!fixed[i][6]) set(i, 6, i % 2 === 0); }
  // Mørk modul og reserverte felt for format/versjon
  set(size - 8, 8, true);
  for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(8, i, false); if (!fixed[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { if (!fixed[8][size - 1 - i]) set(8, size - 1 - i, false); if (!fixed[size - 1 - i][8]) set(size - 1 - i, 8, false); }
  const verNo = ver + 1;
  if (verNo >= 7) {
    const v = bch(verNo, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const b = ((v >>> i) & 1) === 1; set(size - 11 + (i % 3), Math.floor(i / 3), b); set(Math.floor(i / 3), size - 11 + (i % 3), b); }
  }

  // Plassering i sikksakk
  const all: number[] = [];
  for (const cw of code) for (let i = 7; i >= 0; i--) all.push((cw >>> i) & 1);
  let k = 0, up = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const cc of [c, c - 1]) if (!fixed[r][cc]) { m[r][cc] = k < all.length ? all[k] === 1 : false; k++; }
    }
    up = !up;
  }

  const MASKS: ((r: number, c: number) => boolean)[] = [
    (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const build = (mask: number) => {
    const g = m.map((row, r) => row.map((v, c) => (fixed[r][c] ? !!v : !!v !== MASKS[mask](r, c))));
    const f = bch((0b00 << 3) | mask, 0x537, 10) ^ 0x5412; // feilretting M = 00
    const bit = (i: number) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) g[i][8] = bit(i);
    g[7][8] = bit(6); g[8][8] = bit(7); g[8][7] = bit(8);
    for (let i = 9; i < 15; i++) g[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) g[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) g[size - 15 + i][8] = bit(i);
    return g;
  };
  const penalty = (g: boolean[][]) => {
    let p = 0;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < size; i++) {
      let run = 1;
      for (let j = 1; j < size; j++) {
        const a = pass ? g[j][i] : g[i][j], b = pass ? g[j - 1][i] : g[i][j - 1];
        if (a === b) run++; else { if (run >= 5) p += run - 2; run = 1; }
      }
      if (run >= 5) p += run - 2;
    }
    for (let r = 0; r < size - 1; r++) for (let c = 0; c < size - 1; c++) if (g[r][c] === g[r + 1][c] && g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c + 1]) p += 3;
    const pat = [true, false, true, true, true, false, true, false, false, false, false];
    const rev = [...pat].reverse();
    for (let r = 0; r < size; r++) for (let c = 0; c <= size - 11; c++) for (const pt of [pat, rev]) {
      if (pt.every((v, i) => g[r][c + i] === v)) p += 40;
      if (pt.every((v, i) => g[c + i][r] === v)) p += 40;
    }
    const dark = g.flat().filter(Boolean).length;
    p += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
    return p;
  };
  let best: boolean[][] = build(0), bestP = penalty(best);
  for (let mask = 1; mask < 8; mask++) { const g = build(mask), pp = penalty(g); if (pp < bestP) { best = g; bestP = pp; } }
  return best;
}

export function qrSvg(text: string, scale = 5, quiet = 4): string {
  const g = qrMatrix(text);
  const n = g.length + quiet * 2;
  let d = "";
  g.forEach((row, r) => row.forEach((v, c) => { if (v) d += `M${c + quiet} ${r + quiet}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * scale}" height="${n * scale}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
