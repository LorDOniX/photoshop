import { describe, expect, it } from 'vitest';
import {
  boundingBox,
  containsPoint,
  corners,
  dragDistort,
  dragHandle,
  dragRotate,
  identityTransform,
  moveTransform,
  rotateTransformTo,
  sameTransform,
  scaleTransform,
  sourceQuad,
  toQuad,
} from '../src/core/transform/geometry';
import {
  invert,
  isConvexQuad,
  isParallelogram,
  multiply,
  project,
  quadToQuad,
  rectToQuad,
  squareToQuad,
  warpImage,
  autoCropSize,
  orderQuad,
  type Quad,
} from '../src/core/transform/perspective';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe('geometrie volné transformace', () => {
  const t0 = identityTransform(10, 20, 100, 50);

  it('rohy a ohraničení bez transformace odpovídají obdélníku', () => {
    expect(corners(t0)).toEqual([
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 110, y: 70 },
      { x: 10, y: 70 },
    ]);
    expect(boundingBox(t0)).toEqual({ x: 10, y: 20, width: 100, height: 50 });
  });

  it('tažení pravého dolního rohu drží levý horní roh na místě', () => {
    const t = dragHandle(t0, { hx: 1, hy: 1 }, { x: 210, y: 120 }, false, false);
    const [tl, , br] = corners(t);
    close(tl.x, 10);
    close(tl.y, 20);
    close(br.x, 210);
    close(br.y, 120);
  });

  it('Shift u rohu zachová poměr stran', () => {
    const t = dragHandle(t0, { hx: 1, hy: 1 }, { x: 310, y: 80 }, true, false);
    close(t.w / t.h, 2);
    close(t.w, 300);
  });

  it('boční úchyt mění jen jednu osu', () => {
    const t = dragHandle(t0, { hx: 0, hy: 1 }, { x: 999, y: 120 }, false, false);
    close(t.w, 100);
    close(t.h, 100);
    close(corners(t)[0].y, 20);
  });

  it('otočení o 90° prohodí rozměry ohraničení a zachová střed', () => {
    const t = dragRotate(t0, { x: 160, y: 45 }, { x: 60, y: 95 }, true);
    close(t.angle, Math.PI / 2);
    expect(boundingBox(t)).toEqual({ x: 35, y: -5, width: 50, height: 100 });
    expect(containsPoint(t, { x: 60, y: 0 })).toBe(true);
    expect(containsPoint(t, { x: 15, y: 45 })).toBe(false);
  });
});

describe('homografie', () => {
  const quad: Quad = [
    { x: 10, y: 20 },
    { x: 200, y: 5 },
    { x: 230, y: 180 },
    { x: -15, y: 150 },
  ];

  it('jednotkový čtverec → čtyřúhelník trefí rohy', () => {
    const m = squareToQuad(quad);
    const unit = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    unit.forEach(([u, v], i) => {
      const p = project(m, u, v);
      close(p.x, quad[i].x);
      close(p.y, quad[i].y);
    });
  });

  it('rovnoběžník dá afinní matici', () => {
    const m = squareToQuad([
      { x: 0, y: 0 },
      { x: 10, y: 2 },
      { x: 13, y: 12 },
      { x: 3, y: 10 },
    ]);
    expect(m[6]).toBe(0);
    expect(m[7]).toBe(0);
  });

  it('inverze a čtyřúhelník → čtyřúhelník', () => {
    const m = rectToQuad(40, 30, quad);
    const id = multiply(m, invert(m));
    [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => expect(id[i] / id[8]).toBeCloseTo(v, 9));
    const p = project(m, 40, 30);
    close(p.x, quad[2].x);
    const back = quadToQuad(quad, [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]);
    const c = project(back, quad[3].x, quad[3].y);
    close(c.x, 0);
    close(c.y, 1);
  });

  it('konvexnost a rovnoběžník', () => {
    expect(isConvexQuad(quad)).toBe(true);
    expect(isConvexQuad([quad[0], quad[2], quad[1], quad[3]])).toBe(false);
    expect(isParallelogram(quad)).toBe(false);
    expect(isParallelogram(corners(identityTransform(0, 0, 5, 7)))).toBe(true);
  });
});

describe('projektivní převzorkování', () => {
  const src = {
    width: 4,
    height: 4,
    data: new Uint8ClampedArray(64).map((_, i) => (i % 4 === 3 ? 255 : i % 4 === 0 ? (i >> 2) * 10 : 0)),
  };
  const at = (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

  it('identita s posunem vrátí stejné pixely (bilineárně i nejbližší soused)', () => {
    // Cíl (5, 7)…(9, 11) = zdroj 0…4.
    const inv = invert(rectToQuad(4, 4, [
      { x: 5, y: 7 },
      { x: 9, y: 7 },
      { x: 9, y: 11 },
      { x: 5, y: 11 },
    ]));
    for (const smooth of [true, false]) {
      const out = warpImage(src, inv, 5, 7, 4, 4, smooth);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) expect(at(out, x, y)).toEqual(at(src, x, y));
    }
  });

  it('mimo zdroj je průhledno, okraj je měkký', () => {
    const inv = invert(rectToQuad(4, 4, [
      { x: 0.5, y: 0 },
      { x: 4.5, y: 0 },
      { x: 4.5, y: 4 },
      { x: 0.5, y: 4 },
    ]));
    const out = warpImage(src, inv, 0, 0, 6, 4, true);
    expect(at(out, 0, 0)[3]).toBe(128);
    expect(at(out, 2, 0)[3]).toBe(255);
    expect(at(out, 5, 0)[3]).toBe(0);
  });
});

describe('zkosit, zkreslit, perspektiva', () => {
  const t0 = identityTransform(0, 0, 100, 50);

  it('zkreslit: roh se posune volně, ostatní zůstanou', () => {
    const t = dragDistort(t0, { hx: 1, hy: 1 }, { x: 20, y: 10 }, 'distort', false);
    expect(t.quad![2]).toEqual({ x: 120, y: 60 });
    expect(t.quad![0]).toEqual({ x: 0, y: 0 });
    // Souměrně: protější roh opačně.
    const s = dragDistort(t0, { hx: 1, hy: 1 }, { x: 20, y: 10 }, 'distort', true);
    expect(s.quad![0]).toEqual({ x: -20, y: -10 });
  });

  it('zkosit: strana klouže jen podél sebe', () => {
    const t = dragDistort(t0, { hx: 0, hy: -1 }, { x: 30, y: 25 }, 'skew', false);
    expect(t.quad![0]).toEqual({ x: 30, y: 0 });
    expect(t.quad![1]).toEqual({ x: 130, y: 0 });
    expect(t.quad![2]).toEqual({ x: 100, y: 50 });
    expect(isParallelogram(t.quad!)).toBe(true);
  });

  it('perspektiva: sousední roh se pohne zrcadlově (lichoběžník)', () => {
    const t = dragDistort(t0, { hx: -1, hy: -1 }, { x: 20, y: 3 }, 'perspective', false);
    expect(t.quad![0]).toEqual({ x: 20, y: 0 });
    expect(t.quad![1]).toEqual({ x: 80, y: 0 });
    expect(t.quad![3]).toEqual({ x: 0, y: 50 });
    expect(isParallelogram(t.quad!)).toBe(false);
  });

  it('nekonvexní výsledek se zahodí', () => {
    const t = dragDistort(t0, { hx: 1, hy: 1 }, { x: -150, y: -80 }, 'distort', false);
    expect(t).toBe(t0);
  });

  it('posun, měřítko a otočení zkresleného rámečku', () => {
    const q = dragDistort(t0, { hx: 1, hy: 1 }, { x: 20, y: 10 }, 'distort', false);
    const m = moveTransform(q, 5, -5);
    expect(m.quad![0]).toEqual({ x: 5, y: -5 });
    const s = scaleTransform(q, { x: 0, y: 0 }, 2, 1);
    expect(s.quad![2]).toEqual({ x: 240, y: 60 });
    const r = rotateTransformTo(toQuad(t0), Math.PI);
    close(r.quad![0].x, 100);
    close(r.quad![0].y, 50);
    // Úchyt rohu zkresleného rámečku mění měřítko od protějšího rohu.
    const d = dragHandle(q, { hx: 1, hy: 1 }, { x: 240, y: 120 }, false, false);
    close(d.quad![0].x, 0);
    close(d.quad![2].x, 240);
    close(d.quad![2].y, 120);
  });

  it('převrácení mění pořadí rohů zdroje, ne rámečku', () => {
    const t = { ...toQuad(t0), flipX: true };
    expect(sourceQuad(t)[0]).toEqual({ x: 100, y: 0 });
    expect(sameTransform(toQuad(t0), t0)).toBe(true);
    expect(sameTransform(t, t0)).toBe(false);
  });
});

describe('perspektivní oříznutí', () => {
  it('rohy zadané klikáním v libovolném pořadí', () => {
    const q = orderQuad([
      { x: 100, y: 90 },
      { x: 0, y: 0 },
      { x: 5, y: 80 },
      { x: 110, y: 10 },
    ]);
    expect(q).toEqual([
      { x: 0, y: 0 },
      { x: 110, y: 10 },
      { x: 100, y: 90 },
      { x: 5, y: 80 },
    ]);
  });

  it('velikost výsledku podle delších stran', () => {
    expect(
      autoCropSize([
        { x: 10, y: 0 },
        { x: 90, y: 0 },
        { x: 100, y: 60 },
        { x: 0, y: 60 },
      ]),
    ).toEqual({ width: 100, height: 61 });
  });
});
