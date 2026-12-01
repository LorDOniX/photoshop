import { clipRect, type Rect } from './canvas';
import type { Guide } from './guides';
import { createId } from './id';

/*
 * Řezy (jako Photoshop „Slices“) – čisté funkce bez DOM. Uživatelské řezy patří dokumentu (historie, projekt, PSD),
 * automatické řezy vyplní zbytek dokumentu a počítají se vždy znovu. Číslují se shora dolů a zleva doprava.
 */

export interface Slice extends Rect {
  id: string;
  /** Název pro export (prázdný = `<dokument>_<číslo>`). */
  name?: string;
}

/** Řez v pořadí čísel: uživatelský (`index` do `doc.slices`) nebo automatický (`index` = -1). */
export interface NumberedSlice extends Rect {
  number: number;
  auto: boolean;
  index: number;
}

export const newSlice = (r: Rect, name?: string): Slice => ({ id: createId(), x: r.x, y: r.y, width: r.width, height: r.height, ...(name ? { name } : {}) });

/** Řezy oříznuté na dokument W × H v celých px; řezy úplně mimo vypadnou. */
export function clipSlices(slices: readonly Slice[], W: number, H: number): Slice[] {
  const out: Slice[] = [];
  for (const s of slices) {
    const r = clipRect(s, W, H);
    if (r) out.push({ ...s, ...r });
  }
  return out;
}

/** Posun (velikost plátna s kotvou, oříznutí) – s oříznutím na nový dokument. */
export const offsetSlices = (slices: readonly Slice[], dx: number, dy: number, W: number, H: number): Slice[] =>
  clipSlices(
    slices.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })),
    W,
    H,
  );

/** Změna velikosti obrazu (měřítko sx, sy). */
export function scaleSlices(slices: readonly Slice[], sx: number, sy: number, W: number, H: number): Slice[] {
  return clipSlices(
    slices.map((s) => {
      const x = Math.round(s.x * sx);
      const y = Math.round(s.y * sy);
      return { ...s, x, y, width: Math.max(1, Math.round((s.x + s.width) * sx) - x), height: Math.max(1, Math.round((s.y + s.height) * sy) - y) };
    }),
    W,
    H,
  );
}

/** Otočení dokumentu W × H o `quarterTurns` × 90° po směru hodinových ručiček. */
export function rotateSlices(slices: readonly Slice[], quarterTurns: 1 | 2 | 3, W: number, H: number): Slice[] {
  return slices.map((s) => {
    if (quarterTurns === 2) return { ...s, x: W - s.x - s.width, y: H - s.y - s.height };
    if (quarterTurns === 1) return { ...s, x: H - s.y - s.height, y: s.x, width: s.height, height: s.width };
    return { ...s, x: s.y, y: W - s.x - s.width, width: s.height, height: s.width };
  });
}

/** Převrácení dokumentu vodorovně (`h`) nebo svisle (`v`). */
export const flipSlices = (slices: readonly Slice[], axis: 'h' | 'v', W: number, H: number): Slice[] =>
  slices.map((s) => (axis === 'h' ? { ...s, x: W - s.x - s.width } : { ...s, y: H - s.y - s.height }));

/** Seřazené hranice: 0, W a vnitřní hodnoty. */
function cuts(values: Iterable<number>, max: number): number[] {
  const set = new Set([0, max]);
  for (const v of values) if (v > 0 && v < max) set.add(v);
  return [...set].sort((a, b) => a - b);
}

/**
 * Automatické řezy: dokument rozdělený hranami uživatelských řezů na mřížku; nepokryté buňky se spojí do vodorovných
 * pásů a stejně široké pásy pod sebou do jednoho obdélníku. Bez uživatelských řezů = jeden řez přes celý dokument.
 */
export function autoSlices(user: readonly Rect[], W: number, H: number): Rect[] {
  const xs = cuts(user.flatMap((r) => [r.x, r.x + r.width]), W);
  const ys = cuts(user.flatMap((r) => [r.y, r.y + r.height]), H);
  const covered = (x: number, y: number) => user.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  const out: Rect[] = [];
  /** Otevřené obdélníky z předchozího pásu podle „x,šířka“ – pokračují dolů, dokud má další pás stejný úsek. */
  let open = new Map<string, Rect>();
  for (let j = 0; j < ys.length - 1; j++) {
    const y0 = ys[j];
    const y1 = ys[j + 1];
    const cy = (y0 + y1) / 2;
    const next = new Map<string, Rect>();
    let runStart = -1;
    for (let i = 0; i <= xs.length - 1; i++) {
      const free = i < xs.length - 1 && !covered((xs[i] + xs[i + 1]) / 2, cy);
      if (free && runStart < 0) runStart = i;
      if (!free && runStart >= 0) {
        const x = xs[runStart];
        const width = xs[i] - x;
        const key = `${x},${width}`;
        const prev = open.get(key);
        if (prev) {
          prev.height = y1 - prev.y;
          next.set(key, prev);
        } else {
          const r = { x, y: y0, width, height: y1 - y0 };
          out.push(r);
          next.set(key, r);
        }
        runStart = -1;
      }
    }
    open = next;
  }
  return out;
}

/** Všechny řezy (uživatelské i automatické) v pořadí čísel – shora dolů, zleva doprava. */
export function numberedSlices(user: readonly Slice[], W: number, H: number): NumberedSlice[] {
  const list: Array<Omit<NumberedSlice, 'number'>> = [];
  user.forEach((s, index) => {
    const r = clipRect(s, W, H);
    if (r) list.push({ ...r, auto: false, index });
  });
  if (user.length) for (const r of autoSlices(list, W, H)) list.push({ ...r, auto: true, index: -1 });
  else list.push({ x: 0, y: 0, width: W, height: H, auto: true, index: -1 });
  list.sort((a, b) => a.y - b.y || a.x - b.x || (a.auto ? 1 : 0) - (b.auto ? 1 : 0));
  return list.map((s, i) => ({ ...s, number: i + 1 }));
}

/** Řez pod bodem: nejvyšší (poslední) uživatelský, jinak automatický; null = mimo dokument. */
export function hitSlice(list: readonly NumberedSlice[], x: number, y: number): NumberedSlice | null {
  const inside = (s: Rect) => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height;
  let best: NumberedSlice | null = null;
  for (const s of list) {
    if (!inside(s)) continue;
    if (!s.auto && (!best || best.auto || s.index > best.index)) best = s;
    else if (!best) best = s;
  }
  return best;
}

/** Řezy z vodítek: mřížka z vodítek uvnitř dokumentu (a jeho okrajů), každá buňka jeden řez. */
export function slicesFromGuides(guides: readonly Guide[], W: number, H: number): Slice[] {
  const xs = cuts(
    guides.filter((g) => g.dir === 'v').map((g) => Math.round(g.pos)),
    W,
  );
  const ys = cuts(
    guides.filter((g) => g.dir === 'h').map((g) => Math.round(g.pos)),
    H,
  );
  const out: Slice[] = [];
  for (let j = 0; j < ys.length - 1; j++)
    for (let i = 0; i < xs.length - 1; i++) out.push(newSlice({ x: xs[i], y: ys[j], width: xs[i + 1] - xs[i], height: ys[j + 1] - ys[j] }));
  return out;
}

/** Rozdělí řez na `cols` × `rows` stejných dílů (zbytek px dostanou poslední díly). */
export function divideSlice(s: Rect, cols: number, rows: number): Slice[] {
  const c = Math.max(1, Math.min(Math.round(cols), s.width));
  const r = Math.max(1, Math.min(Math.round(rows), s.height));
  const out: Slice[] = [];
  for (let j = 0; j < r; j++) {
    const y0 = s.y + Math.floor((s.height * j) / r);
    const y1 = s.y + Math.floor((s.height * (j + 1)) / r);
    for (let i = 0; i < c; i++) {
      const x0 = s.x + Math.floor((s.width * i) / c);
      const x1 = s.x + Math.floor((s.width * (i + 1)) / c);
      out.push(newSlice({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
    }
  }
  return out;
}

/** Dvoumístné číslo řezu jako ve Photoshopu (01, 02 … 100). */
export const sliceLabel = (n: number): string => String(n).padStart(2, '0');
