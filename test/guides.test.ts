import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID,
  flipGuides,
  gridLines,
  gridStep,
  hitGuide,
  offsetGuides,
  rotateGuides,
  scaleGuides,
  snapPoint,
  snapRectOffset,
  snapValue,
  type Guide,
} from '../src/core/guides';

const guides: Guide[] = [
  { dir: 'h', pos: 100 },
  { dir: 'v', pos: 30 },
];

describe('vodítka při změnách dokumentu', () => {
  it('změna velikosti a posun', () => {
    expect(scaleGuides(guides, 2, 0.5)).toEqual([
      { dir: 'h', pos: 50 },
      { dir: 'v', pos: 60 },
    ]);
    expect(offsetGuides(guides, -10, 20)).toEqual([
      { dir: 'h', pos: 120 },
      { dir: 'v', pos: 20 },
    ]);
  });

  it('otočení odpovídá otočení bodu', () => {
    const W = 400;
    const H = 300;
    // Bod na průsečíku vodítek (30, 100) se otočí stejně jako vodítka.
    const turn = (q: 1 | 2 | 3, x: number, y: number) => (q === 1 ? [H - y, x] : q === 2 ? [W - x, H - y] : [y, W - x]);
    for (const q of [1, 2, 3] as const) {
      const [x, y] = turn(q, 30, 100);
      const r = rotateGuides(guides, q, W, H);
      expect(r.find((g) => g.dir === 'v')!.pos).toBe(x);
      expect(r.find((g) => g.dir === 'h')!.pos).toBe(y);
    }
  });

  it('převrácení mění jen vodítka kolmá na osu převrácení', () => {
    expect(flipGuides(guides, 'h', 400, 300)).toEqual([
      { dir: 'h', pos: 100 },
      { dir: 'v', pos: 370 },
    ]);
    expect(flipGuides(guides, 'v', 400, 300)).toEqual([
      { dir: 'h', pos: 200 },
      { dir: 'v', pos: 30 },
    ]);
  });
});

describe('přichytávání', () => {
  const t = { xs: [0, 50, 100], ys: [0, 200] };

  it('nejbližší cíl v dosahu', () => {
    expect(snapValue(47, t.xs, 5)).toBe(50);
    expect(snapValue(44, t.xs, 5)).toBeNull();
    expect(snapPoint({ x: 98, y: 120 }, t, 5)).toEqual({ x: 100, y: 120 });
  });

  it('obdélník: okraj nebo střed, nejbližší vyhrává', () => {
    // Pravý okraj 97 → 100 (3 px), levý 57 → 50 (7 px, mimo dosah 5).
    expect(snapRectOffset({ x: 57, y: 10, width: 40, height: 20 }, t, 5)).toEqual({ dx: 3, dy: 0 });
    // Střed 48 → 50.
    expect(snapRectOffset({ x: 28, y: 190, width: 40, height: 20 }, t, 5).dx).toBe(2);
    // Spodní okraj 196 → 200 (střed 186 a horní 176 mimo dosah).
    expect(snapRectOffset({ x: 28, y: 176, width: 40, height: 20 }, t, 5).dy).toBe(4);
  });

  it('zásah vodítka', () => {
    expect(hitGuide(guides, 32, 500, 4)).toBe(1);
    expect(hitGuide(guides, 500, 97, 4)).toBe(0);
    expect(hitGuide(guides, 500, 500, 4)).toBe(-1);
  });

  it('mřížka: nejbližší čára kroku, výslovný cíl má přednost', () => {
    expect(snapValue(73, [], 5, 25)).toBe(75);
    expect(snapValue(62, [], 5, 25)).toBeNull();
    // Vodítko 71 je blíž než čára mřížky 75; při stejné vzdálenosti vyhrává vodítko.
    expect(snapValue(72, [71], 5, 25)).toBe(71);
    expect(snapValue(73, [71], 5, 25)).toBe(71);
    expect(snapValue(74, [71], 5, 25)).toBe(75);
    expect(snapPoint({ x: 48, y: 103 }, { xs: [], ys: [], grid: 25 }, 4)).toEqual({ x: 50, y: 100 });
    // Obdélník 12..52: levý okraj 12 → 10 (krok 10), pravý 52 → 50 – stejně daleko, posun −2.
    expect(snapRectOffset({ x: 12, y: 0, width: 40, height: 33 }, { xs: [], ys: [], grid: 10 }, 3)).toEqual({ dx: -2, dy: 0 });
  });

  it('čáry mřížky v intervalu, hlavní každá n-tá', () => {
    expect(gridStep({ ...DEFAULT_GRID, spacing: 100, subdivisions: 4 })).toBe(25);
    expect(gridLines(30, 110, 25, 4)).toEqual([
      { pos: 50, major: false },
      { pos: 75, major: false },
      { pos: 100, major: true },
    ]);
    expect(gridLines(0, 0, 25, 4)).toEqual([{ pos: 0, major: true }]);
    expect(gridLines(10, 5, 25, 4)).toEqual([]);
  });
});
