import { describe, expect, it } from 'vitest';
import { initializeCanvas, readPsd, writePsdUint8Array } from 'ag-psd';
import { colorChannelValues, combineValues, nextChannelName } from '../src/core/channels';
import { appendAlphaChannels, locateImageData, packBits, readAlphaChannels, unpackBits } from '../src/io/psdChannels';

initializeCanvas(() => { throw new Error('x'); }, (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) as ImageData);

const u8 = (...v: number[]) => new Uint8ClampedArray(v);

describe('Kanály – pomocné výpočty', () => {
  it('kombinace hodnot jako režimy výběru', () => {
    const a = u8(0, 255, 128, 255);
    const b = u8(255, 0, 255, 128);
    expect([...combineValues(a, b, 'replace')]).toEqual([255, 0, 255, 128]);
    expect([...combineValues(a, b, 'add')]).toEqual([255, 255, 255, 255]);
    expect([...combineValues(a, b, 'subtract')]).toEqual([0, 255, 0, 127]);
    expect([...combineValues(a, b, 'intersect')]).toEqual([0, 0, 128, 128]);
  });

  it('barevný kanál a jas násobené alfou', () => {
    const rgba = u8(200, 100, 50, 255, 200, 100, 50, 0, 255, 255, 255, 128);
    expect([...colorChannelValues(rgba, 0)]).toEqual([200, 0, 128]);
    expect([...colorChannelValues(rgba, 2)]).toEqual([50, 0, 128]);
    expect(colorChannelValues(rgba, 3)[0]).toBe(Math.round(0.299 * 200 + 0.587 * 100 + 0.114 * 50));
  });

  it('název nového kanálu = první volné číslo', () => {
    expect(nextChannelName([])).toBe('Alfa 1');
    expect(nextChannelName([{ name: 'Alfa 1' }, { name: 'Alfa 3' }])).toBe('Alfa 2');
  });
});

describe('PSD – alfa kanály', () => {
  it('PackBits tam a zpět (běhy, doslovné úseky, dlouhé řádky)', () => {
    const rows = [
      [],
      [7],
      [1, 2],
      [5, 5, 5, 5, 1, 2, 3, 3, 9, 9, 9],
      Array.from({ length: 300 }, () => 42),
      Array.from({ length: 300 }, (_, i) => (i * 37) & 255),
      Array.from({ length: 1000 }, (_, i) => (i % 7 < 3 ? 0 : i & 255)),
    ];
    for (const r of rows) {
      const row = Uint8Array.from(r);
      const packed = packBits(row);
      const out = new Uint8Array(row.length);
      expect(unpackBits(packed, 0, packed.length, out)).toBe(packed.length);
      expect([...out]).toEqual(r);
    }
    expect(packBits(new Uint8Array(128).fill(3))).toEqual(Uint8Array.from([129, 3]));
  });

  const w = 5;
  const h = 3;
  const channel = (seed: number) => Uint8Array.from({ length: w * h }, (_, i) => (i * seed) & 255);
  const image = (alpha: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set([10, 20 + i, 30, i ? alpha : 255], i);
    return { width: w, height: h, data } as ImageData;
  };

  for (const [label, alpha] of [['neprůhledný', 255], ['s průhledností', 100]] as const) {
    it(`připsané kanály přečteme a ag-psd soubor dál čte (${label})`, () => {
      const names = ['Alfa 1', 'Okraj'];
      const psd = {
        width: w,
        height: h,
        imageData: image(alpha),
        children: [{ name: 'v', left: 0, top: 0, imageData: image(alpha) }],
        imageResources: { alphaChannelNames: names, alphaChannelDisplayInfo: names.map(() => ({ color: { r: 255, g: 0, b: 0 }, opacity: 0.5, kind: 'protected' as const })) },
      };
      const plain = writePsdUint8Array(psd as never, { noBackground: true });
      const before = locateImageData(plain)!;
      const values = [channel(3), channel(11)];
      const bytes = appendAlphaChannels(plain, values);
      const s = locateImageData(bytes)!;
      expect(s.channels).toBe(before.channels + 2);
      expect(s.globalAlpha).toBe(alpha < 255);
      const read = readAlphaChannels(bytes, names);
      expect(read.map((c) => [c.name, c.index, [...c.values]])).toEqual(names.map((n, i) => [n, i, [...values[i]]]));
      const back = readPsd(bytes.buffer as ArrayBuffer, { useImageData: true });
      expect(back.imageResources?.alphaChannelNames).toEqual(names);
      expect(back.children?.[0].name).toBe('v');
      // Sloučený obraz se nezměnil (ag-psd ho u průhlednosti zaokrouhlí stejně jako bez kanálů).
      const orig = readPsd(plain.buffer as ArrayBuffer, { useImageData: true });
      expect([...back.imageData!.data]).toEqual([...orig.imageData!.data]);
      expect(back.imageData!.data[7]).toBe(alpha);
      expect(back.imageResources?.alphaChannelDisplayInfo?.[1]).toMatchObject({ opacity: 0.5, kind: 'protected', color: { r: 255, g: 0, b: 0 } });
    });
  }

  it('soubor bez alfa kanálů a nepodporovaný soubor beze změny', () => {
    const plain = writePsdUint8Array({ width: w, height: h, imageData: image(255) } as never);
    expect(readAlphaChannels(plain, [])).toEqual([]);
    expect(appendAlphaChannels(plain, [])).toBe(plain);
    const bad = Uint8Array.from(plain);
    bad[23] = 16; // 16 bitů
    expect(locateImageData(bad)).toBeNull();
    expect(appendAlphaChannels(bad, [channel(1)])).toBe(bad);
  });
});
