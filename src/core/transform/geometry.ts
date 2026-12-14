import { isConvexQuad, pointInPolygon, project, quadToQuad, type Quad } from './perspective';
import type { Warp } from './warp';

/*
 * Volná transformace: obdélník zdroje (sw × sh) se vykreslí se středem (cx, cy), velikostí w × h,
 * otočením `angle` (radiány) a případným převrácením. Zkosení, zkreslení a perspektiva přidají `quad` – rohy
 * rámečku posunuté nezávisle (pak se kreslí projektivně), deformace `warp` (předvolba vůči rámečku nebo vlastní
 * Bézierova plocha). Geometrie je čistá (bez DOM) a testovatelná.
 */

export type { Quad } from './perspective';

export interface Transform {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
  flipX: boolean;
  flipY: boolean;
  /**
   * Rohy rámečku v dokumentu (pořadí jako `corners`: vlevo nahoře, vpravo nahoře, vpravo dole, vlevo dole – podle
   * rámečku, ne zdroje; převrácení dál platí). Když chybí, rohy plynou z cx, cy, w, h a angle. S `quad` zůstává
   * (cx, cy) středem otáčení a w, h, angle „jmenovité“ hodnoty pro pole v liště.
   */
  quad?: Quad;
  /** Deformace (Úpravy → Transformovat → Deformace); vlastní síť je v souřadnicích dokumentu. */
  warp?: Warp;
  /** Referenční bod (střed otáčení a změny velikosti s Alt); chybí = střed rámečku. */
  ref?: Point;
}

export interface Point {
  x: number;
  y: number;
}

/** Transformace, která nic nemění – obdélník (x, y, w, h). */
export function identityTransform(x: number, y: number, w: number, h: number): Transform {
  return { cx: x + w / 2, cy: y + h / 2, w, h, angle: 0, flipX: false, flipY: false };
}

export function rotate(p: Point, angle: number): Point {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** Bod v lokálních souřadnicích transformace (střed = 0,0; bez otočení) → dokument. */
export function localToDoc(t: Transform, p: Point): Point {
  const r = rotate(p, t.angle);
  return { x: t.cx + r.x, y: t.cy + r.y };
}

export function docToLocal(t: Transform, p: Point): Point {
  return rotate({ x: p.x - t.cx, y: p.y - t.cy }, -t.angle);
}

/** Rohy v pořadí: vlevo nahoře, vpravo nahoře, vpravo dole, vlevo dole. */
export function corners(t: Transform): Point[] {
  return t.quad ? [...t.quad] : affineCorners(t);
}

function affineCorners(t: Transform): Quad {
  const hw = t.w / 2;
  const hh = t.h / 2;
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((p) => localToDoc(t, p)) as Quad;
}

/** Ohraničující obdélník (osově zarovnaný) v celých pixelech. */
export function boundingBox(t: Transform): { x: number; y: number; width: number; height: number } {
  const c = corners(t);
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  const x0 = Math.floor(Math.min(...xs) + 1e-6);
  const y0 = Math.floor(Math.min(...ys) + 1e-6);
  return {
    x: x0,
    y: y0,
    width: Math.max(1, Math.ceil(Math.max(...xs) - 1e-6) - x0),
    height: Math.max(1, Math.ceil(Math.max(...ys) - 1e-6) - y0),
  };
}

/** Úchyt: směr (−1/0/1) v lokálních osách. */
export interface Handle {
  hx: -1 | 0 | 1;
  hy: -1 | 0 | 1;
}

export const HANDLES: Handle[] = [
  { hx: -1, hy: -1 },
  { hx: 0, hy: -1 },
  { hx: 1, hy: -1 },
  { hx: 1, hy: 0 },
  { hx: 1, hy: 1 },
  { hx: 0, hy: 1 },
  { hx: -1, hy: 1 },
  { hx: -1, hy: 0 },
];

/** Index rohu rámečku (pořadí `corners`) pro směr úchytu. */
export function cornerIndex(hx: number, hy: number): number {
  return hy < 0 ? (hx < 0 ? 0 : 1) : hx < 0 ? 3 : 2;
}

/** Rohy, které úchyt posouvá (roh = 1, strana = 2). */
function handleCorners(h: Handle): number[] {
  if (h.hx && h.hy) return [cornerIndex(h.hx, h.hy)];
  if (h.hx) return [cornerIndex(h.hx, -1), cornerIndex(h.hx, 1)];
  return [cornerIndex(-1, h.hy), cornerIndex(1, h.hy)];
}

export function handlePosition(t: Transform, h: Handle): Point {
  if (!t.quad) return localToDoc(t, { x: (h.hx * t.w) / 2, y: (h.hy * t.h) / 2 });
  const idx = handleCorners(h);
  return {
    x: idx.reduce((s, i) => s + t.quad![i].x, 0) / idx.length,
    y: idx.reduce((s, i) => s + t.quad![i].y, 0) / idx.length,
  };
}

/** Rohy zdroje (vlevo nahoře, vpravo nahoře, vpravo dole, vlevo dole zdrojového obrázku) v dokumentu – s převrácením. */
export function sourceQuad(t: Transform): Quad {
  const c = corners(t);
  const fx = t.flipX ? -1 : 1;
  const fy = t.flipY ? -1 : 1;
  return [c[cornerIndex(-fx, -fy)], c[cornerIndex(fx, -fy)], c[cornerIndex(fx, fy)], c[cornerIndex(-fx, fy)]];
}

/** Transformace je obecný čtyřúhelník (ne jen otočení a změna velikosti)? */
export function isDistorted(t: Transform): boolean {
  return !!t.quad;
}

/** Stejná transformace (pro zjištění, jestli se něco změnilo; referenční bod se nepočítá). */
export function sameTransform(a: Transform, b: Transform): boolean {
  if (a.flipX !== b.flipX || a.flipY !== b.flipY) return false;
  if ((a.warp || b.warp) && JSON.stringify(a.warp ?? null) !== JSON.stringify(b.warp ?? null)) return false;
  if (!a.quad && !b.quad) return a.cx === b.cx && a.cy === b.cy && a.w === b.w && a.h === b.h && a.angle === b.angle;
  const ca = corners(a);
  const cb = corners(b);
  return ca.every((p, i) => Math.abs(p.x - cb[i].x) < 1e-9 && Math.abs(p.y - cb[i].y) < 1e-9);
}

/** Střed otáčení: referenční bod, jinak střed rámečku. */
export function pivot(t: Transform): Point {
  return t.ref ?? { x: t.cx, y: t.cy };
}

/** Stejné zobrazení bodů na všechno, co je v souřadnicích dokumentu (střed, rohy, vlastní síť, referenční bod). */
function mapPoints(t: Transform, map: (p: Point) => Point): Transform {
  const c = map({ x: t.cx, y: t.cy });
  const quad = t.quad && (t.quad.map(map) as Quad);
  const warp = t.warp?.mesh ? { ...t.warp, mesh: t.warp.mesh.map(map) } : t.warp;
  const ref = t.ref && map(t.ref);
  return { ...t, cx: c.x, cy: c.y, quad, warp, ref };
}

/** Posun o (dx, dy). */
export function moveTransform(t: Transform, dx: number, dy: number): Transform {
  return mapPoints(t, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Změna měřítka kolem bodu `anchor` v osách rámečku (otočených o `angle`). */
export function scaleTransform(t: Transform, anchor: Point, sx: number, sy: number): Transform {
  const m = mapPoints(t, (p) => {
    const v = rotate({ x: p.x - anchor.x, y: p.y - anchor.y }, -t.angle);
    const r = rotate({ x: v.x * sx, y: v.y * sy }, t.angle);
    return { x: anchor.x + r.x, y: anchor.y + r.y };
  });
  return { ...m, w: Math.max(1, t.w * sx), h: Math.max(1, t.h * sy) };
}

/** Otočení na úhel `angle` kolem referenčního bodu (bez něj kolem středu). */
export function rotateTransformTo(t: Transform, angle: number): Transform {
  const d = angle - t.angle;
  const o = pivot(t);
  const m = mapPoints(t, (p) => {
    const r = rotate({ x: p.x - o.x, y: p.y - o.y }, d);
    return { x: o.x + r.x, y: o.y + r.y };
  });
  return { ...m, angle, ref: t.ref };
}

/** Převede transformaci na čtyřúhelník (pro zkosení / zkreslení / perspektivu). */
export function toQuad(t: Transform): Transform {
  return t.quad ? t : { ...t, quad: affineCorners(t) };
}

/** Druh tažení úchytu mimo změnu velikosti. */
export type DistortMode = 'skew' | 'distort' | 'perspective';

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const unit = (v: Point): Point => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;

/**
 * Tažení úchytu při zkosení / zkreslení / perspektivě (posun ukazatele `delta` od začátku tažení):
 * - zkreslit: roh se posouvá volně, strana posune oba své rohy (`symmetric` = protější roh / strana opačně);
 * - zkosit: strana klouže podél sebe, roh podél sousední strany, podél které se táhne víc;
 * - perspektiva: roh podél sousední strany a sousední roh na ní zrcadlově (lichoběžník), strana = zkosení.
 * Výsledek, který by nebyl konvexní čtyřúhelník, se zahodí (vrátí se výchozí stav).
 */
export function dragDistort(start: Transform, h: Handle, delta: Point, mode: DistortMode, symmetric: boolean): Transform {
  const base = toQuad(start);
  const q = base.quad!.map((p) => ({ ...p })) as Quad;
  const add = (i: number, v: Point, k = 1) => {
    q[i] = { x: q[i].x + v.x * k, y: q[i].y + v.y * k };
  };
  const along = (dir: Point) => {
    const u = unit(dir);
    const d = dot(delta, u);
    return { x: u.x * d, y: u.y * d };
  };
  const idx = handleCorners(h);
  if (idx.length === 2) {
    // Strana: zkreslit = volně, jinak podél strany (zkosení).
    const move = mode === 'distort' ? delta : along(sub(base.quad![idx[1]], base.quad![idx[0]]));
    idx.forEach((i) => add(i, move));
    if (symmetric) handleCorners({ hx: -h.hx as Handle['hx'], hy: -h.hy as Handle['hy'] }).forEach((i) => add(i, move, -1));
  } else {
    const i = idx[0];
    const opposite = cornerIndex(-h.hx, -h.hy);
    if (mode === 'distort') {
      add(i, delta);
      if (symmetric) add(opposite, delta, -1);
    } else {
      // Sousední roh vodorovně (stejné hy) a svisle (stejné hx); vybere se strana, podél které se táhne víc.
      const nh = cornerIndex(-h.hx, h.hy);
      const nv = cornerIndex(h.hx, -h.hy);
      const eh = unit(sub(base.quad![nh], base.quad![i]));
      const ev = unit(sub(base.quad![nv], base.quad![i]));
      const useH = Math.abs(dot(delta, eh)) >= Math.abs(dot(delta, ev));
      const n = useH ? nh : nv;
      const move = along(useH ? eh : ev);
      add(i, move);
      if (mode === 'perspective') add(n, move, -1);
      else if (symmetric) add(opposite, move, -1);
    }
  }
  if (!isConvexQuad(q)) return start;
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  // Vlastní síť deformace a referenční bod se přenesou stejnou homografií jako rámeček.
  const hm = quadToQuad(base.quad!, q);
  const map = (p: Point) => project(hm, p.x, p.y);
  const warp = base.warp?.mesh ? { ...base.warp, mesh: base.warp.mesh.map(map) } : base.warp;
  return { ...base, cx, cy, quad: q, warp, ref: base.ref && map(base.ref) };
}


/**
 * Tažení úchytu: protější úchyt zůstává na místě. `keepRatio` (Shift u rohů) zachová poměr stran,
 * `fromCenter` (Alt) mění velikost symetricky kolem středu.
 */
export function dragHandle(start: Transform, h: Handle, p: Point, keepRatio: boolean, fromCenter: boolean): Transform {
  if (start.quad || start.warp?.mesh || start.ref) return dragHandleQuad(start, h, p, keepRatio, fromCenter);
  const anchorLocal = fromCenter ? { x: 0, y: 0 } : { x: (-h.hx * start.w) / 2, y: (-h.hy * start.h) / 2 };
  const anchor = localToDoc(start, anchorLocal);
  const v = rotate({ x: p.x - anchor.x, y: p.y - anchor.y }, -start.angle);
  const k = fromCenter ? 2 : 1;
  let w = h.hx ? Math.max(1, h.hx * v.x * k) : start.w;
  let hh = h.hy ? Math.max(1, h.hy * v.y * k) : start.h;
  if (keepRatio && h.hx && h.hy) {
    const s = Math.max(w / start.w, hh / start.h);
    w = start.w * s;
    hh = start.h * s;
  }
  if (fromCenter) return { ...start, w, h: hh };
  const c = localToDoc({ ...start, cx: anchor.x, cy: anchor.y }, { x: (h.hx * w) / 2, y: (h.hy * hh) / 2 });
  return { ...start, cx: c.x, cy: c.y, w, h: hh };
}

/** Změna velikosti zkresleného rámečku: měřítko v osách rámečku od protějšího úchytu (Alt = od referenčního bodu). */
function dragHandleQuad(start: Transform, h: Handle, p: Point, keepRatio: boolean, fromCenter: boolean): Transform {
  const anchor = fromCenter ? pivot(start) : handlePosition(start, { hx: -h.hx as Handle['hx'], hy: -h.hy as Handle['hy'] });
  const a = rotate(sub(handlePosition(start, h), anchor), -start.angle);
  const b = rotate(sub(p, anchor), -start.angle);
  const ratio = (from: number, to: number) => (Math.abs(from) < 1e-6 ? 1 : Math.max(0.01, to / from));
  let sx = h.hx ? ratio(a.x, b.x) : 1;
  let sy = h.hy ? ratio(a.y, b.y) : 1;
  if (keepRatio && h.hx && h.hy) sx = sy = Math.max(sx, sy);
  return scaleTransform(start, anchor, sx, sy);
}

/** Otočení tažením kolem referenčního bodu / středu (Shift = po 15°). */
export function dragRotate(start: Transform, from: Point, to: Point, snap: boolean): Transform {
  const o = pivot(start);
  const a0 = Math.atan2(from.y - o.y, from.x - o.x);
  const a1 = Math.atan2(to.y - o.y, to.x - o.x);
  let angle = start.angle + (a1 - a0);
  if (snap) {
    const step = Math.PI / 12;
    angle = Math.round(angle / step) * step;
  }
  return rotateTransformTo(start, angle);
}

/** Je bod uvnitř transformovaného obdélníku? */
export function containsPoint(t: Transform, p: Point): boolean {
  if (t.quad) return pointInPolygon(t.quad, p);
  const l = docToLocal(t, p);
  return Math.abs(l.x) <= t.w / 2 && Math.abs(l.y) <= t.h / 2;
}
