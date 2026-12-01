import { describe, expect, it } from 'vitest';
import { applyAdjustment } from '../src/core/adjust';
import { computeJob, computing } from '../src/core/compute';
import { applyFilter, defaultFilter, seededRandom, type Filter } from '../src/core/filters';
import { mergeStrips, runJob, splitJob, type Job } from '../src/core/jobs';

const image = () => {
  const width = 16;
  const height = 12;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i * 37) % 256;
    data[i * 4 + 1] = (i * 91) % 256;
    data[i * 4 + 2] = (i * 13) % 256;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
};

describe('výpočet na pozadí', () => {
  it('úkol úpravy = applyAdjustment', () => {
    const a = image();
    const expected = new Uint8ClampedArray(a.data);
    applyAdjustment(expected, { kind: 'invert' });
    expect(Array.from(runJob(a, { type: 'adjust', adjustment: { kind: 'invert' } }))).toEqual(Array.from(expected));
  });

  it('úkol filtru = applyFilter (oblast i váhy)', () => {
    const area = { x: 2, y: 2, width: 10, height: 8 };
    const weights = new Uint8Array(80).fill(128);
    const filter = { kind: 'gaussianBlur', radius: 2 } as const;
    const expected = applyFilter(image(), filter, area, weights).data;
    expect(Array.from(runJob(image(), { type: 'filter', filter, area, weights }))).toEqual(Array.from(expected));
  });

  it('bez Web Workeru se počítá na hlavním vlákně', async () => {
    const img = image();
    const expected = new Uint8ClampedArray(img.data);
    applyAdjustment(expected, { kind: 'desaturate' });
    const out = await computeJob(img, { type: 'adjust', adjustment: { kind: 'desaturate' } });
    expect(Array.from(out)).toEqual(Array.from(expected));
    expect(computing()).toBe(false);
  });
});

describe('výpočet po pruzích', () => {
  /** Náhodný obrázek s plynulými oblastmi i šumem a různou alfou. */
  const noisy = (width: number, height: number) => {
    const rnd = seededRandom(7);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        data[i] = (x * 3 + rnd() * 60) & 255;
        data[i + 1] = (y * 2 + rnd() * 60) & 255;
        data[i + 2] = rnd() * 255;
        data[i + 3] = x % 50 < 5 ? 0 : 160 + rnd() * 95;
      }
    return { data, width, height };
  };
  const filters: Filter[] = [
    { kind: 'gaussianBlur', radius: 6 },
    { kind: 'gaussianBlur', radius: 1 },
    { kind: 'boxBlur', radius: 7 },
    { kind: 'motionBlur', angle: 60, distance: 25 },
    { kind: 'median', radius: 3 },
    defaultFilter('despeckle'),
    defaultFilter('sharpen'),
    defaultFilter('sharpenMore'),
    { kind: 'unsharpMask', amount: 150, radius: 3, threshold: 4 },
    { kind: 'highPass', radius: 5 },
    defaultFilter('findEdges'),
    { kind: 'emboss', angle: 70, height: 5, amount: 120 },
    defaultFilter('solarize'),
    { kind: 'colorToAlpha', color: '#808080' },
  ];

  it('pruhy dávají stejný výsledek jako výpočet vcelku (až na vzácné zaokrouhlení na švu)', () => {
    const W = 120;
    const H = 400;
    const area = { x: 10, y: 15, width: 100, height: 370 };
    for (const filter of filters) {
      const job: Job = { type: 'filter', filter, area };
      const whole = runJob(noisy(W, H), job);
      const src = noisy(W, H);
      const strips = splitJob(src, job, 4);
      expect(strips?.length, filter.kind).toBe(4);
      const merged = mergeStrips(src, strips!, strips!.map((s) => runJob(s.img, s.job)));
      // Rozostření sčítá svisle průběžně ve float32 – pruh začíná jinde, takže se může lišit o 1; doostření
      // ten rozdíl násobí silou a práh může přepnout jednotlivé pixely. Jinak musí výsledek sedět.
      let bad = 0;
      let total = 0;
      for (let y = area.y; y < area.y + area.height; y++)
        for (let x = area.x; x < area.x + area.width; x++)
          for (let c = 0; c < 4; c++) {
            const i = (y * W + x) * 4 + c;
            total++;
            if (Math.abs(whole[i] - merged[i]) > 1) bad++;
          }
      expect(bad / total, filter.kind).toBeLessThan(0.001);
      // Řádky nad oblastí zůstanou původní.
      expect(merged[0], filter.kind).toBe(src.data[0]);
    }
  });

  it('nedělí filtry závislé na celé oblasti, úpravy ani malé oblasti', () => {
    const img = noisy(64, 400);
    const area = { x: 0, y: 0, width: 64, height: 400 };
    for (const kind of ['twirl', 'mosaic', 'addNoise', 'clouds', 'radialBlur', 'average'] as const) {
      expect(splitJob(img, { type: 'filter', filter: defaultFilter(kind), area }, 4), kind).toBeNull();
    }
    expect(splitJob(img, { type: 'adjust', adjustment: { kind: 'invert' } }, 4)).toBeNull();
    expect(splitJob(img, { type: 'filter', filter: defaultFilter('sharpen'), area: { ...area, height: 100 } }, 4)).toBeNull();
    // Počet pruhů je omezený nejmenší výškou pruhu.
    expect(splitJob(img, { type: 'filter', filter: defaultFilter('sharpen'), area: { ...area, height: 200 } }, 8)?.length).toBe(3);
  });
});
