import { describe, expect, it } from 'vitest';
import { blendChannel, blendPixels, defaultBlending, dissolveNoise, hasPixelBlending, needsPixelBlend, normalizeBlending, normalizeRange, rangeWeight } from '../src/core/blend';
import type { BlendMode } from '../src/core/Layer';

/** Jeden pixel: podklad `dst` + zdroj `src` (RGBA 0..255) → výsledek. */
function px(mode: BlendMode, dst: number[], src: number[], o: Parameters<typeof blendPixels>[3] = {}): number[] {
  const d = new Uint8ClampedArray(dst);
  blendPixels(d, new Uint8ClampedArray(src), mode, o);
  return Array.from(d);
}

describe('režimy prolnutí – vzorce', () => {
  it('nové oddělitelné režimy (Cb = 200, Cs = 100)', () => {
    expect(blendChannel('linear-burn', 200, 100)).toBe(45);
    expect(blendChannel('linear-dodge', 200, 100)).toBe(255);
    expect(blendChannel('linear-dodge', 100, 50)).toBe(150);
    expect(blendChannel('subtract', 200, 100)).toBe(100);
    expect(blendChannel('subtract', 100, 200)).toBe(0);
    expect(blendChannel('divide', 100, 200)).toBe(128);
    expect(blendChannel('divide', 200, 100)).toBe(255);
    expect(blendChannel('divide', 0, 0)).toBe(0);
    expect(blendChannel('linear-light', 100, 200)).toBe(245);
    expect(blendChannel('linear-light', 100, 50)).toBe(0);
    // Kolíkové světlo: tmavý zdroj = min(Cb, 2Cs), světlý = max(Cb, 2Cs − 1).
    expect(blendChannel('pin-light', 200, 50)).toBe(100);
    expect(blendChannel('pin-light', 50, 200)).toBe(145);
    expect(blendChannel('pin-light', 120, 100)).toBe(120);
    // Tvrdé míchání: Cb + Cs ≥ 255 → 255.
    expect(blendChannel('hard-mix', 128, 127)).toBe(255);
    expect(blendChannel('hard-mix', 128, 126)).toBe(0);
    // Jasné světlo: tmavý zdroj = ztmavit barvy s 2Cs, světlý = zesvětlit barvy s 2(Cs − 0.5).
    expect(blendChannel('vivid-light', 128, 255)).toBe(255);
    expect(blendChannel('vivid-light', 128, 0)).toBe(0);
    expect(blendChannel('vivid-light', 128, 128)).toBe(129);
  });

  it('režimy canvasu stejně jako W3C', () => {
    expect(blendChannel('multiply', 200, 100)).toBe(78);
    expect(blendChannel('screen', 200, 100)).toBe(222);
    expect(blendChannel('difference', 50, 200)).toBe(150);
    expect(blendChannel('overlay', 64, 255)).toBe(128);
  });

  it('skládání přes neprůhledný a průhledný podklad, krytí', () => {
    expect(px('source-over', [10, 20, 30, 255], [200, 100, 0, 255])).toEqual([200, 100, 0, 255]);
    expect(px('source-over', [0, 0, 0, 255], [200, 100, 50, 255], { alpha: 0.5 })).toEqual([100, 50, 25, 255]);
    // Přes průhlednost se režim neuplatní – zůstane barva zdroje.
    expect(px('subtract', [0, 0, 0, 0], [200, 100, 50, 128])).toEqual([200, 100, 50, 128]);
    expect(px('subtract', [200, 200, 200, 255], [50, 100, 250, 255])).toEqual([150, 100, 0, 255]);
    // Průhledný zdroj nic nemění.
    expect(px('divide', [1, 2, 3, 4], [9, 9, 9, 0])).toEqual([1, 2, 3, 4]);
  });

  it('tmavší / světlejší barva berou celou barvu', () => {
    expect(px('darker-color', [100, 100, 100, 255], [250, 0, 0, 255])).toEqual([250, 0, 0, 255]);
    expect(px('darker-color', [10, 10, 10, 255], [250, 0, 0, 255])).toEqual([10, 10, 10, 255]);
    expect(px('lighter-color', [100, 100, 100, 255], [250, 0, 0, 255])).toEqual([100, 100, 100, 255]);
  });

  it('Světlost a Barva (neoddělitelné)', () => {
    // Šedý zdroj ve Světlosti: barva podkladu, jas zdroje.
    const [r, g, b] = px('luminosity', [255, 0, 0, 255], [128, 128, 128, 255]);
    expect(r).toBeGreaterThan(g);
    expect(Math.round(0.3 * r + 0.59 * g + 0.11 * b)).toBeCloseTo(128, -1);
    // Barva na šedý podklad: odstín a sytost zdroje, jas podkladu.
    const c = px('color', [128, 128, 128, 255], [0, 0, 255, 255]);
    expect(c[2]).toBeGreaterThan(c[0]);
  });

  it('Rozpustit: pixel celý nebo vůbec, podíl podle krytí, vždy stejný vzor', () => {
    const n = 4000;
    const dst = new Uint8ClampedArray(n * 4).fill(0);
    for (let i = 0; i < n; i++) dst[i * 4 + 3] = 255;
    const src = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) src.set([255, 255, 255, 255], i * 4);
    const a = new Uint8ClampedArray(dst);
    blendPixels(a, src, 'dissolve', { alpha: 0.3, width: 100 });
    let white = 0;
    for (let i = 0; i < n; i++) {
      expect([0, 255]).toContain(a[i * 4]);
      if (a[i * 4] === 255) white++;
    }
    expect(white / n).toBeGreaterThan(0.25);
    expect(white / n).toBeLessThan(0.35);
    const b = new Uint8ClampedArray(dst);
    blendPixels(b, src, 'dissolve', { alpha: 0.3, width: 100 });
    expect(b).toEqual(a);
    expect(dissolveNoise(3, 4)).toBe(dissolveNoise(3, 4));
  });
});

describe('Možnosti prolnutí', () => {
  it('váha rozsahu (rozdělené jezdce = postupné prolnutí)', () => {
    expect(rangeWeight([0, 0, 255, 255], 0)).toBe(1);
    expect(rangeWeight([50, 50, 255, 255], 49)).toBe(0);
    expect(rangeWeight([50, 50, 255, 255], 50)).toBe(1);
    expect(rangeWeight([0, 100, 255, 255], 50)).toBe(0.5);
    expect(rangeWeight([0, 0, 100, 200], 150)).toBe(0.5);
    expect(rangeWeight([0, 0, 100, 200], 201)).toBe(0);
  });

  it('Prolnout, pokud: tato vrstva a podkladová vrstva', () => {
    const b = defaultBlending();
    b.blendIf[0].self = [0, 0, 128, 128];
    // Světlý pixel vrstvy (nad 128) se skryje, tmavý zůstane.
    expect(px('source-over', [0, 0, 255, 255], [200, 200, 200, 255], { blending: b })).toEqual([0, 0, 255, 255]);
    expect(px('source-over', [0, 0, 255, 255], [100, 100, 100, 255], { blending: b })).toEqual([100, 100, 100, 255]);
    const u = defaultBlending();
    u.blendIf[3].under = [0, 0, 100, 200];
    // Modrá podkladu 150 → poloviční krytí vrstvy.
    expect(px('source-over', [0, 0, 150, 255], [255, 255, 255, 255], { blending: u })).toEqual([128, 128, 202, 255]);
    // Platí i pro jiné režimy (Násobit).
    expect(px('multiply', [255, 255, 255, 255], [200, 200, 200, 255], { blending: b })).toEqual([255, 255, 255, 255]);
  });

  it('kanály: vypnutý kanál zůstane z podkladu', () => {
    const b = defaultBlending();
    b.channels = [false, true, true];
    expect(px('source-over', [10, 20, 30, 255], [200, 100, 50, 255], { blending: b })).toEqual([10, 100, 50, 255]);
  });

  it('normalizace: výchozí = null, pořadí jezdců, chybějící části', () => {
    expect(normalizeBlending(defaultBlending())).toBeNull();
    expect(normalizeBlending(null)).toBeNull();
    expect(normalizeRange([200, 100, 50, 300])).toEqual([200, 200, 200, 255]);
    const k = normalizeBlending({ knockout: 'deep' });
    expect(k?.knockout).toBe('deep');
    expect(k?.blendIf[2].self).toEqual([0, 0, 255, 255]);
    expect(hasPixelBlending(k)).toBe(false);
    expect(needsPixelBlend('source-over', k)).toBe(false);
    expect(needsPixelBlend('multiply', null)).toBe(false);
    expect(needsPixelBlend('hard-mix', null)).toBe(true);
    expect(needsPixelBlend('source-over', normalizeBlending({ channels: [true, false, true] }))).toBe(true);
  });
});
