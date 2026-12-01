import { DEFAULT_TIP, normalizeTip, type BrushTip } from './brushTip';

/*
 * Předvolby štětce (panel Štětec): pojmenovaná kombinace velikosti, tvaru a dynamiky špičky.
 * Vestavěné jsou tady, vlastní ukládá uživatelská knihovna (io/library.ts).
 */

export interface BrushPreset {
  id: string;
  name: string;
  /** Průměr štětce v px. */
  size: number;
  tip: BrushTip;
  builtin?: boolean;
}

const preset = (id: string, name: string, size: number, tip: Partial<BrushTip>): BrushPreset => ({
  id: `builtin:${id}`,
  name,
  size,
  tip: { ...DEFAULT_TIP, ...tip },
  builtin: true,
});

const BUILTIN: BrushPreset[] = [
  preset('hard', 'Kulatý tvrdý', 20, {}),
  preset('soft', 'Kulatý měkký', 40, { hardness: 0 }),
  preset('calligraphy', 'Kaligrafický', 30, { roundness: 0.15, angle: 45 }),
  preset('spray', 'Sprej', 6, { hardness: 0.5, spacing: 1, scatter: 4, scatterBothAxes: true, count: 12, countJitter: 0.5, sizeJitter: 0.6, opacityJitter: 0.5 }),
  preset('stars', 'Hvězdičky', 40, { shape: 'builtin:star', spacing: 0.8, sizeJitter: 0.7, angleJitter: 1, scatter: 1, count: 2 }),
  preset('chalk', 'Křída', 50, { shape: 'builtin:chalk', spacing: 0.25, angleJitter: 1, opacityJitter: 0.5 }),
  preset('leaves', 'Lístky', 40, { roundness: 0.35, spacing: 0.6, sizeJitter: 0.5, angleJitter: 0.3, angleFollow: true, scatter: 0.8, flowJitter: 0.5 }),
];

const user: BrushPreset[] = [];
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((l) => l());

/** Všechny předvolby: vestavěné, pak vlastní v pořadí přidání. */
export function allBrushPresets(): BrushPreset[] {
  return [...BUILTIN, ...user];
}

export function getBrushPreset(id: string): BrushPreset | undefined {
  return allBrushPresets().find((p) => p.id === id);
}

/** Přidá vlastní předvolbu (hodnoty se znormalizují – může jít o záznam z úložiště). */
export function registerBrushPreset(p: { id: string; name: string; size: number; tip: Partial<BrushTip> }): BrushPreset {
  const out: BrushPreset = { id: p.id, name: p.name, size: Math.max(1, Math.min(500, Math.round(p.size) || 20)), tip: normalizeTip(p.tip) };
  const i = user.findIndex((u) => u.id === p.id);
  if (i >= 0) user[i] = out;
  else user.push(out);
  changed();
  return out;
}

export function unregisterBrushPreset(id: string): void {
  const i = user.findIndex((u) => u.id === id);
  if (i < 0) return;
  user.splice(i, 1);
  changed();
}

export function onBrushPresetsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Odpovídá aktuální nastavení předvolbě? (pro zvýraznění v panelu) */
export function matchesPreset(p: BrushPreset, size: number, tip: BrushTip): boolean {
  if (p.size !== size) return false;
  return (Object.keys(DEFAULT_TIP) as Array<keyof BrushTip>).every((k) => {
    const a = p.tip[k];
    const b = tip[k];
    return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b;
  });
}
