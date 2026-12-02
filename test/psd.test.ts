import { describe, expect, it } from 'vitest';
import { defaultBlending } from '../src/core/blend';
import { BLEND_MODES } from '../src/core/Layer';
import { blendFromPsd, blendingFromPsd, blendingToPsd, blendToPsd, maskToLayer, maskToPsd } from '../src/io/psd';

describe('PSD – převody', () => {
  it('režimy prolnutí tam a zpět beze ztráty', () => {
    for (const { value } of BLEND_MODES) expect(blendFromPsd(blendToPsd(value), () => {})).toBe(value);
    expect(blendToPsd('source-over')).toBe('normal');
  });

  it('všechny režimy Photoshopu přesně, Průchod jen u skupin, neznámý → Normální', () => {
    const notes: string[] = [];
    expect(blendFromPsd('linear burn', (n) => notes.push(n))).toBe('linear-burn');
    expect(blendFromPsd('dissolve', (n) => notes.push(n))).toBe('dissolve');
    expect(blendFromPsd('pass through', (n) => notes.push(n))).toBe('pass-through');
    expect(blendToPsd('pass-through')).toBe('pass through');
    expect(blendFromPsd('linear height', (n) => notes.push(n))).toBe('source-over');
    expect(notes).toEqual(['režim „linear height“ nahrazen Normálním']);
  });

  it('možnosti prolnutí tam a zpět (rozsahy, kanály, vykrojení)', () => {
    const b = defaultBlending();
    b.blendIf[0].self = [10, 20, 200, 255];
    b.blendIf[2].under = [0, 0, 128, 180];
    b.channels[1] = false;
    b.knockout = 'shallow';
    const psd = blendingToPsd(b);
    expect(psd.channelBlendingRestrictions).toEqual([1]);
    expect(psd.knockout).toBe(true);
    expect(psd.blendingRanges?.compositeGrayBlendSource).toEqual([10, 20, 200, 255]);
    expect(psd.blendingRanges?.ranges[1].destRange).toEqual([0, 0, 128, 180]);
    expect(blendingFromPsd(psd, () => {})).toEqual(b);
    // Výchozí rozsahy z PSD = bez možností prolnutí.
    expect(blendingFromPsd(blendingToPsd(defaultBlending()), () => {})).toBeNull();
    expect(blendingToPsd(null)).toEqual({});
  });

  it('maska PSD s vlastním obdélníkem → maska vrstvy (mimo obdélník výchozí barva)', () => {
    // maska 1×1 na (11, 20) s hodnotou 100, vrstva 2×1 na (10, 20), výchozí barva 0
    const out = maskToLayer({ data: [100, 100, 100, 255], width: 1, height: 1, left: 11, top: 20, defaultColor: 0 }, { x: 10, y: 20, width: 2, height: 1 });
    expect(Array.from(out)).toEqual([255, 255, 255, 0, 255, 255, 255, 100]);
  });

  it('maska vrstvy → šedá PSD', () => {
    expect(Array.from(maskToPsd(new Uint8ClampedArray([255, 255, 255, 40])))).toEqual([40, 40, 40, 255]);
  });
});
