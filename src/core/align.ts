import type { Rect } from './canvas';

/*
 * Zarovnání a rozmístění vrstev (čisté funkce). Pracuje s obdélníky OBSAHU vrstev
 * (neprůhledné pixely), stejně jako Photoshop – ne s celým plátnem vrstvy.
 */

export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export type DistributeAxis = 'h' | 'v';

export interface Offset {
  dx: number;
  dy: number;
}

/** Posuny, které zarovnají obdélníky k referenčnímu obdélníku. */
export function alignOffsets(rects: readonly Rect[], ref: Rect, kind: AlignKind): Offset[] {
  return rects.map((r) => {
    switch (kind) {
      case 'left':
        return { dx: ref.x - r.x, dy: 0 };
      case 'right':
        return { dx: ref.x + ref.width - (r.x + r.width), dy: 0 };
      case 'hcenter':
        return { dx: Math.round(ref.x + ref.width / 2 - (r.x + r.width / 2)), dy: 0 };
      case 'top':
        return { dx: 0, dy: ref.y - r.y };
      case 'bottom':
        return { dx: 0, dy: ref.y + ref.height - (r.y + r.height) };
      case 'vcenter':
        return { dx: 0, dy: Math.round(ref.y + ref.height / 2 - (r.y + r.height / 2)) };
    }
  });
}

/**
 * Stejné mezery: krajní obdélníky zůstanou, ostatní se rozmístí tak, aby mezery mezi sousedy byly stejné.
 * Vrací posuny v původním pořadí obdélníků. Méně než 3 obdélníky = beze změny.
 */
export function distributeOffsets(rects: readonly Rect[], axis: DistributeAxis): Offset[] {
  const out: Offset[] = rects.map(() => ({ dx: 0, dy: 0 }));
  if (rects.length < 3) return out;
  const pos = (r: Rect) => (axis === 'h' ? r.x : r.y);
  const size = (r: Rect) => (axis === 'h' ? r.width : r.height);
  const order = rects.map((_, i) => i).sort((a, b) => pos(rects[a]) - pos(rects[b]));
  const first = rects[order[0]];
  const last = rects[order[order.length - 1]];
  const span = pos(last) + size(last) - pos(first);
  const used = order.reduce((sum, i) => sum + size(rects[i]), 0);
  const gap = (span - used) / (order.length - 1);
  let cursor = pos(first);
  for (const i of order) {
    const target = Math.round(cursor);
    const d = target - pos(rects[i]);
    out[i] = axis === 'h' ? { dx: d, dy: 0 } : { dx: 0, dy: d };
    cursor += size(rects[i]) + gap;
  }
  return out;
}

/** Obdélník neprůhledných pixelů v RGBA bufferu (null = vše průhledné). */
export function alphaBounds(rgba: Uint8ClampedArray, width: number, height: number): Rect | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (rgba[row + x * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Uspořádání do mřížky: obdélníky (seřazené po řádcích podle polohy) se rozmístí do sloupců ⌈√n⌉ s buňkou
 * velikosti největšího obdélníku a mezerou `gap`; mřížka začíná v levém horním rohu jejich sjednocení.
 */
export function gridOffsets(rects: readonly Rect[], gap: number): Offset[] {
  const out: Offset[] = rects.map(() => ({ dx: 0, dy: 0 }));
  if (rects.length < 2) return out;
  const cols = Math.ceil(Math.sqrt(rects.length));
  const cellW = Math.max(...rects.map((r) => r.width));
  const cellH = Math.max(...rects.map((r) => r.height));
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const order = rects.map((_, i) => i).sort((a, b) => rects[a].y - rects[b].y || rects[a].x - rects[b].x);
  order.forEach((i, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    out[i] = { dx: Math.round(x0 + col * (cellW + gap) - rects[i].x), dy: Math.round(y0 + row * (cellH + gap) - rects[i].y) };
  });
  return out;
}

/** Vzdálenost obdélníku k nejbližším okrajům okolí v jednom směru (pro zobrazení vzdáleností). */
export interface Distance {
  /** Úsečka od hrany posouvaného obsahu k hraně okolí (souřadnice dokumentu). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  value: number;
}

/**
 * Vzdálenosti obdélníku `r` k nejbližším obdélníkům okolí (a okrajům dokumentu) vlevo, vpravo, nahoře a dole.
 * Okolí se počítá jen to, co se s `r` překrývá v kolmém směru. Překrývající se obdélníky se přeskočí.
 */
export function distancesTo(r: Rect, others: readonly Rect[], doc: { width: number; height: number }): Distance[] {
  const out: Distance[] = [];
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const overlapsY = (o: Rect) => o.y < r.y + r.height && o.y + o.height > r.y;
  const overlapsX = (o: Rect) => o.x < r.x + r.width && o.x + o.width > r.x;
  const page = [
    { x: -1e9, y: -1e9, width: 1e9, height: 3e9 },
    { x: doc.width, y: -1e9, width: 1e9, height: 3e9 },
    { x: -1e9, y: -1e9, width: 3e9, height: 1e9 },
    { x: -1e9, y: doc.height, width: 3e9, height: 1e9 },
  ];
  const all = [...others, ...page];
  let left = -Infinity;
  let right = Infinity;
  let top = -Infinity;
  let bottom = Infinity;
  for (const o of all) {
    if (overlapsY(o)) {
      if (o.x + o.width <= r.x) left = Math.max(left, o.x + o.width);
      if (o.x >= r.x + r.width) right = Math.min(right, o.x);
    }
    if (overlapsX(o)) {
      if (o.y + o.height <= r.y) top = Math.max(top, o.y + o.height);
      if (o.y >= r.y + r.height) bottom = Math.min(bottom, o.y);
    }
  }
  if (Number.isFinite(left)) out.push({ x1: left, y1: cy, x2: r.x, y2: cy, value: r.x - left });
  if (Number.isFinite(right)) out.push({ x1: r.x + r.width, y1: cy, x2: right, y2: cy, value: right - r.x - r.width });
  if (Number.isFinite(top)) out.push({ x1: cx, y1: top, x2: cx, y2: r.y, value: r.y - top });
  if (Number.isFinite(bottom)) out.push({ x1: cx, y1: r.y + r.height, x2: cx, y2: bottom, value: bottom - r.y - r.height });
  return out;
}
