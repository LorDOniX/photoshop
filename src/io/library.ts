import { createCanvas, get2d } from '../core/canvas';
import type { GradientDef } from '../core/paint/gradient';
import { patternCanvas, registerPattern, unregisterPattern, type PatternDef } from '../core/patterns';
import { registerTipShape, unregisterTipShape, type BrushTip, type TipShape } from '../core/paint/brushTip';
import { registerBrushPreset, unregisterBrushPreset, type BrushPreset } from '../core/paint/brushPresets';

/*
 * Uživatelská knihovna přechodů, vzorků, tvarů a předvoleb štětce, uložená v prohlížeči (localStorage). Vzorky a tvary
 * jsou jako PNG (data URL, tvar = alfa). Nedostupné nebo plné úložiště se ohlásí výjimkou při ukládání; čtení selže tiše.
 */

const KEY = 'photoshop-ts:library';

interface StoredLibrary {
  gradients: Array<{ name: string; def: GradientDef }>;
  patterns: Array<{ id: string; name: string; png: string }>;
  tips: Array<{ id: string; name: string; png: string }>;
  presets: Array<{ id: string; name: string; size: number; tip: Partial<BrushTip> }>;
}

function read(): StoredLibrary {
  try {
    const raw = localStorage.getItem(KEY);
    const lib = raw ? (JSON.parse(raw) as Partial<StoredLibrary>) : {};
    return { gradients: lib.gradients ?? [], patterns: lib.patterns ?? [], tips: lib.tips ?? [], presets: lib.presets ?? [] };
  } catch {
    return { gradients: [], patterns: [], tips: [], presets: [] };
  }
}

function write(lib: StoredLibrary): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(lib));
  } catch {
    throw new Error('Knihovnu nejde uložit – úložiště prohlížeče je plné nebo vypnuté.');
  }
}

// ---- přechody ----

export function userGradients(): Array<{ name: string; def: GradientDef }> {
  return read().gradients;
}

export function addUserGradient(name: string, def: GradientDef): void {
  const lib = read();
  lib.gradients.push({ name, def });
  write(lib);
}

export function removeUserGradient(index: number): void {
  const lib = read();
  lib.gradients.splice(index, 1);
  write(lib);
}

// ---- vzorky ----

/** Načte uložené vzorky do registru (při startu aplikace). */
export async function loadUserPatterns(): Promise<void> {
  for (const p of read().patterns) {
    try {
      registerPattern(await decodePattern(p.id, p.name, p.png));
    } catch {
      // Poškozený záznam přeskočíme.
    }
  }
}

export function addUserPattern(p: PatternDef): void {
  const lib = read();
  lib.patterns.push({ id: p.id, name: p.name, png: patternCanvas(p).toDataURL('image/png') });
  write(lib);
  registerPattern(p);
}

export function removeUserPattern(id: string): void {
  const lib = read();
  lib.patterns = lib.patterns.filter((p) => p.id !== id);
  write(lib);
  unregisterPattern(id);
}

export async function decodePattern(id: string, name: string, src: string): Promise<PatternDef> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = createCanvas(img.naturalWidth, img.naturalHeight);
  const ctx = get2d(c);
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  return { id, name, width: c.width, height: c.height, data };
}

// ---- tvary štětce ----

/** Načte uložené tvary štětce do registru (při startu aplikace). */
export async function loadUserTipShapes(): Promise<void> {
  for (const t of read().tips) {
    try {
      const p = await decodePattern(t.id, t.name, t.png);
      const alpha = new Uint8ClampedArray(p.width * p.height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = p.data[i * 4 + 3];
      registerTipShape({ id: t.id, name: t.name, width: p.width, height: p.height, alpha });
    } catch {
      // Poškozený záznam přeskočíme.
    }
  }
}

/** Uloží tvar do knihovny a zaregistruje ho (při plném úložišti zaregistruje a vyhodí výjimku). */
export function addUserTipShape(t: TipShape): void {
  registerTipShape(t);
  const c = createCanvas(t.width, t.height);
  const ctx = get2d(c);
  const img = ctx.createImageData(t.width, t.height);
  for (let i = 0; i < t.alpha.length; i++) img.data[i * 4 + 3] = t.alpha[i];
  ctx.putImageData(img, 0, 0);
  const lib = read();
  lib.tips.push({ id: t.id, name: t.name, png: c.toDataURL('image/png') });
  write(lib);
}

export function removeUserTipShape(id: string): void {
  unregisterTipShape(id);
  const lib = read();
  lib.tips = lib.tips.filter((t) => t.id !== id);
  try {
    write(lib);
  } catch {
    // Bez úložiště tvar zmizí jen do zavření stránky.
  }
}

// ---- předvolby štětce ----

/** Načte uložené předvolby štětce do registru (při startu aplikace). */
export function loadUserBrushPresets(): void {
  for (const p of read().presets) {
    if (p && typeof p.id === 'string' && typeof p.name === 'string') registerBrushPreset(p);
  }
}

/** Uloží předvolbu do knihovny a zaregistruje ji (při plném úložišti zaregistruje a vyhodí výjimku). */
export function addUserBrushPreset(p: BrushPreset): void {
  registerBrushPreset(p);
  const lib = read();
  lib.presets.push({ id: p.id, name: p.name, size: p.size, tip: p.tip });
  write(lib);
}

export function removeUserBrushPreset(id: string): void {
  unregisterBrushPreset(id);
  const lib = read();
  lib.presets = lib.presets.filter((p) => p.id !== id);
  try {
    write(lib);
  } catch {
    // Bez úložiště předvolba zmizí jen do zavření stránky.
  }
}
