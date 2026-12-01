import { describe, expect, it } from 'vitest';
import {
  autoSlices,
  clipSlices,
  divideSlice,
  flipSlices,
  hitSlice,
  numberedSlices,
  offsetSlices,
  rotateSlices,
  scaleSlices,
  sliceLabel,
  slicesFromGuides,
  type Slice,
} from '../src/core/slices';

const S = (x: number, y: number, width: number, height: number, id = `${x},${y}`): Slice => ({ id, x, y, width, height });
const area = (rs: Array<{ width: number; height: number }>) => rs.reduce((a, r) => a + r.width * r.height, 0);
const rect = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({ x, y, width, height });

describe('automatické řezy', () => {
  it('bez uživatelských řezů je celý dokument jeden řez 01', () => {
    expect(numberedSlices([], 200, 100)).toEqual([{ x: 0, y: 0, width: 200, height: 100, auto: true, index: -1, number: 1 }]);
  });

  it('řez uprostřed: zbytek dokumentu pokrytý beze zbytku, pásy se slučují', () => {
    const user = [S(50, 20, 100, 40)];
    const auto = autoSlices(user, 200, 100);
    // Nad řezem pás přes celou šířku, vlevo a vpravo od řezu, pod řezem pás přes celou šířku.
    expect(auto.map(rect)).toEqual([
      { x: 0, y: 0, width: 200, height: 20 },
      { x: 0, y: 20, width: 50, height: 40 },
      { x: 150, y: 20, width: 50, height: 40 },
      { x: 0, y: 60, width: 200, height: 40 },
    ]);
    expect(area(auto) + area(user)).toBe(200 * 100);
  });

  it('stejně široké pásy pod sebou se spojí do jednoho', () => {
    // Dva řezy vpravo nad sebou – vlevo zůstane jeden vysoký automatický řez.
    const auto = autoSlices([S(100, 0, 100, 50), S(100, 50, 100, 50)], 200, 100);
    expect(auto.map(rect)).toEqual([{ x: 0, y: 0, width: 100, height: 100 }]);
  });

  it('číslování shora dolů a zleva doprava; zásah preferuje uživatelský řez', () => {
    const list = numberedSlices([S(50, 20, 100, 40)], 200, 100);
    expect(list.map((s) => [s.number, s.x, s.y, s.auto])).toEqual([
      [1, 0, 0, true],
      [2, 0, 20, true],
      [3, 50, 20, false],
      [4, 150, 20, true],
      [5, 0, 60, true],
    ]);
    expect(hitSlice(list, 60, 30)?.number).toBe(3);
    expect(hitSlice(list, 10, 30)?.number).toBe(2);
    expect(hitSlice(list, 300, 30)).toBeNull();
    expect(sliceLabel(3)).toBe('03');
  });

  it('překrývající se uživatelské řezy: zásah vybere naposledy přidaný', () => {
    const list = numberedSlices([S(0, 0, 100, 100, 'a'), S(50, 50, 100, 50, 'b')], 200, 100);
    expect(hitSlice(list, 75, 75)?.index).toBe(1);
  });
});

describe('řezy z vodítek a rozdělení', () => {
  it('mřížka z vodítek uvnitř dokumentu (vodítka mimo se ignorují)', () => {
    const s = slicesFromGuides(
      [
        { dir: 'v', pos: 80 },
        { dir: 'h', pos: 30.4 },
        { dir: 'v', pos: 500 },
      ],
      200,
      100,
    );
    expect(s.map(rect)).toEqual([
      { x: 0, y: 0, width: 80, height: 30 },
      { x: 80, y: 0, width: 120, height: 30 },
      { x: 0, y: 30, width: 80, height: 70 },
      { x: 80, y: 30, width: 120, height: 70 },
    ]);
    expect(new Set(s.map((x) => x.id)).size).toBe(4);
  });

  it('rozdělení na díly bez mezer (zbytek px dostanou poslední díly)', () => {
    const parts = divideSlice({ x: 10, y: 0, width: 100, height: 50 }, 3, 2);
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 3).map((p) => [p.x, p.width])).toEqual([
      [10, 33],
      [43, 33],
      [76, 34],
    ]);
    expect(area(parts)).toBe(100 * 50);
  });
});

describe('řezy při změnách dokumentu', () => {
  const slices = [S(10, 20, 30, 40)];

  it('oříznutí a posun ořízne řez na nový dokument, řez mimo zmizí', () => {
    expect(offsetSlices(slices, -20, -30, 100, 100).map(rect)).toEqual([{ x: 0, y: 0, width: 20, height: 30 }]);
    expect(offsetSlices(slices, -100, 0, 50, 50)).toEqual([]);
    expect(clipSlices([S(-5, -5, 10, 10)], 100, 100).map(rect)).toEqual([{ x: 0, y: 0, width: 5, height: 5 }]);
  });

  it('změna velikosti obrazu', () => {
    expect(scaleSlices(slices, 2, 0.5, 400, 400).map(rect)).toEqual([{ x: 20, y: 10, width: 60, height: 20 }]);
  });

  it('otočení odpovídá otočení rohů, převrácení zrcadlí', () => {
    const W = 200;
    const H = 100;
    // 90° ↻: bod (x, y) → (H − y, x); levý horní roh nového řezu je obraz levého dolního rohu.
    expect(rotateSlices(slices, 1, W, H).map(rect)).toEqual([{ x: H - 60, y: 10, width: 40, height: 30 }]);
    expect(rotateSlices(slices, 2, W, H).map(rect)).toEqual([{ x: W - 40, y: H - 60, width: 30, height: 40 }]);
    expect(rotateSlices(slices, 3, W, H).map(rect)).toEqual([{ x: 20, y: W - 40, width: 40, height: 30 }]);
    expect(flipSlices(slices, 'h', W, H).map(rect)).toEqual([{ x: W - 40, y: 20, width: 30, height: 40 }]);
    expect(flipSlices(slices, 'v', W, H).map(rect)).toEqual([{ x: 10, y: H - 60, width: 30, height: 40 }]);
  });
});
