import type { BlendMode } from './Layer';

/*
 * Režimy prolnutí a Možnosti prolnutí počítané po pixelech. Canvas 2D umí jen část režimů Photoshopu
 * (`globalCompositeOperation`); zbytek (Rozpustit, Lineární ztmavení…), Prolnout, pokud a omezení kanálů se
 * počítají tady – nad nenásobenými RGBA daty (getImageData). Skládání podle W3C Compositing and Blending:
 *   αo = αs + αb·(1 − αs)
 *   Co = (αs·(1 − αb)·Cs + αs·αb·B(Cb, Cs) + (1 − αs)·αb·Cb) / αo
 */

/** Režimy, které Canvas 2D nemá – počítají se po pixelech. */
export const PIXEL_BLEND_MODES: ReadonlySet<BlendMode> = new Set<BlendMode>([
  'dissolve',
  'linear-burn',
  'darker-color',
  'linear-dodge',
  'lighter-color',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'subtract',
  'divide',
]);

/** Rozsah „Prolnout, pokud“: černá, černá (rozdělená), bílá (rozdělená), bílá – 0..255, vzestupně. */
export type BlendRange = [number, number, number, number];

export interface BlendIfRanges {
  /** Tato vrstva – hodnota pixelu vrstvy. */
  self: BlendRange;
  /** Podkladová vrstva – hodnota pixelu pod vrstvou. */
  under: BlendRange;
}

export type Knockout = 'none' | 'shallow' | 'deep';

/** Možnosti prolnutí (rozšířené prolnutí a Prolnout, pokud). Výchozí hodnoty = vrstva bez omezení. */
export interface BlendingOptions {
  /** Kanály R, G, B, které vrstva mění (vypnutý kanál zůstane z podkladu). */
  channels: [boolean, boolean, boolean];
  /** Vykrojení: mělké = až na začátek skupiny, hluboké = až na průhlednost dokumentu. */
  knockout: Knockout;
  /** Prolnout, pokud – šedá, R, G, B. */
  blendIf: [BlendIfRanges, BlendIfRanges, BlendIfRanges, BlendIfRanges];
}

export const BLEND_IF_CHANNELS = ['Šedá', 'Červená', 'Zelená', 'Modrá'] as const;
export const KNOCKOUTS: ReadonlyArray<{ value: Knockout; label: string }> = [
  { value: 'none', label: 'Žádné' },
  { value: 'shallow', label: 'Mělké' },
  { value: 'deep', label: 'Hluboké' },
];

const FULL: BlendRange = [0, 0, 255, 255];

export function defaultBlending(): BlendingOptions {
  const ranges = (): BlendIfRanges => ({ self: [...FULL], under: [...FULL] });
  return { channels: [true, true, true], knockout: 'none', blendIf: [ranges(), ranges(), ranges(), ranges()] };
}

const isFull = (r: BlendRange) => r[0] === 0 && r[1] === 0 && r[2] === 255 && r[3] === 255;

/** Rozsah s hodnotami 0..255 ve správném pořadí. */
export function normalizeRange(r: readonly number[] | undefined): BlendRange {
  if (!r || r.length < 4) return [...FULL];
  const v = r.slice(0, 4).map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0))));
  for (let i = 1; i < 4; i++) if (v[i] < v[i - 1]) v[i] = v[i - 1];
  return v as BlendRange;
}

/**
 * Uložitelné možnosti prolnutí: chybějící části doplní výchozími, výchozí nastavení celé = null
 * (vrstva bez omezení se pak kreslí rychlou cestou přes canvas).
 */
export function normalizeBlending(b: Partial<BlendingOptions> | null | undefined): BlendingOptions | null {
  if (!b) return null;
  const d = defaultBlending();
  const ch = Array.isArray(b.channels) ? b.channels : d.channels;
  const out: BlendingOptions = {
    channels: [ch[0] !== false, ch[1] !== false, ch[2] !== false],
    knockout: b.knockout === 'shallow' || b.knockout === 'deep' ? b.knockout : 'none',
    blendIf: d.blendIf.map((def, i) => {
      const src = Array.isArray(b.blendIf) ? b.blendIf[i] : undefined;
      return src ? { self: normalizeRange(src.self), under: normalizeRange(src.under) } : def;
    }) as BlendingOptions['blendIf'],
  };
  return isDefaultBlending(out) ? null : out;
}

export function isDefaultBlending(b: BlendingOptions | null | undefined): boolean {
  if (!b) return true;
  return b.channels.every(Boolean) && b.knockout === 'none' && b.blendIf.every((r) => isFull(r.self) && isFull(r.under));
}

/** Má vrstva omezení, která se musí počítat po pixelech (Prolnout, pokud / kanály)? Vykrojení řeší skládání zvlášť. */
export function hasPixelBlending(b: BlendingOptions | null | undefined): boolean {
  return !!b && (!b.channels.every(Boolean) || b.blendIf.some((r) => !isFull(r.self) || !isFull(r.under)));
}

/** Kreslí se vrstva s tímto režimem a možnostmi po pixelech (jinak stačí `globalCompositeOperation`)? */
export function needsPixelBlend(mode: BlendMode, blending?: BlendingOptions | null): boolean {
  return PIXEL_BLEND_MODES.has(mode) || hasPixelBlending(blending);
}

/** Operace Canvas 2D pro režim (Průchod se kreslí jako Normální). */
export function canvasOp(mode: BlendMode): GlobalCompositeOperation {
  return mode === 'pass-through' || PIXEL_BLEND_MODES.has(mode) ? 'source-over' : (mode as GlobalCompositeOperation);
}

// ---- oddělitelné režimy: B(Cb, Cs) po kanálech, 0..1 ----

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function colorBurn(b: number, s: number): number {
  if (b >= 1) return 1;
  if (s <= 0) return 0;
  return 1 - Math.min(1, (1 - b) / s);
}

function colorDodge(b: number, s: number): number {
  if (b <= 0) return 0;
  if (s >= 1) return 1;
  return Math.min(1, b / (1 - s));
}

function hardLight(b: number, s: number): number {
  return s <= 0.5 ? b * 2 * s : 1 - (1 - b) * (1 - (2 * s - 1));
}

function softLight(b: number, s: number): number {
  if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return b + (2 * s - 1) * (d - b);
}

const SEPARABLE: Partial<Record<BlendMode, (b: number, s: number) => number>> = {
  'source-over': (_b, s) => s,
  dissolve: (_b, s) => s,
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => hardLight(s, b),
  darken: Math.min,
  lighten: Math.max,
  'color-dodge': colorDodge,
  'color-burn': colorBurn,
  'hard-light': hardLight,
  'soft-light': softLight,
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  'linear-burn': (b, s) => clamp01(b + s - 1),
  'linear-dodge': (b, s) => clamp01(b + s),
  'vivid-light': (b, s) => (s <= 0.5 ? colorBurn(b, 2 * s) : colorDodge(b, 2 * (s - 0.5))),
  'linear-light': (b, s) => clamp01(b + 2 * s - 1),
  'pin-light': (b, s) => (s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  // Tvrdé míchání: součet ≥ 1 → 1, jinak 0 (8bitově: Cb + Cs ≥ 255).
  'hard-mix': (b, s) => (Math.round(b * 255) + Math.round(s * 255) >= 255 ? 1 : 0),
  subtract: (b, s) => clamp01(b - s),
  divide: (b, s) => (s <= 0 ? (b <= 0 ? 0 : 1) : clamp01(b / s)),
};

/** Tabulky 256 × 256 (index Cb·256 + Cs) pro oddělitelné režimy – počítají se při prvním použití. */
const luts = new Map<BlendMode, Uint8Array>();

function separableLut(mode: BlendMode): Uint8Array | null {
  let lut = luts.get(mode);
  if (lut) return lut;
  const f = SEPARABLE[mode];
  if (!f) return null;
  lut = new Uint8Array(65536);
  for (let b = 0; b < 256; b++) for (let s = 0; s < 256; s++) lut[b * 256 + s] = Math.round(f(b / 255, s / 255) * 255);
  luts.set(mode, lut);
  return lut;
}

/** Hodnota režimu pro jeden kanál (0..255) – pro testy a náhledy. */
export function blendChannel(mode: BlendMode, cb: number, cs: number): number {
  const lut = separableLut(mode);
  return lut ? lut[(cb << 8) | cs] : cs;
}

// ---- neoddělitelné režimy (W3C) ----

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;

function clipColor(c: number[]): number[] {
  const l = lum(c[0], c[1], c[2]);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  if (n < 0) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * l) / (l - n);
  if (x > 1) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * (1 - l)) / (x - l);
  return c;
}

function setLum(c: number[], l: number): number[] {
  const d = l - lum(c[0], c[1], c[2]);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
}

const sat = (c: number[]) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

function setSat(c: number[], s: number): number[] {
  const out = [0, 0, 0];
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const [lo, mid, hi] = idx;
  if (c[hi] > c[lo]) {
    out[mid] = ((c[mid] - c[lo]) * s) / (c[hi] - c[lo]);
    out[hi] = s;
  }
  out[lo] = 0;
  return out;
}

/** Neoddělitelný režim: zapíše B(Cb, Cs) (0..1) do `out`. */
function nonSeparable(mode: BlendMode, cb: number[], cs: number[], out: number[]): boolean {
  let r: number[];
  switch (mode) {
    case 'hue':
      r = setLum(setSat(cs, sat(cb)), lum(cb[0], cb[1], cb[2]));
      break;
    case 'saturation':
      r = setLum(setSat(cb, sat(cs)), lum(cb[0], cb[1], cb[2]));
      break;
    case 'color':
      r = setLum(cs, lum(cb[0], cb[1], cb[2]));
      break;
    case 'luminosity':
      r = setLum(cb, lum(cs[0], cs[1], cs[2]));
      break;
    // Tmavší / světlejší barva: celá barva s menším / větším součtem kanálů.
    case 'darker-color':
      r = cs[0] + cs[1] + cs[2] < cb[0] + cb[1] + cb[2] ? cs : cb;
      break;
    case 'lighter-color':
      r = cs[0] + cs[1] + cs[2] > cb[0] + cb[1] + cb[2] ? cs : cb;
      break;
    default:
      return false;
  }
  out[0] = r[0];
  out[1] = r[1];
  out[2] = r[2];
  return true;
}

// ---- Prolnout, pokud ----

/** Váha rozsahu pro hodnotu v (0..1): mimo černou / bílou 0, mezi rozdělenými jezdci lineárně. */
export function rangeWeight(r: BlendRange, v: number): number {
  const [b0, b1, w0, w1] = r;
  if (v < b0 || v > w1) return 0;
  if (v < b1) return (v - b0) / (b1 - b0);
  if (v > w0) return (w1 - v) / (w1 - w0);
  return 1;
}

/** Šedá pro Prolnout, pokud (jas). */
const gray = (r: number, g: number, b: number) => Math.round(0.299 * r + 0.587 * g + 0.114 * b);

/** Pseudonáhodné číslo 0..1 podle polohy pixelu (Rozpustit – vzor se při překreslení nemění). */
export function dissolveNoise(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface BlendPixelsOptions {
  /** Krytí 0..1 (krytí vrstvy × globalAlpha). */
  alpha?: number;
  blending?: BlendingOptions | null;
  /** Šířka výřezu a poloha jeho levého horního rohu ve zdroji – pro vzor Rozpustit. */
  width?: number;
  x0?: number;
  y0?: number;
}

/**
 * Prolne zdroj `src` do podkladu `dst` (stejně velké nenásobené RGBA výřezy) zvoleným režimem; výsledek přepíše `dst`.
 * Umí všechny režimy editoru i Možnosti prolnutí (Prolnout, pokud, kanály).
 */
export function blendPixels(dst: Uint8ClampedArray, src: Uint8ClampedArray, mode: BlendMode, o: BlendPixelsOptions = {}): void {
  const alpha = o.alpha ?? 1;
  if (alpha <= 0) return;
  const blending = hasPixelBlending(o.blending) ? o.blending! : null;
  const lut = separableLut(mode === 'pass-through' ? 'source-over' : mode);
  const dissolve = mode === 'dissolve';
  const width = o.width ?? 1;
  const x0 = o.x0 ?? 0;
  const y0 = o.y0 ?? 0;
  const keep = blending ? blending.channels.map((c) => !c) : null;
  const ranges = blending
    ? blending.blendIf.map((r, c) => ({ c, self: isFull(r.self) ? null : r.self, under: isFull(r.under) ? null : r.under })).filter((r) => r.self || r.under)
    : [];
  const cb = [0, 0, 0];
  const cs = [0, 0, 0];
  const bl = [0, 0, 0];
  const n = dst.length >> 2;
  for (let i = 0; i < n; i++) {
    const p = i << 2;
    let as = (src[p + 3] / 255) * alpha;
    if (as <= 0) continue;
    // Prolnout, pokud: váha podle hodnot pixelu vrstvy a podkladu (0 = vrstva tu není vidět).
    for (const r of ranges) {
      if (r.self) {
        const v = r.c === 0 ? gray(src[p], src[p + 1], src[p + 2]) : src[p + r.c - 1];
        as *= rangeWeight(r.self, v);
      }
      if (r.under) {
        const v = r.c === 0 ? gray(dst[p], dst[p + 1], dst[p + 2]) : dst[p + r.c - 1];
        as *= rangeWeight(r.under, v);
      }
      if (as <= 0) break;
    }
    if (as <= 0) continue;
    if (dissolve) {
      // Rozpustit: pixel je buď celý vidět, nebo vůbec (pravděpodobnost = krytí).
      if (dissolveNoise(x0 + (i % width), y0 + Math.floor(i / width)) >= as) continue;
      as = 1;
    }
    const ab = dst[p + 3] / 255;
    const ao = as + ab * (1 - as);
    if (lut) {
      for (let c = 0; c < 3; c++) {
        const s = src[p + c];
        const b = dst[p + c];
        bl[c] = lut[(b << 8) | s];
      }
    } else {
      for (let c = 0; c < 3; c++) {
        cb[c] = dst[p + c] / 255;
        cs[c] = src[p + c] / 255;
      }
      nonSeparable(mode, cb, cs, bl);
      for (let c = 0; c < 3; c++) bl[c] *= 255;
    }
    const ws = as * (1 - ab);
    const wm = as * ab;
    const wb = (1 - as) * ab;
    for (let c = 0; c < 3; c++) {
      if (keep?.[c]) continue;
      dst[p + c] = (ws * src[p + c] + wm * bl[c] + wb * dst[p + c]) / ao;
    }
    dst[p + 3] = ao * 255;
  }
}
