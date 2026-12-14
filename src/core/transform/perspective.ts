import type { Img } from '../filters';

/*
 * Projektivní transformace (homografie) – zkreslení, perspektiva, perspektivní oříznutí. Čistá matematika
 * a převzorkování nad poli pixelů (bez DOM), takže jde testovat.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Čtyřúhelník: rohy v pořadí vlevo nahoře, vpravo nahoře, vpravo dole, vlevo dole. */
export type Quad = [Pt, Pt, Pt, Pt];

/** Matice 3 × 3 po řádcích: x' = (m0 x + m1 y + m2) / (m6 x + m7 y + m8), y' = (m3 x + m4 y + m5) / (…). */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Homografie jednotkového čtverce (0,0)–(1,1) na čtyřúhelník (Heckbert). */
export function squareToQuad(q: readonly Pt[]): Mat3 {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return [p1.x - p0.x, p3.x - p0.x, p0.x, p1.y - p0.y, p3.y - p0.y, p0.y, 0, 0, 1];
  }
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  }
  return r as Mat3;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const k = 1 / det;
  return [
    A * k,
    -(b * i - c * h) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    -(a * f - c * d) * k,
    C * k,
    -(a * h - b * g) * k,
    (a * e - b * d) * k,
  ];
}

export function project(m: Mat3, x: number, y: number): Pt {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** Homografie, která převede rohy `src` na rohy `dst`. */
export function quadToQuad(src: readonly Pt[], dst: readonly Pt[]): Mat3 {
  return multiply(squareToQuad(dst), invert(squareToQuad(src)));
}

/** Homografie obdélníku 0..w × 0..h (rohy v pořadí čtyřúhelníku) na čtyřúhelník. */
export function rectToQuad(w: number, h: number, q: readonly Pt[]): Mat3 {
  return multiply(squareToQuad(q), [1 / w, 0, 0, 0, 1 / h, 0, 0, 0, 1]);
}

/** Je čtyřúhelník rovnoběžník (transformace afinní, stačí Canvas 2D)? */
export function isParallelogram(q: readonly Pt[], eps = 1e-3): boolean {
  return Math.abs(q[0].x + q[2].x - q[1].x - q[3].x) < eps && Math.abs(q[0].y + q[2].y - q[1].y - q[3].y) < eps;
}

/** Konvexní nedegenerovaný čtyřúhelník (jen ten jde projektivně zobrazit z obdélníku bez „přetočení“). */
export function isConvexQuad(q: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/** Obsah mnohoúhelníku (absolutní hodnota). */
export function polygonArea(q: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const n = q[(i + 1) % q.length];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

/** Bod uvnitř konvexního i nekonvexního mnohoúhelníku (sudo-liché pravidlo). */
export function pointInPolygon(q: readonly Pt[], p: Pt): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i];
    const b = q[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Seřadí body kolem těžiště a začne levým horním (nejmenší x + y) – pořadí čtyřúhelníku. */
export function orderQuad(points: readonly Pt[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const sorted = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let first = 0;
  sorted.forEach((p, i) => {
    if (p.x + p.y < sorted[first].x + sorted[first].y) first = i;
  });
  return [0, 1, 2, 3].map((i) => sorted[(first + i) % 4]) as Quad;
}

/** Výchozí velikost výsledku: delší z protějších stran (bez zmenšení detailu). */
export function autoCropSize(q: Quad): { width: number; height: number } {
  const len = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  return {
    width: Math.max(1, Math.round(Math.max(len(q[0], q[1]), len(q[3], q[2])))),
    height: Math.max(1, Math.round(Math.max(len(q[0], q[3]), len(q[1], q[2])))),
  };
}

/**
 * Zapíše do `out[o..o+3]` pixel zdroje v bodě (u, v) (pixel i má střed v i + 0,5): bilineárně s předem vynásobenou
 * alfou (mimo zdroj průhledno → měkký okraj), nebo nejbližší soused. Průhledný výsledek nic nezapíše.
 */
export function sampleInto(src: Img, u: number, v: number, smooth: boolean, out: Uint8ClampedArray, o: number): void {
  const sw = src.width;
  const sh = src.height;
  const s = src.data;
  if (!smooth) {
    const ix = Math.floor(u);
    const iy = Math.floor(v);
    if (ix < 0 || iy < 0 || ix >= sw || iy >= sh) return;
    const i = (iy * sw + ix) * 4;
    if (!s[i + 3]) return;
    out[o] = s[i];
    out[o + 1] = s[i + 1];
    out[o + 2] = s[i + 2];
    out[o + 3] = s[i + 3];
    return;
  }
  const fx = u - 0.5;
  const fy = v - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  if (ix < -1 || iy < -1 || ix >= sw || iy >= sh) return;
  const tx = fx - ix;
  const ty = fy - iy;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let k = 0; k < 4; k++) {
    const cx = ix + (k & 1);
    const cy = iy + (k >> 1);
    if (cx < 0 || cy < 0 || cx >= sw || cy >= sh) continue;
    const wgt = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty);
    const i = (cy * sw + cx) * 4;
    const wa = wgt * s[i + 3];
    r += s[i] * wa;
    g += s[i + 1] * wa;
    b += s[i + 2] * wa;
    a += wa;
  }
  if (a <= 0) return;
  out[o] = r / a;
  out[o + 1] = g / a;
  out[o + 2] = b / a;
  out[o + 3] = a;
}

/**
 * Projektivní převzorkování. `inv` převádí souřadnice výstupu (dokumentu) na souřadnice zdroje (pixel i má střed
 * v i + 0,5). Výstup má velikost `width × height` a levý horní roh v (`x0`, `y0`). Mimo zdroj je průhledno;
 * `smooth` = bilineární interpolace s předem vynásobenou alfou (měkké okraje), jinak nejbližší soused (náhled).
 */
export function warpImage(src: Img, inv: Mat3, x0: number, y0: number, width: number, height: number, smooth = true): Img {
  const out = new Uint8ClampedArray(width * height * 4);
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = inv;
  for (let y = 0; y < height; y++) {
    const py = y0 + y + 0.5;
    // Řádek: čitatelé i jmenovatel jsou lineární v x – stačí přičítat.
    let nx = m0 * (x0 + 0.5) + m1 * py + m2;
    let ny = m3 * (x0 + 0.5) + m4 * py + m5;
    let nw = m6 * (x0 + 0.5) + m7 * py + m8;
    let o = y * width * 4;
    for (let x = 0; x < width; x++, o += 4, nx += m0, ny += m3, nw += m6) {
      if (nw <= 1e-12) continue;
      sampleInto(src, nx / nw, ny / nw, smooth, out, o);
    }
  }
  return { data: out, width, height };
}
