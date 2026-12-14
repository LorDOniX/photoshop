import type { Img } from '../filters';
import { corners, type Point, type Transform } from './geometry';
import { project, rectToQuad, sampleInto } from './perspective';

/*
 * Deformace (warp): obraz se zobrazí na bikubickou Bézierovu plochu 4 × 4 řídicích bodů (vlastní deformace), nebo
 * podle předvolby (oblouk, vlajka, ryba…) vůči rámečku transformace. Předvolba jde kdykoli převést na síť (proložením
 * plochy 16 body) a dál upravovat. Vykreslení: plocha se rozdělí na malé trojúhelníky (afinní uvnitř) a každý pixel
 * se navzorkuje ze zdroje. Čisté funkce bez DOM.
 */

export type WarpStyle =
  | 'custom'
  | 'arc'
  | 'arcLower'
  | 'arcUpper'
  | 'arch'
  | 'bulge'
  | 'shellLower'
  | 'shellUpper'
  | 'flag'
  | 'wave'
  | 'fish'
  | 'rise'
  | 'fisheye'
  | 'inflate'
  | 'squeeze'
  | 'twist';

export const WARP_STYLES: Array<{ value: WarpStyle; label: string }> = [
  { value: 'custom', label: 'Vlastní' },
  { value: 'arc', label: 'Oblouk' },
  { value: 'arcLower', label: 'Oblouk dolů' },
  { value: 'arcUpper', label: 'Oblouk nahoru' },
  { value: 'arch', label: 'Klenba' },
  { value: 'bulge', label: 'Vypouklý' },
  { value: 'shellLower', label: 'Lastura dolů' },
  { value: 'shellUpper', label: 'Lastura nahoru' },
  { value: 'flag', label: 'Vlajka' },
  { value: 'wave', label: 'Vlna' },
  { value: 'fish', label: 'Ryba' },
  { value: 'rise', label: 'Stoupání' },
  { value: 'fisheye', label: 'Rybí oko' },
  { value: 'inflate', label: 'Nafouknout' },
  { value: 'squeeze', label: 'Zmáčknout' },
  { value: 'twist', label: 'Zkroutit' },
];

export interface Warp {
  style: WarpStyle;
  /** Ohyb −1..1 (−100 až 100 %). */
  bend: number;
  /** Vodorovné / svislé zkreslení −1..1. */
  hDistort: number;
  vDistort: number;
  /** Předvolba ve svislém směru. */
  vertical: boolean;
  /**
   * Vlastní deformace: 16 řídicích bodů bikubické Bézierovy plochy v dokumentu – po řádcích (v = 0, ⅓, ⅔, 1),
   * v každém u = 0 … 1, v pořadí zdroje (u = 0 je levý okraj zdrojového obrázku).
   */
  mesh?: Point[];
}

/** Zobrazení zdroje: (u, v) ∈ 0..1 (souřadnice zdroje) → bod v dokumentu. */
export type WarpFn = (u: number, v: number) => Point;

// ---- Bézierova plocha ----

function bernstein(t: number): [number, number, number, number] {
  const s = 1 - t;
  return [s * s * s, 3 * t * s * s, 3 * t * t * s, t * t * t];
}

export function bezierPoint(mesh: readonly Point[], u: number, v: number): Point {
  const bu = bernstein(u);
  const bv = bernstein(v);
  let x = 0;
  let y = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const w = bv[j] * bu[i];
      x += mesh[j * 4 + i].x * w;
      y += mesh[j * 4 + i].y * w;
    }
  }
  return { x, y };
}

/** Inverze matice Bernsteinových polynomů v bodech 0, ⅓, ⅔, 1 (proložení plochy body). */
const FIT: number[][] = (() => {
  const n = [0, 1, 2, 3].map((a) => bernstein(a / 3) as number[]);
  // Gaussova eliminace [N | I].
  const m = n.map((row, i) => [...row, ...[0, 1, 2, 3].map((k) => (k === i ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c];
    for (let k = 0; k < 8; k++) m[c][k] /= d;
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = m[r][c];
      for (let k = 0; k < 8; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row) => row.slice(4));
})();

/** Síť, jejíž plocha prochází zobrazením `f` v bodech mřížky 4 × 4 (u, v ∈ {0, ⅓, ⅔, 1}). */
export function fitMesh(f: WarpFn): Point[] {
  const s: Point[][] = [0, 1, 2, 3].map((j) => [0, 1, 2, 3].map((i) => f(i / 3, j / 3)));
  const out: Point[] = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      let x = 0;
      let y = 0;
      for (let a = 0; a < 4; a++) {
        for (let b = 0; b < 4; b++) {
          const w = FIT[j][a] * FIT[i][b];
          x += w * s[a][b].x;
          y += w * s[a][b].y;
        }
      }
      out.push({ x, y });
    }
  }
  return out;
}

/**
 * Tažení plochy v bodě (u, v) o `delta`: řídicí body se posunou úměrně svému vlivu (nejmenší změna, při které bod
 * pod kurzorem jde přesně s ním).
 */
export function dragSurface(mesh: readonly Point[], u: number, v: number, delta: Point): Point[] {
  const bu = bernstein(u);
  const bv = bernstein(v);
  let sum = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += (bv[j] * bu[i]) ** 2;
  return mesh.map((p, k) => {
    const w = (bv[k >> 2] * bu[k & 3]) / sum;
    return { x: p.x + delta.x * w, y: p.y + delta.y * w };
  });
}

/** Indexy sítě: rohy plochy a k nim úchyty (tečny podél okrajů) a vnitřní bod. */
export const MESH_CORNERS: Array<{ corner: number; handles: [number, number]; inner: number }> = [
  { corner: 0, handles: [1, 4], inner: 5 },
  { corner: 3, handles: [2, 7], inner: 6 },
  { corner: 15, handles: [14, 11], inner: 10 },
  { corner: 12, handles: [13, 8], inner: 9 },
];

/** Posune roh sítě i s jeho úchyty a vnitřním bodem (tvar u rohu zůstane). */
export function moveMeshCorner(mesh: readonly Point[], corner: number, delta: Point): Point[] {
  const c = MESH_CORNERS.find((m) => m.corner === corner);
  const idx = c ? [c.corner, ...c.handles, c.inner] : [corner];
  return mesh.map((p, i) => (idx.includes(i) ? { x: p.x + delta.x, y: p.y + delta.y } : p));
}

// ---- předvolby ----

/**
 * Předvolba v normovaných souřadnicích rámečku: (x, y) ∈ −0,5..0,5 → (X, Y). `aspect` = výška / šířka rámečku
 * (oblouk a zkroucení počítají ve skutečném poměru stran).
 */
export function presetPoint(style: WarpStyle, bend: number, x: number, y: number, aspect: number): Point {
  const b = bend;
  const q = 1 - 4 * x * x; // 1 uprostřed, 0 na okrajích
  const v = y + 0.5;
  switch (style) {
    case 'arc': {
      // Řádky se ohnou do soustředných oblouků (b = 1 → půlkruh).
      const ay = y * aspect;
      const A = Math.sign(b) * Math.min(Math.abs(b) * Math.PI, 1 / (0.55 * Math.max(aspect, 1e-3)));
      if (Math.abs(A) < 1e-6) return { x, y };
      const R = 1 / A;
      const r = R - ay;
      return { x: r * Math.sin(x * A), y: (R - r * Math.cos(x * A)) / aspect };
    }
    case 'arcLower':
      return { x, y: y + 0.5 * b * q * v };
    case 'arcUpper':
      return { x, y: y - 0.5 * b * q * (1 - v) };
    case 'arch':
      return { x, y: y - 0.4 * b * q };
    case 'bulge':
      return { x, y: y * (1 + b * q) };
    case 'shellLower':
      return { x: x * (1 + 0.5 * b * v), y: y + 0.4 * b * q * v };
    case 'shellUpper':
      return { x: x * (1 + 0.5 * b * (1 - v)), y: y - 0.4 * b * q * (1 - v) };
    case 'flag':
      return { x, y: y - 0.2 * b * Math.sin(2 * Math.PI * x) };
    case 'wave':
      return { x, y: y - 0.2 * b * Math.sin(2 * Math.PI * x + Math.PI * v) };
    case 'fish':
      return { x, y: y * (1 + 0.8 * b * Math.sin(2 * Math.PI * (x + 0.5))) };
    case 'rise':
      return { x, y: y - 0.3 * b * Math.sin(Math.PI * x) };
    case 'fisheye': {
      const k = 1 + 0.5 * b * Math.max(0, 1 - 4 * (x * x + y * y));
      return { x: x * k, y: y * k };
    }
    case 'inflate':
      return { x: x * (1 + 0.5 * b * (1 - 4 * y * y)), y: y * (1 + 0.5 * b * q) };
    case 'squeeze':
      return { x: x * (1 - 0.5 * b * (1 - 4 * y * y)), y: y * (1 + 0.5 * b * q) };
    case 'twist': {
      const ay = y * aspect;
      const r = 2 * Math.hypot(x, y);
      const a = b * Math.PI * 0.75 * Math.max(0, 1 - r) ** 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return { x: x * c - ay * s, y: (x * s + ay * c) / aspect };
    }
    default:
      return { x, y };
  }
}

/** Předvolba se zkreslením a orientací (souřadnice rámečku −0,5..0,5). */
export function presetWarpPoint(w: Warp, x: number, y: number, aspect: number): Point {
  let p: Point;
  if (w.vertical) {
    const r = presetPoint(w.style, w.bend, y, x, 1 / aspect);
    p = { x: r.y, y: r.x };
  } else p = presetPoint(w.style, w.bend, x, y, aspect);
  // Zkreslení: jedna strana větší (jako perspektiva).
  return { x: p.x * (1 + w.vDistort * p.y), y: p.y * (1 + w.hDistort * p.x) };
}

/** Zobrazení zdroje pro transformaci s deformací (vlastní síť, nebo předvolba vůči rámečku). */
export function warpFunction(t: Transform): WarpFn {
  const w = t.warp;
  if (w?.mesh) {
    const mesh = w.mesh;
    return (u, v) => bezierPoint(mesh, u, v);
  }
  const box = rectToQuad(1, 1, corners(t));
  const aspect = t.h / Math.max(1e-6, t.w);
  return (u, v) => {
    const bu = t.flipX ? 1 - u : u;
    const bv = t.flipY ? 1 - v : v;
    const p = w ? presetWarpPoint(w, bu - 0.5, bv - 0.5, aspect) : { x: bu - 0.5, y: bv - 0.5 };
    return project(box, p.x + 0.5, p.y + 0.5);
  };
}

/** Řídicí body deformace (u předvolby proložené plochou) – pro úchyty a převod na vlastní. */
export function warpMesh(t: Transform): Point[] {
  return t.warp?.mesh ?? fitMesh(warpFunction(t));
}

/** Výchozí deformace (vlastní, beze změny tvaru) pro transformaci. */
export function startWarp(t: Transform): Warp {
  return { style: 'custom', bend: 0.5, hDistort: 0, vDistort: 0, vertical: false, mesh: fitMesh(warpFunction({ ...t, warp: undefined })) };
}

/** Bod předvolby, kterým se tahem mění ohyb (horní střed, u svislé levý střed). */
export function bendHandle(t: Transform): Point {
  const f = warpFunction(t);
  const flipU = t.flipX ? 1 : 0;
  const flipV = t.flipY ? 1 : 0;
  return t.warp?.vertical ? f(flipU, 0.5) : f(0.5, flipV);
}

/**
 * (u, v) bodu `p` na ploše (nejbližší vzorek + Newtonova metoda); null = bod na ploše není (tolerance `tol` px).
 */
export function inverseWarp(f: WarpFn, p: Point, tol = 1): { u: number; v: number } | null {
  const n = 24;
  let best = { u: 0.5, v: 0.5, d: Infinity };
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const q = f(i / n, j / n);
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < best.d) best = { u: i / n, v: j / n, d };
    }
  }
  let { u, v } = best;
  const e = 1e-4;
  for (let k = 0; k < 12; k++) {
    const q = f(u, v);
    const rx = q.x - p.x;
    const ry = q.y - p.y;
    if (rx * rx + ry * ry < 1e-6) break;
    const qu = f(u + e, v);
    const qv = f(u, v + e);
    const a = (qu.x - q.x) / e;
    const b = (qv.x - q.x) / e;
    const c = (qu.y - q.y) / e;
    const d = (qv.y - q.y) / e;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-12) break;
    u = Math.min(1.2, Math.max(-0.2, u - (d * rx - b * ry) / det));
    v = Math.min(1.2, Math.max(-0.2, v - (-c * rx + a * ry) / det));
  }
  const q = f(u, v);
  if (Math.hypot(q.x - p.x, q.y - p.y) > tol || u < -1e-3 || v < -1e-3 || u > 1 + 1e-3 || v > 1 + 1e-3) return null;
  return { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) };
}

/** Délka křivky s ↦ f(s) (lomená čára). */
function curveLength(f: (s: number) => Point, steps = 16): number {
  let len = 0;
  let prev = f(0);
  for (let i = 1; i <= steps; i++) {
    const p = f(i / steps);
    len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return len;
}

/** Největší rozměr výsledku (ochrana proti „odletěné“ síti). */
const MAX_SIZE = 16384;

/**
 * Vykreslí zdroj deformovaný zobrazením `f`. Plocha se rozdělí na buňky ~`cell` px (2 trojúhelníky, afinní) a pro
 * každý pixel uvnitř se navzorkuje zdroj. Plocha se o ~1,5 px protáhne za okraj (polynom / předvolba platí i tam) –
 * vzorky mimo zdroj jsou průhledné, takže okraj vyjde vyhlazený. Výsledek má velikost ohraničení plochy.
 */
export function warpRender(src: Img, f: WarpFn, smooth = true): { img: Img; x: number; y: number } {
  const lu = Math.max(curveLength((s) => f(s, 0)), curveLength((s) => f(s, 1)), 1);
  const lv = Math.max(curveLength((s) => f(0, s)), curveLength((s) => f(1, s)), 1);
  const cell = smooth ? 6 : 12;
  const gu = Math.min(256, Math.max(4, Math.ceil(lu / cell)));
  const gv = Math.min(256, Math.max(4, Math.ceil(lv / cell)));
  const eu = Math.min(0.25, 1.5 / Math.max(1, Math.min(curveLength((s) => f(s, 0)), curveLength((s) => f(s, 1)))));
  const ev = Math.min(0.25, 1.5 / Math.max(1, Math.min(curveLength((s) => f(0, s)), curveLength((s) => f(1, s)))));
  const n = (gu + 1) * (gv + 1);
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const su = new Float64Array(n);
  const sv = new Float64Array(n);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let j = 0, k = 0; j <= gv; j++) {
    const v = -ev + ((1 + 2 * ev) * j) / gv;
    for (let i = 0; i <= gu; i++, k++) {
      const u = -eu + ((1 + 2 * eu) * i) / gu;
      const p = f(u, v);
      px[k] = p.x;
      py[k] = p.y;
      su[k] = u * src.width;
      sv[k] = v * src.height;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const x0 = Math.floor(minX);
  const y0 = Math.floor(minY);
  const width = Math.max(1, Math.min(MAX_SIZE, Math.ceil(maxX) - x0));
  const height = Math.max(1, Math.min(MAX_SIZE, Math.ceil(maxY) - y0));
  const out = new Uint8ClampedArray(width * height * 4);
  const tri = (a: number, b: number, c: number) => {
    const ax = px[a];
    const ay = py[a];
    const bx = px[b] - ax;
    const by = py[b] - ay;
    const cx = px[c] - ax;
    const cy = py[c] - ay;
    const det = bx * cy - cx * by;
    if (Math.abs(det) < 1e-12) return;
    const inv = 1 / det;
    const ys = Math.max(0, Math.floor(Math.min(ay, ay + by, ay + cy) - y0));
    const ye = Math.min(height - 1, Math.ceil(Math.max(ay, ay + by, ay + cy) - y0));
    const xmin = Math.min(ax, ax + bx, ax + cx) - x0;
    const xmax = Math.max(ax, ax + bx, ax + cx) - x0;
    // Barycentrické souřadnice (l1, l2) i souřadnice zdroje jsou v x lineární – po pixelu se jen přičítá.
    const d1x = cy * inv;
    const d2x = -by * inv;
    const u0 = su[a];
    const v0 = sv[a];
    const du1 = su[b] - u0;
    const du2 = su[c] - u0;
    const dv1 = sv[b] - v0;
    const dv2 = sv[c] - v0;
    const eps = -1e-7;
    for (let y = ys; y <= ye; y++) {
      const ry = y0 + y + 0.5 - ay;
      // Rozsah x řádku: průsečíky s hranami (l1 ≥ 0, l2 ≥ 0, l1 + l2 ≤ 1) – mimo něj se netestuje.
      let lo = Math.max(0, Math.floor(xmin));
      let hi = Math.min(width - 1, Math.ceil(xmax));
      const c1 = -cx * ry * inv; // l1 = c1 + d1x·rx
      const c2 = bx * ry * inv; // l2 = c2 + d2x·rx
      const bound = (c0: number, d: number, rhs: number, ge: boolean) => {
        // c0 + d·rx ≥ rhs (ge) nebo ≤ rhs; rx = x0 + x + 0,5 − ax
        if (Math.abs(d) < 1e-15) {
          if (ge ? c0 < rhs + eps : c0 > rhs - eps) hi = -1;
          return;
        }
        const r = (rhs - c0) / d + ax - x0 - 0.5;
        if ((d > 0) === ge) lo = Math.max(lo, Math.ceil(r - 1e-6));
        else hi = Math.min(hi, Math.floor(r + 1e-6));
      };
      bound(c1, d1x, 0, true);
      bound(c2, d2x, 0, true);
      bound(c1 + c2, d1x + d2x, 1, false);
      if (hi < lo) continue;
      const rx = x0 + lo + 0.5 - ax;
      let l1 = c1 + d1x * rx;
      let l2 = c2 + d2x * rx;
      let o = (y * width + lo) * 4;
      for (let x = lo; x <= hi; x++, o += 4, l1 += d1x, l2 += d2x) {
        if (l1 < eps || l2 < eps || l1 + l2 > 1 - eps) continue;
        sampleInto(src, u0 + du1 * l1 + du2 * l2, v0 + dv1 * l1 + dv2 * l2, smooth, out, o);
      }
    }
  };
  for (let j = 0; j < gv; j++) {
    for (let i = 0; i < gu; i++) {
      const a = j * (gu + 1) + i;
      const b = a + 1;
      const d = a + gu + 1;
      const c = d + 1;
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  return { img: { data: out, width, height }, x: x0, y: y0 };
}
