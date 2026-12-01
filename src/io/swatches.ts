import { toHex } from '../core/color';

/*
 * Vzorník: výchozí barvy, uložení v prohlížeči a čtení souborů vzorníků – Photoshop (.aco), Adobe Swatch
 * Exchange (.ase) a GIMP / Inkscape (.gpl). Barvy CMYK a Lab se převedou na RGB (přibližně, bez profilu).
 */

export interface Swatch {
  color: string;
  name?: string;
}

export const DEFAULT_SWATCHES: readonly string[] = [
  '#000000', '#1f1f1f', '#3f3f3f', '#5f5f5f', '#7f7f7f', '#9f9f9f', '#bfbfbf', '#dfdfdf', '#ffffff',
  '#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00', '#00ff80', '#00ffff', '#0080ff', '#0000ff',
  '#8000ff', '#ff00ff', '#ff0080', '#800000', '#804000', '#808000', '#408000', '#008000', '#008040',
  '#008080', '#004080', '#000080', '#400080', '#800080', '#800040', '#f2c6a0', '#c68e5a', '#8c5a2b',
  '#ffc0c0', '#ffe0c0', '#ffffc0', '#c0ffc0', '#c0ffff', '#c0c0ff', '#ffc0ff', '#e6d2b4', '#b4a078',
];

const KEY = 'photoshop-ts:swatches';

export function defaultSwatches(): Swatch[] {
  return DEFAULT_SWATCHES.map((color) => ({ color }));
}

/** Uložený vzorník (bez uložení výchozí). */
export function loadSwatches(): Swatch[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Swatch[]) : null;
    if (Array.isArray(list)) return list.filter((s) => typeof s?.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color));
  } catch {
    // Poškozený záznam – výchozí vzorník.
  }
  return defaultSwatches();
}

export function saveSwatches(list: readonly Swatch[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Bez úložiště platí vzorník jen do zavření stránky.
  }
}

// ---- převody barev ----

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function cmykToHex(c: number, m: number, y: number, k: number): string {
  return toHex({ r: clamp255(255 * (1 - c) * (1 - k)), g: clamp255(255 * (1 - m) * (1 - k)), b: clamp255(255 * (1 - y) * (1 - k)) });
}

/** CIE Lab (D50 jako ve Photoshopu) → sRGB. */
export function labToHex(L: number, a: number, b: number): string {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  // D50 bílý bod, pak Bradfordova adaptace na D65 sloučená s maticí XYZ → lineární sRGB.
  const X = inv(fx) * 0.9642;
  const Y = inv(fy) * 1;
  const Z = inv(fz) * 0.8249;
  const lr = 3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z;
  const lg = -0.9787684 * X + 1.9161415 * Y + 0.033454 * Z;
  const lb = 0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z;
  const gamma = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
  return toHex({ r: clamp255(gamma(lr)), g: clamp255(gamma(lg)), b: clamp255(gamma(lb)) });
}

function hsbToHex(h: number, s: number, v: number): string {
  const i = Math.floor(h * 6) % 6;
  const f = h * 6 - Math.floor(h * 6);
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i];
  return toHex({ r: clamp255(r * 255), g: clamp255(g * 255), b: clamp255(b * 255) });
}

// ---- GPL (GIMP) ----

export function parseGpl(text: string): Swatch[] {
  const lines = text.split(/\r?\n/);
  if (!/^GIMP Palette/i.test(lines[0]?.trim() ?? '')) throw new Error('Soubor není paleta GIMP (.gpl).');
  const out: Swatch[] = [];
  for (const line of lines.slice(1)) {
    const m = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = m[4].trim();
    out.push({ color: toHex({ r: +m[1], g: +m[2], b: +m[3] }), ...(name && !/^untitled$/i.test(name) ? { name } : {}) });
  }
  return out;
}

// ---- ACO (Photoshop) ----

/** Barva ACO podle barevného prostoru (null = nepodporovaný prostor). */
function acoColor(space: number, w: number, x: number, y: number, z: number): string | null {
  switch (space) {
    case 0: // RGB 0..65535
      return toHex({ r: w / 257, g: x / 257, b: y / 257 });
    case 1: // HSB 0..65535
      return hsbToHex(w / 65536, x / 65535, y / 65535);
    case 2: // CMYK: 0 = 100 % barvy
      return cmykToHex(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535);
    case 7: // Lab: L 0..10000, a / b se znaménkem v setinách
      return labToHex(w / 100, (x << 16 >> 16) / 100, (y << 16 >> 16) / 100);
    case 8: // Stupně šedi 0..10000 (10000 = černá)
      return toHex({ r: 255 * (1 - w / 10000), g: 255 * (1 - w / 10000), b: 255 * (1 - w / 10000) });
    default:
      return null;
  }
}

export function parseAco(buffer: ArrayBuffer): Swatch[] {
  const v = new DataView(buffer);
  let o = 0;
  const u16 = () => {
    const r = v.getUint16(o);
    o += 2;
    return r;
  };
  const readSection = (version: number) => {
    const count = u16();
    const out: Swatch[] = [];
    for (let i = 0; i < count; i++) {
      const space = u16();
      const [w, x, y, z] = [u16(), u16(), u16(), u16()];
      let name: string | undefined;
      if (version === 2) {
        const len = v.getUint32(o);
        o += 4;
        let s = '';
        for (let k = 0; k < len; k++) {
          const c = u16();
          if (c) s += String.fromCharCode(c);
        }
        name = s || undefined;
      }
      const color = acoColor(space, w, x, y, z);
      if (color) out.push(name ? { color, name } : { color });
    }
    return out;
  };
  if (buffer.byteLength < 4) throw new Error('Soubor vzorníku (.aco) je poškozený.');
  const version = u16();
  if (version !== 1 && version !== 2) throw new Error('Soubor není vzorník Photoshopu (.aco).');
  let list = readSection(version);
  // Verze 1 bývá následovaná verzí 2 se jmény barev.
  if (version === 1 && o + 4 <= buffer.byteLength && v.getUint16(o) === 2) {
    o += 2;
    list = readSection(2);
  }
  return list;
}

// ---- ASE (Adobe Swatch Exchange) ----

export function parseAse(buffer: ArrayBuffer): Swatch[] {
  const v = new DataView(buffer);
  const sig = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
  if (sig !== 'ASEF') throw new Error('Soubor není Adobe Swatch Exchange (.ase).');
  const blocks = v.getUint32(8);
  let o = 12;
  const out: Swatch[] = [];
  for (let b = 0; b < blocks && o + 6 <= buffer.byteLength; b++) {
    const type = v.getUint16(o);
    const len = v.getUint32(o + 2);
    const start = o + 6;
    o = start + len;
    if (type !== 0x0001) continue;
    let p = start;
    const nameLen = v.getUint16(p);
    p += 2;
    let name = '';
    for (let k = 0; k < nameLen; k++) {
      const c = v.getUint16(p + k * 2);
      if (c) name += String.fromCharCode(c);
    }
    p += nameLen * 2;
    const model = String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
    p += 4;
    const f = (i: number) => v.getFloat32(p + i * 4);
    let color: string | null = null;
    if (model === 'RGB ') color = toHex({ r: clamp255(f(0) * 255), g: clamp255(f(1) * 255), b: clamp255(f(2) * 255) });
    else if (model === 'CMYK') color = cmykToHex(f(0), f(1), f(2), f(3));
    else if (model === 'Gray') color = toHex({ r: clamp255(f(0) * 255), g: clamp255(f(0) * 255), b: clamp255(f(0) * 255) });
    else if (model === 'LAB ') color = labToHex(f(0) * 100, f(1), f(2));
    if (color) out.push(name ? { color, name } : { color });
  }
  return out;
}

/** Vzorník ze souboru podle přípony / obsahu. */
export async function readSwatchFile(file: File): Promise<Swatch[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.gpl')) return parseGpl(await file.text());
  const buffer = await file.arrayBuffer();
  if (name.endsWith('.ase') || new TextDecoder().decode(buffer.slice(0, 4)) === 'ASEF') return parseAse(buffer);
  return parseAco(buffer);
}
